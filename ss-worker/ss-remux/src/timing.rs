//! Repairs late keyframes in copied video.
//!
//! Some releases reach the muxer with every keyframe after the first stamped
//! one frame late: there is a hole before it, and the frame that follows lands
//! on the same instant. A browser drops whichever frames overlap, and losing
//! the keyframe loses everything that depends on it, so a whole segment never
//! reaches the buffer and playback stops there for good. Moving the keyframe
//! one frame back fills the hole and clears the overlap.
//!
//! Only the timing fields inside `moof` change, so the object keeps its size
//! and layout. A segment without that exact pattern is left untouched.

use std::io::{Read, Seek, SeekFrom, Write};
use std::path::Path;

/// `moof` carries a few bytes per frame; anything bigger is not one of ours.
const MAX_HEAD: u64 = 4 * 1024 * 1024;

/// Below this a segment says too little about how long a frame lasts.
const ENOUGH_FRAMES: usize = 8;

#[derive(Debug, PartialEq, Eq, Clone, Copy)]
pub struct Timing {
    /// Presentation time of the last frame shown in this segment.
    pub last_pts: i64,
    /// How long one frame lasts.
    pub frame: i64,
    /// Keyframes moved one frame back.
    pub moved: usize,
}

/// Repairs the segment at `path` in place. `previous` is what this found in the
/// segment right before it, when known. None when this is not video with
/// reordered frames, which is the only kind the pattern exists in.
pub fn repair_file(path: &Path, previous: Option<Timing>) -> std::io::Result<Option<Timing>> {
    let mut file = std::fs::OpenOptions::new().read(true).write(true).open(path)?;
    let Some((start, len)) = find_moof(&mut file)? else { return Ok(None) };
    let mut moof = vec![0u8; len];
    file.seek(SeekFrom::Start(start))?;
    file.read_exact(&mut moof)?;
    let Some(timing) = repair_moof(&mut moof, previous) else { return Ok(None) };
    if timing.moved > 0 {
        file.seek(SeekFrom::Start(start))?;
        file.write_all(&moof)?;
        file.flush()?;
    }
    Ok(Some(timing))
}

/// Offset and length of the only `moof`, walking the top-level boxes. A second
/// one would carry timing this does not see, so such a file is left alone.
fn find_moof(file: &mut std::fs::File) -> std::io::Result<Option<(u64, usize)>> {
    let end = file.metadata()?.len();
    let mut at = 0u64;
    let mut found = None;
    while at + 8 <= end {
        let mut head = [0u8; 8];
        file.seek(SeekFrom::Start(at))?;
        file.read_exact(&mut head)?;
        let size = u32::from_be_bytes([head[0], head[1], head[2], head[3]]) as u64;
        if size < 8 || at + size > end {
            return Ok(None);
        }
        if &head[4..] == b"moof" {
            if found.is_some() || size > MAX_HEAD {
                return Ok(None);
            }
            found = Some((at, size as usize));
        }
        at += size;
    }
    Ok(found)
}

struct Sample {
    duration_at: usize,
    offset_at: usize,
    dts: i64,
    pts: i64,
    duration: i64,
    key: bool,
}

struct Track {
    samples: Vec<Sample>,
    base: i64,
    /// Version 1 of `trun` stores the composition offset signed.
    signed: bool,
}

fn repair_moof(moof: &mut [u8], previous: Option<Timing>) -> Option<Timing> {
    let mut track = read_track(moof)?;
    // Sound, and video without reordered frames, never show this.
    if track.samples.iter().all(|s| s.key) {
        return None;
    }
    let frame = match previous {
        Some(known) if track.samples.len() < ENOUGH_FRAMES => known.frame,
        _ => median_duration(&track.samples),
    };
    if frame <= 0 {
        return None;
    }
    let mut moved = 0;
    for i in 0..track.samples.len() {
        if !track.samples[i].key {
            continue;
        }
        let key = track.samples[i].pts;
        let overlaps = track.samples[i + 1..]
            .iter()
            .take_while(|s| !s.key)
            .any(|s| (s.pts - key).abs() < frame / 2);
        // Room for one more frame between the last one shown and this one.
        let before = track.samples[..i].iter().map(|s| s.pts).max().or(previous.map(|p| p.last_pts));
        let hole = before.is_none_or(|last| key - last > frame + frame / 2);
        // An unsigned offset cannot put a frame before its own decode time.
        let fits = track.signed || key - frame >= track.samples[i].dts;
        if overlaps && hole && fits {
            track.samples[i].pts -= frame;
            moved += 1;
        }
    }
    if moved > 0 {
        even_out(&mut track);
        for s in &track.samples {
            moof[s.duration_at..s.duration_at + 4].copy_from_slice(&u32::try_from(s.duration).ok()?.to_be_bytes());
            let offset = s.pts - s.dts;
            let bytes = if track.signed {
                i32::try_from(offset).ok()?.to_be_bytes()
            } else {
                u32::try_from(offset).ok()?.to_be_bytes()
            };
            moof[s.offset_at..s.offset_at + 4].copy_from_slice(&bytes);
        }
    }
    Some(Timing { last_pts: track.samples.iter().map(|s| s.pts).max()?, frame, moved })
}

/// The muxer derived the decode times from the overlapping ones, so some
/// frames last nothing. Spread them evenly over the same total, unless that
/// would decode a frame after it is shown.
fn even_out(track: &mut Track) {
    let count = track.samples.len() as i64;
    let total: i64 = track.samples.iter().map(|s| s.duration).sum();
    let at = |i: i64| track.base + total * i / count;
    let even: Vec<(i64, i64)> = (0..count).map(|i| (at(i), at(i + 1) - at(i))).collect();
    let decodable = track.signed || track.samples.iter().zip(&even).all(|(s, (dts, _))| s.pts >= *dts);
    if decodable {
        for (s, (dts, duration)) in track.samples.iter_mut().zip(even) {
            s.dts = dts;
            s.duration = duration;
        }
    }
}

fn median_duration(samples: &[Sample]) -> i64 {
    let mut all: Vec<i64> = samples.iter().map(|s| s.duration).collect();
    all.sort_unstable();
    all[all.len() / 2]
}

/// Reads the one track of the one fragment, requiring a duration and a
/// composition offset per frame: without them there is nothing to correct.
fn read_track(moof: &[u8]) -> Option<Track> {
    let trafs = children(moof, 8, moof.len(), b"traf");
    let [(traf, traf_end)] = trafs[..] else { return None };
    let only = |kind: &[u8; 4]| match children(moof, traf + 8, traf_end, kind)[..] {
        [one] => Some(one),
        _ => None,
    };

    let (tfdt, _) = only(b"tfdt")?;
    let base = if *moof.get(tfdt + 8)? == 1 {
        i64::try_from(u64_at(moof, tfdt + 12)?).ok()?
    } else {
        i64::from(u32_at(moof, tfdt + 12)?)
    };

    let (tfhd, _) = only(b"tfhd")?;
    let flags = u32_at(moof, tfhd + 8)? & 0xff_ffff;
    let mut at = tfhd + 16;
    for (bit, size) in [(0x1, 8), (0x2, 4), (0x8, 4), (0x10, 4)] {
        if flags & bit != 0 {
            at += size;
        }
    }
    let default_flags = if flags & 0x20 != 0 { u32_at(moof, at)? } else { 0 };

    let (trun, trun_end) = only(b"trun")?;
    let signed = *moof.get(trun + 8)? == 1;
    let flags = u32_at(moof, trun + 8)? & 0xff_ffff;
    if flags & 0x100 == 0 || flags & 0x800 == 0 {
        return None;
    }
    let count = u32_at(moof, trun + 12)? as usize;
    let mut at = trun + 16;
    if flags & 0x1 != 0 {
        at += 4;
    }
    let mut first_flags = None;
    if flags & 0x4 != 0 {
        first_flags = Some(u32_at(moof, at)?);
        at += 4;
    }
    let stride = 8 + if flags & 0x200 != 0 { 4 } else { 0 } + if flags & 0x400 != 0 { 4 } else { 0 };
    if count == 0 || count.checked_mul(stride)?.checked_add(at)? > trun_end {
        return None;
    }
    let mut samples = Vec::with_capacity(count);
    let mut dts = base;
    for i in 0..count {
        let duration_at = at;
        let duration = i64::from(u32_at(moof, at)?);
        at += if flags & 0x200 != 0 { 8 } else { 4 };
        let mut sample_flags = default_flags;
        if flags & 0x400 != 0 {
            sample_flags = u32_at(moof, at)?;
            at += 4;
        }
        if let (0, Some(first)) = (i, first_flags) {
            sample_flags = first;
        }
        let offset_at = at;
        let raw = u32_at(moof, at)?;
        at += 4;
        let offset = if signed { i64::from(raw as i32) } else { i64::from(raw) };
        // sample_is_non_sync_sample
        samples.push(Sample { duration_at, offset_at, dts, pts: dts + offset, duration, key: sample_flags & 0x1_0000 == 0 });
        dts += duration;
    }
    Some(Track { samples, base, signed })
}

/// Start and end of every direct child box of that kind.
fn children(b: &[u8], mut at: usize, end: usize, kind: &[u8; 4]) -> Vec<(usize, usize)> {
    let mut found = Vec::new();
    while at + 8 <= end {
        let Some(size) = u32_at(b, at).map(|s| s as usize) else { break };
        if size < 8 || size > end - at {
            break;
        }
        if &b[at + 4..at + 8] == kind {
            found.push((at, at + size));
        }
        at += size;
    }
    found
}

fn u32_at(b: &[u8], at: usize) -> Option<u32> {
    Some(u32::from_be_bytes(b.get(at..at.checked_add(4)?)?.try_into().ok()?))
}

fn u64_at(b: &[u8], at: usize) -> Option<u64> {
    Some(u64::from_be_bytes(b.get(at..at.checked_add(8)?)?.try_into().ok()?))
}

#[cfg(test)]
mod tests {
    use super::*;

    const KEY: u32 = 0x0200_0000;
    const DELTA: u32 = 0x0101_0000;

    fn boxed(kind: &[u8; 4], body: &[u8]) -> Vec<u8> {
        let mut out = ((body.len() + 8) as u32).to_be_bytes().to_vec();
        out.extend(kind);
        out.extend(body);
        out
    }

    /// A fragment out of (duration, pts, flags), like the muxer writes it.
    fn fragment(base: i64, frames: &[(i64, i64, u32)]) -> Vec<u8> {
        let mut tfdt = vec![1, 0, 0, 0];
        tfdt.extend((base as u64).to_be_bytes());
        let mut tfhd = vec![0, 2, 0, 0x20, 0, 0, 0, 1];
        tfhd.extend(DELTA.to_be_bytes());
        let mut trun = vec![0, 0, 0x0f, 0x01];
        trun.extend((frames.len() as u32).to_be_bytes());
        trun.extend(0u32.to_be_bytes());
        let mut dts = base;
        for (duration, pts, flags) in frames {
            trun.extend((*duration as u32).to_be_bytes());
            trun.extend(100u32.to_be_bytes());
            trun.extend(flags.to_be_bytes());
            trun.extend(((pts - dts) as u32).to_be_bytes());
            dts += duration;
        }
        let traf = [boxed(b"tfhd", &tfhd), boxed(b"tfdt", &tfdt), boxed(b"trun", &trun)].concat();
        boxed(b"moof", &[boxed(b"mfhd", &[0; 8]), boxed(b"traf", &traf)].concat())
    }

    fn after(last_pts: i64) -> Option<Timing> {
        Some(Timing { last_pts, frame: 667, moved: 0 })
    }

    fn pts(moof: &[u8]) -> Vec<i64> {
        let mut all: Vec<i64> = read_track(moof).unwrap().samples.iter().map(|s| s.pts).collect();
        all.sort_unstable();
        all
    }

    /// The start of a real segment: the keyframe sits on top of the frame
    /// that follows it, and the first decode step lasts almost nothing.
    const LATE: [(i64, i64, u32); 5] = [
        (16, 441_104, KEY),
        (656, 441_776, DELTA),
        (672, 441_104, DELTA),
        (672, 443_104, DELTA),
        (656, 442_448, DELTA),
    ];

    #[test]
    fn a_late_keyframe_moves_one_frame_back() {
        let mut moof = fragment(438_432, &LATE);
        let size = moof.len();
        let total: i64 = LATE.iter().map(|f| f.0).sum();
        let timing = repair_moof(&mut moof, after(439_776)).unwrap();
        assert_eq!(timing, Timing { last_pts: 443_104, frame: 667, moved: 1 });
        assert_eq!(pts(&moof), vec![440_437, 441_104, 441_776, 442_448, 443_104]);
        assert_eq!(moof.len(), size);
        let track = read_track(&moof).unwrap();
        assert_eq!(track.base, 438_432);
        assert_eq!(track.samples.iter().map(|s| s.duration).sum::<i64>(), total);
        assert!(track.samples.iter().all(|s| s.duration > 0 && s.pts >= s.dts));
        // Already right: a second pass finds nothing to do.
        assert_eq!(repair_moof(&mut moof.clone(), after(439_776)).unwrap().moved, 0);
    }

    #[test]
    fn it_still_moves_when_nothing_came_before() {
        assert_eq!(repair_moof(&mut fragment(438_432, &LATE), None).unwrap().moved, 1);
    }

    #[test]
    fn a_tiny_segment_uses_the_frame_length_already_known() {
        // A real one: two frames, the second lasting twice as long.
        let mut moof = fragment(888_224, &[(672, 890_224, KEY), (1_328, 890_224, DELTA)]);
        assert_eq!(repair_moof(&mut moof, after(888_896)).unwrap().moved, 1);
        assert_eq!(pts(&moof), vec![889_557, 890_224]);
    }

    #[test]
    fn it_never_trades_one_overlap_for_another() {
        let original = fragment(438_432, &LATE);
        let mut moof = original.clone();
        // The frame before is already where the keyframe would land.
        assert_eq!(repair_moof(&mut moof, after(440_448)).unwrap().moved, 0);
        assert_eq!(moof, original);
    }

    #[test]
    fn a_healthy_segment_is_untouched() {
        let original = fragment(
            0,
            &[(656, 1_328, KEY), (672, 2_672, DELTA), (672, 2_000, DELTA), (656, 4_016, DELTA), (672, 3_344, DELTA)],
        );
        let mut moof = original.clone();
        assert_eq!(repair_moof(&mut moof, after(-10_000)).unwrap(), Timing { last_pts: 4_016, frame: 667, moved: 0 });
        assert_eq!(moof, original);
    }

    #[test]
    fn a_late_keyframe_inside_the_segment_is_found_too() {
        let frames = [
            (667, 2_000, KEY),
            (667, 2_667, DELTA),
            (667, 3_334, DELTA),
            (667, 4_668, KEY),
            (667, 5_335, DELTA),
            (667, 4_668, DELTA),
        ];
        let mut moof = fragment(0, &frames);
        assert_eq!(repair_moof(&mut moof, after(1_333)).unwrap().moved, 1);
        assert_eq!(pts(&moof), vec![2_000, 2_667, 3_334, 4_001, 4_668, 5_335]);
    }

    #[test]
    fn sound_and_broken_boxes_are_left_alone() {
        let sound = [(1_024, 0, KEY), (1_024, 1_024, KEY), (1_024, 2_048, KEY)];
        assert_eq!(repair_moof(&mut fragment(0, &sound), None), None);
        let whole = fragment(438_432, &LATE);
        for cut in 0..whole.len() {
            assert_eq!(repair_moof(&mut whole[..cut].to_vec(), None), None, "cut at {cut}");
        }
    }

    #[test]
    fn only_the_timing_in_the_file_changes() {
        let moof = fragment(438_432, &LATE);
        let media = boxed(b"mdat", &[7; 500]);
        let body = [boxed(b"styp", &[1; 8]), moof.clone(), media.clone()].concat();
        let path = std::env::temp_dir().join(format!("ss-timing-{}-{:x}", std::process::id(), rand::random::<u64>()));
        std::fs::write(&path, &body).unwrap();
        let moved = repair_file(&path, None).unwrap().unwrap().moved;
        let after = std::fs::read(&path).unwrap();
        // Two fragments: the second one's timing would go unseen.
        std::fs::write(&path, [moof.clone(), media.clone(), moof.clone(), media.clone()].concat()).unwrap();
        let twice = repair_file(&path, None).unwrap();
        let _ = std::fs::remove_file(&path);
        assert_eq!(moved, 1);
        assert_eq!(after.len(), body.len());
        assert_ne!(after, body);
        assert!(after.ends_with(&media));
        assert_eq!(&after[..16], &body[..16]);
        assert_eq!(twice, None);
    }
}
