use anyhow::{bail, Context};
use serde::Deserialize;

/// The explicit codec matrix, mirrored from internal/remux: an unlisted
/// codec is a clear refusal, never a hidden transcode.

#[derive(Debug, Clone, PartialEq)]
pub enum AudioAction {
    Copy,
    ConvertAac { bitrate: u32 },
}

#[derive(Debug, Clone)]
#[allow(dead_code)]
pub struct AudioTrack {
    /// Which `-i` carries the track: 0 for a container, one per stream when
    /// the elementary streams arrive separately.
    pub input_file: usize,
    pub input_index: usize,
    pub codec: String,
    pub channels: u32,
    pub language: String,
    pub action: AudioAction,
}

/// One text subtitle stream, addressed as `0:s:{input_index}`.
#[derive(Debug, Clone, PartialEq)]
pub struct SubtitleTrack {
    pub input_index: usize,
    pub codec: String,
    pub language: String,
    pub title: String,
}

#[derive(Debug, Clone)]
#[allow(dead_code)]
pub struct SourcePlan {
    pub video_codec: String,
    /// The RFC 6381 string for the video track, when the player cannot read
    /// it off the init segment itself: hls.js infers avc1/hvc1 from the
    /// sample entry but not av01/vp09, and without CODECS in the master it
    /// opens the SourceBuffers wrong and fails on the first audio append.
    pub video_codecs: Option<String>,
    /// A taxa de quadros (numerador, denominador), so quando e constante.
    pub video_rate: Option<(u32, u32)>,
    pub audios: Vec<AudioTrack>,
    pub duration_ms: u64,
    pub subtitles: Vec<SubtitleTrack>,
    pub bitmap_subtitles: usize,
    pub attachments: usize,
    pub chapters: Vec<Chapter>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Chapter {
    pub start_ms: u64,
    pub end_ms: u64,
    pub title: String,
}

#[derive(Deserialize)]
struct ProbeDoc {
    #[serde(default)]
    streams: Vec<ProbeStream>,
    #[serde(default)]
    format: Option<ProbeFormat>,
    #[serde(default)]
    chapters: Vec<ProbeChapter>,
}

#[derive(Deserialize)]
struct ProbeChapter {
    #[serde(default)]
    start_time: Option<String>,
    #[serde(default)]
    end_time: Option<String>,
    #[serde(default)]
    tags: Option<ProbeTags>,
}

/// ffprobe's chapter list as the room stores it: ordered, non-empty spans,
/// titled by the file or by their number.
fn plan_chapters(raw: &[ProbeChapter]) -> Vec<Chapter> {
    let seconds = |v: &Option<String>| v.as_deref().and_then(|s| s.parse::<f64>().ok()).map(|s| (s.max(0.0) * 1000.0) as u64);
    let mut out = Vec::new();
    for (index, chapter) in raw.iter().enumerate() {
        let (Some(start_ms), Some(end_ms)) = (seconds(&chapter.start_time), seconds(&chapter.end_time)) else { continue };
        if end_ms <= start_ms {
            continue;
        }
        let title = chapter
            .tags
            .as_ref()
            .and_then(|t| t.title.clone())
            .map(|t| t.trim().chars().take(200).collect::<String>())
            .filter(|t| !t.is_empty())
            .unwrap_or_else(|| format!("{}", index + 1));
        out.push(Chapter { start_ms, end_ms, title });
    }
    out
}

#[derive(Deserialize)]
struct ProbeFormat {
    #[serde(default)]
    duration: Option<String>,
}

#[derive(Deserialize)]
struct ProbeStream {
    codec_type: Option<String>,
    codec_name: Option<String>,
    #[serde(default)]
    profile: Option<String>,
    #[serde(default)]
    level: Option<i64>,
    #[serde(default)]
    pix_fmt: Option<String>,
    #[serde(default)]
    r_frame_rate: Option<String>,
    #[serde(default)]
    avg_frame_rate: Option<String>,
    #[serde(default)]
    channels: Option<u32>,
    #[serde(default)]
    tags: Option<ProbeTags>,
    #[serde(default)]
    duration: Option<String>,
}

#[derive(Deserialize)]
struct ProbeTags {
    #[serde(default)]
    language: Option<String>,
    #[serde(default)]
    title: Option<String>,
    #[serde(default, rename = "DURATION")]
    duration: Option<String>,
}

const TEXT_SUBTITLE_CODECS: &[&str] = &["ass", "ssa", "subrip", "srt", "webvtt", "mov_text", "text"];
const BITMAP_SUBTITLE_CODECS: &[&str] = &["hdmv_pgs_subtitle", "dvd_subtitle", "dvb_subtitle", "xsub"];

const MAX_AUDIO_CHANNELS: u32 = 8;

fn aac_bitrate(channels: u32) -> u32 {
    // Estereo 192k e 5.1/7.1 448k: o encoder AAC nativo do ffmpeg so fica
    // transparente com folga (160k deixava os agudos chiarem em cena barulhenta).
    if channels <= 2 { 192_000 } else { 448_000 }
}

fn audio_action(codec: &str, channels: u32) -> anyhow::Result<AudioAction> {
    if channels == 0 || channels > MAX_AUDIO_CHANNELS {
        bail!("audio layout with {channels} channels is outside the supported range");
    }
    match codec {
        "aac" => Ok(AudioAction::Copy),
        // TrueHD (o "Atmos" dos Blu-ray), PCM e companhia: o FFmpeg decodifica
        // todos, e o AAC e o que toca em qualquer navegador e TV.
        "ac3" | "eac3" | "dts" | "dca" | "opus" | "flac" | "mp3" | "vorbis" | "truehd" | "mlp" | "alac" | "mp2" | "wmav2"
        | "pcm_s16le" | "pcm_s16be" | "pcm_s24le" | "pcm_s24be" | "pcm_s32le" | "pcm_f32le" | "pcm_bluray" | "pcm_dvd" => {
            Ok(AudioAction::ConvertAac { bitrate: aac_bitrate(channels) })
        }
        other => bail!("audio codec {other:?} has no matrix entry"),
    }
}

fn bit_depth(pix_fmt: &str) -> u32 {
    if pix_fmt.contains("12") {
        12
    } else if pix_fmt.contains("10") {
        10
    } else {
        8
    }
}

/// The CODECS entry for AV1 and VP9, from what ffprobe knows. The level is
/// advisory to every browser that matters, so an unknown one gets a
/// plausible value rather than blocking the room.
fn video_codec_attr(codec: &str, profile: Option<&str>, level: Option<i64>, pix_fmt: Option<&str>) -> Option<String> {
    let depth = bit_depth(pix_fmt.unwrap_or(""));
    match codec {
        "av1" => {
            let profile = match profile.unwrap_or("") {
                "High" => 1,
                "Professional" => 2,
                _ => 0,
            };
            let level = level.filter(|l| (0..=31).contains(l)).unwrap_or(8);
            Some(format!("av01.{profile}.{level:02}M.{depth:02}"))
        }
        "vp9" => {
            let profile = profile
                .and_then(|p| p.trim_start_matches("Profile").trim().parse::<u32>().ok())
                .unwrap_or(0);
            let level = level.filter(|l| (10..=62).contains(l)).unwrap_or(10);
            Some(format!("vp09.{profile:02}.{level:02}.{depth:02}"))
        }
        _ => None,
    }
}

/// O ffmpeg parou porque um filtro nao aceitou o video, antes de produzir
/// qualquer coisa: a mesma copia sem a taxa de quadros ainda funciona.
pub fn bitstream_filter_refused(stderr: &str) -> bool {
    stderr.contains("Error initializing bitstream filter") || stderr.contains("Failed to write extradata")
}

/// A mesma copia, sem escrever a taxa de quadros no video.
pub fn without_rate(plan: &SourcePlan) -> SourcePlan {
    SourcePlan { video_rate: None, ..plan.clone() }
}

/// As taxas de filme e TV, como o ffmpeg as escreve.
const VIDEO_RATES: &[(u32, u32)] =
    &[(24000, 1001), (24, 1), (25, 1), (30000, 1001), (30, 1), (50, 1), (60000, 1001), (60, 1)];

/// A taxa conhecida que bate com a nominal e a media do ffprobe. Um MKV sem a
/// taxa no cabecalho vem como 25822/1077 (23,976), e num video de taxa
/// variavel as duas discordam: nenhum numero unico seria verdade.
fn constant_rate(nominal: Option<&str>, average: Option<&str>) -> Option<(u32, u32)> {
    let parse = |rate: Option<&str>| -> Option<f64> {
        let (num, den) = rate?.split_once('/')?;
        let (num, den) = (num.parse::<u32>().ok()?, den.parse::<u32>().ok()?);
        (den > 0).then(|| f64::from(num) / f64::from(den))
    };
    let (nominal, average) = (parse(nominal)?, parse(average)?);
    VIDEO_RATES.iter().copied().find(|&(num, den)| {
        let rate = f64::from(num) / f64::from(den);
        (rate - nominal).abs() < rate * 0.0004 && (rate - average).abs() < rate * 0.0004
    })
}

fn parse_mkv_duration(tag: &str) -> Option<u64> {
    let mut parts = tag.split(':');
    let h: u64 = parts.next()?.parse().ok()?;
    let m: u64 = parts.next()?.parse().ok()?;
    let s: f64 = parts.next()?.parse().ok()?;
    Some(((h * 3600 + m * 60) as f64 * 1000.0 + s * 1000.0) as u64)
}

pub fn plan_streams(probe_json: &str) -> anyhow::Result<SourcePlan> {
    let doc: ProbeDoc = serde_json::from_str(probe_json).context("ffprobe output")?;
    let chapters = plan_chapters(&doc.chapters);
    let mut video_codec = None;
    let mut video_codecs = None;
    let mut video_rate = None;
    let mut audios = Vec::new();
    let mut audio_index = 0usize;
    let mut audio_refused: Option<anyhow::Error> = None;
    let mut subtitles = Vec::new();
    let mut subtitle_index = 0usize;
    let mut bitmap_subtitles = 0usize;
    let mut attachments = 0usize;
    let mut duration_ms = doc
        .format
        .and_then(|f| f.duration)
        .and_then(|d| d.parse::<f64>().ok())
        .map(|s| (s * 1000.0) as u64)
        .unwrap_or(0);
    for stream in &doc.streams {
        match stream.codec_type.as_deref() {
            Some("video") if video_codec.is_none() => {
                let codec = stream.codec_name.clone().unwrap_or_default();
                match codec.as_str() {
                    "h264" | "hevc" | "av1" | "vp9" => {
                        video_codecs = video_codec_attr(
                            &codec,
                            stream.profile.as_deref(),
                            stream.level,
                            stream.pix_fmt.as_deref(),
                        );
                        video_rate = constant_rate(
                            stream.r_frame_rate.as_deref(),
                            stream.avg_frame_rate.as_deref(),
                        );
                        video_codec = Some(codec);
                    }
                    other => bail!("video codec {other:?} has no matrix entry"),
                }
            }
            Some("audio") => {
                let codec = stream.codec_name.clone().unwrap_or_default();
                let channels = stream.channels.unwrap_or(0);
                // Uma faixa que nao da para tocar (comentario num formato
                // estranho, 10 canais) fica de fora; o filme so falha se
                // nenhuma der.
                let action = match audio_action(&codec, channels) {
                    Ok(action) => action,
                    Err(err) => {
                        audio_refused.get_or_insert(err);
                        audio_index += 1;
                        continue;
                    }
                };
                audios.push(AudioTrack {
                    input_file: 0,
                    input_index: audio_index,
                    codec,
                    channels,
                    language: stream
                        .tags
                        .as_ref()
                        .and_then(|t| t.language.clone())
                        .unwrap_or_else(|| "und".into()),
                    action,
                });
                audio_index += 1;
            }
            Some("subtitle") => {
                let codec = stream.codec_name.clone().unwrap_or_default();
                if TEXT_SUBTITLE_CODECS.contains(&codec.as_str()) {
                    subtitles.push(SubtitleTrack {
                        input_index: subtitle_index,
                        codec,
                        language: stream
                            .tags
                            .as_ref()
                            .and_then(|t| t.language.clone())
                            .unwrap_or_else(|| "und".into()),
                        title: stream.tags.as_ref().and_then(|t| t.title.clone()).unwrap_or_default(),
                    });
                } else if BITMAP_SUBTITLE_CODECS.contains(&codec.as_str()) {
                    bitmap_subtitles += 1;
                }
                subtitle_index += 1;
            }
            Some("attachment") => attachments += 1,
            _ => {}
        }
        if duration_ms == 0 {
            if let Some(d) = stream.duration.as_ref().and_then(|d| d.parse::<f64>().ok()) {
                duration_ms = (d * 1000.0) as u64;
            }
            if let Some(tag) = stream.tags.as_ref().and_then(|t| t.duration.as_deref()) {
                if let Some(ms) = parse_mkv_duration(tag) {
                    duration_ms = ms;
                }
            }
        }
    }
    let video_codec = video_codec.context("no video stream")?;
    if audios.is_empty() {
        if let Some(err) = audio_refused {
            return Err(err);
        }
    }
    if duration_ms == 0 {
        bail!("source reports no usable duration");
    }
    Ok(SourcePlan { video_codec, video_codecs, video_rate, audios, duration_ms, subtitles, bitmap_subtitles, attachments,
        chapters,
    })
}

/// Output names mirror the client pipeline's grammar exactly: the server's
/// allowlist is the authorization, so a name outside it never gets signed.
pub fn region_prefix(region: u64) -> String {
    if region == 0 { String::new() } else { format!("r{region}_") }
}

/// Where a run starts, worked out so audio and video leave in step.
///
/// Every HLS variant (the video, each audio) is its own fMP4 muxer, and each
/// one zeroes its own first timestamp. What tells a player that the video's
/// first picture comes D seconds after its first decode (B-frames) is an edit
/// list, and players on Media Source Extensions - every browser, the TV -
/// ignore edit lists. So the alignment has to be in the samples themselves:
/// the audio must begin at the content time the video's first decode stands
/// for, which is the keyframe K minus D.
///
/// The video is copied, so it can only begin at a keyframe; `video_seek` sits a
/// little past K because ffmpeg backs a seek off by 3/23 s when the video has
/// B-frames, and from exactly K that lands on the keyframe BEFORE - a region
/// that started seconds early in picture and on time in sound.
#[derive(Debug, Clone, Copy, PartialEq, Default)]
pub struct RunSeek {
    /// `-ss` for the video input; None from the very start.
    pub video_seek: Option<f64>,
    /// `-ss` for the audio input(s); None from the very start.
    pub audio_seek: Option<f64>,
    /// Silence put in front of the audio when K - D is before zero.
    pub audio_delay_ms: u64,
}

/// ffmpeg backs a seek off by 3/23 s when the video has B-frames.
pub const SEEK_MARGIN_S: f64 = 0.25;

impl RunSeek {
    /// `keyframe` is K (0 from the start); `video_delay` is D in seconds.
    pub fn new(keyframe: f64, video_delay: f64) -> Self {
        let video_seek = (keyframe > 0.0).then(|| keyframe + SEEK_MARGIN_S);
        let audio_start = keyframe - video_delay.max(0.0);
        if audio_start > 0.0 {
            RunSeek { video_seek, audio_seek: Some(audio_start), audio_delay_ms: 0 }
        } else {
            RunSeek { video_seek, audio_seek: None, audio_delay_ms: ((-audio_start) * 1000.0).round() as u64 }
        }
    }

    /// The audio is cut or shifted, which a copied stream cannot do precisely.
    fn reshapes_audio(&self) -> bool {
        self.audio_seek.is_some() || self.audio_delay_ms > 0
    }
}

/// The decode-to-presentation delay of the video (D, seconds), read from an
/// ffmpeg `framecrc` of the first copied packets: pts minus dts of the first.
pub fn video_delay_from_framecrc(output: &str) -> Option<f64> {
    let mut timebase: Option<f64> = None;
    for line in output.lines() {
        let line = line.trim();
        if let Some(rest) = line.strip_prefix("#tb 0:") {
            let mut parts = rest.trim().split('/');
            let num: f64 = parts.next()?.trim().parse().ok()?;
            let den: f64 = parts.next()?.trim().parse().ok()?;
            if den > 0.0 { timebase = Some(num / den); }
            continue;
        }
        if line.starts_with('#') || line.is_empty() { continue; }
        let fields: Vec<&str> = line.split(',').map(|f| f.trim()).collect();
        if fields.len() < 3 || fields[0] != "0" { continue; }
        let dts: f64 = fields[1].parse().ok()?;
        let pts: f64 = fields[2].parse().ok()?;
        let delay = (pts - dts) * timebase?;
        return Some(delay.clamp(0.0, 2.0));
    }
    None
}

/// FFmpeg argv for one run: video copied, audio per the matrix, HLS fMP4 in
/// 4-second target segments, every output PUT to the loopback sink. The
/// first input carries the video; the audio is read through inputs of its
/// own (the same container opened again, when it is embedded), each with the
/// seek that keeps it in step with the video (see `RunSeek`).
pub fn ffmpeg_args(
    inputs: &[String],
    sink_base: &str,
    prefix: &str,
    plan: &SourcePlan,
    seek: &RunSeek,
    end_seconds: Option<f64>,
) -> Vec<String> {
    let mut args: Vec<String> = vec![
        "-nostdin".into(),
        "-hide_banner".into(),
        "-loglevel".into(),
        "error".into(),
        "-progress".into(),
        "pipe:1".into(),
    ];
    let add_input = |args: &mut Vec<String>, url: &str, at: Option<f64>| {
        if let Some(at) = at {
            args.extend(["-ss".into(), format!("{at:.3}")]);
        }
        if let Some(end) = end_seconds {
            args.extend(["-to".into(), format!("{end:.3}")]);
        }
        args.extend(["-protocol_whitelist".into(), "http,tcp".into(), "-i".into(), url.to_string()]);
    };
    add_input(&mut args, &inputs[0], seek.video_seek);
    // Uma entrada de audio por arquivo de origem, na ordem em que aparecem.
    let mut audio_inputs: Vec<usize> = Vec::new();
    for audio in &plan.audios {
        if !audio_inputs.contains(&audio.input_file) {
            audio_inputs.push(audio.input_file);
        }
    }
    for file in &audio_inputs {
        let url = inputs.get(*file).unwrap_or(&inputs[0]);
        add_input(&mut args, url, seek.audio_seek);
    }
    args.extend(["-map".into(), "0:v:0".into(), "-c:v".into(), "copy".into()]);
    if plan.video_codec == "hevc" {
        args.extend(["-tag:v".into(), "hvc1".into()]);
        // Sem a caixa dvcC/dvvC, que esta copia nao leva, ninguem le os dados
        // de Dolby Vision (NALs 62 e 63): so ocupam o decodificador da TV. A
        // imagem HDR10 de baixo fica igual.
        let mut filters = "filter_units=remove_types=62-63".to_string();
        // Muitos HEVC nao dizem a taxa dentro do video. Num 4K de 24 quadros
        // assim, a TV mostrou 20 quadros no ritmo de 30 por segundo e segurou
        // a imagem ate alcancar o relogio, a cada 0,83 s.
        if let Some((num, den)) = plan.video_rate {
            filters.push_str(&format!(",hevc_metadata=tick_rate={num}/{den}:num_ticks_poc_diff_one=1"));
        }
        args.extend(["-bsf:v".into(), filters]);
    } else if plan.video_codec == "h264" {
        // O mesmo para H.264, que conta em meios quadros (por isso o dobro).
        // Num episodio de 24 quadros que dizia 90 mil por segundo, a TV
        // engasgava. Marcar a taxa como fixa (fixed_frame_rate_flag) faz o
        // filtro recusar quase todo H.264; se ainda recusar, o video sai sem
        // ele (lib.rs).
        if let Some((num, den)) = plan.video_rate {
            args.extend(["-bsf:v".into(), format!("h264_metadata=tick_rate={}/{den}", num * 2)]);
        }
    }
    let mut var_map = vec!["v:0,agroup:aud".to_string()];
    for (out_index, audio) in plan.audios.iter().enumerate() {
        let input = 1 + audio_inputs.iter().position(|f| *f == audio.input_file).unwrap_or(0);
        args.extend(["-map".into(), format!("{}:a:{}", input, audio.input_index)]);
        let action = match (&audio.action, seek.reshapes_audio()) {
            (AudioAction::Copy, true) => AudioAction::ConvertAac { bitrate: aac_bitrate(audio.channels) },
            (action, _) => action.clone(),
        };
        match action {
            AudioAction::Copy => args.extend([format!("-c:a:{out_index}"), "copy".into()]),
            AudioAction::ConvertAac { bitrate } => {
                let mut filter = String::new();
                if seek.audio_delay_ms > 0 {
                    filter.push_str(&format!("adelay=delays={}:all=1,", seek.audio_delay_ms));
                }
                // async: buracos nos carimbos de tempo da origem viram silencio
                // (ou corte) em vez de o encoder emendar o audio e ir saindo de
                // sincronia ao longo do filme.
                filter.push_str("aresample=async=1:min_hard_comp=0.1,aformat=channel_layouts=7.1|5.1|stereo|mono");
                args.extend([
                    format!("-c:a:{out_index}"),
                    "aac".into(),
                    format!("-b:a:{out_index}"),
                    bitrate.to_string(),
                    format!("-filter:a:{out_index}"),
                    filter,
                ]);
            }
        }
        var_map.push(format!(
            "a:{out_index},agroup:aud,language:{}{}",
            safe_language(&audio.language),
            if out_index == 0 { ",default:yes" } else { "" },
        ));
    }
    args.extend([
        "-f".into(),
        "hls".into(),
        "-hls_time".into(),
        "4".into(),
        // Os primeiros trechos mais curtos: o player comeca com menos video
        // pronto (vale onde a origem tem quadros-chave frequentes).
        "-hls_init_time".into(),
        "2".into(),
        "-hls_playlist_type".into(),
        "event".into(),
        "-hls_segment_type".into(),
        "fmp4".into(),
        "-hls_flags".into(),
        "independent_segments".into(),
        "-master_pl_name".into(),
        format!("{prefix}master.m3u8"),
        "-hls_segment_filename".into(),
        format!("{sink_base}/{prefix}cs_%v_%d.m4s"),
        "-hls_fmp4_init_filename".into(),
        format!("{prefix}cinit_%v.mp4"),
        "-var_stream_map".into(),
        var_map.join(" "),
        "-method".into(),
        "PUT".into(),
        "-http_persistent".into(),
        "1".into(),
        format!("{sink_base}/{prefix}client_stream_%v.m3u8"),
    ]);
    args
}

fn safe_language(language: &str) -> String {
    let cleaned: String = language
        .chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .take(8)
        .collect();
    if cleaned.is_empty() { "und".into() } else { cleaned }
}

#[cfg(test)]
mod tests {
    use super::*;

    const PROBE: &str = r#"{
      "streams": [
        {"codec_type":"video","codec_name":"h264"},
        {"codec_type":"audio","codec_name":"aac","channels":2,"tags":{"language":"eng"}},
        {"codec_type":"audio","codec_name":"ac3","channels":6,"tags":{"language":"por"}}
      ],
      "format": {"duration":"634.500"}
    }"#;

    #[test]
    fn plans_copy_and_convert_by_the_matrix() {
        let plan = plan_streams(PROBE).unwrap();
        assert_eq!(plan.video_codec, "h264");
        assert_eq!(plan.duration_ms, 634_500);
        assert_eq!(plan.audios.len(), 2);
        assert_eq!(plan.audios[0].action, AudioAction::Copy);
        assert_eq!(plan.audios[1].action, AudioAction::ConvertAac { bitrate: 448_000 });
    }

    #[test]
    fn refuses_unlisted_codecs_clearly() {
        let mpeg2 = PROBE.replace("h264", "mpeg2video");
        assert!(plan_streams(&mpeg2).unwrap_err().to_string().contains("matrix"));
        let wide = PROBE.replace("\"channels\":6", "\"channels\":10").replace("\"channels\":2", "\"channels\":10");
        assert!(plan_streams(&wide).unwrap_err().to_string().contains("channels"));
    }

    #[test]
    fn truehd_becomes_aac_and_an_unplayable_track_is_left_out() {
        let truehd = PROBE.replace("\"ac3\"", "\"truehd\"").replace("\"channels\":6", "\"channels\":8");
        let plan = plan_streams(&truehd).unwrap();
        assert_eq!(plan.audios[1].action, AudioAction::ConvertAac { bitrate: 448_000 });

        // Uma faixa desconhecida sai; as outras ficam, com o indice certo.
        let odd = PROBE.replace("\"aac\"", "\"cook\"");
        let plan = plan_streams(&odd).unwrap();
        assert_eq!(plan.audios.len(), 1);
        assert_eq!(plan.audios[0].language, "por");
        assert_eq!(plan.audios[0].input_index, 1);

        // Nenhuma faixa que toque: o erro de verdade, nao um filme mudo.
        let none = odd.replace("\"ac3\"", "\"cook\"");
        assert!(plan_streams(&none).unwrap_err().to_string().contains("matrix"));
    }

    #[test]
    fn av1_and_vp9_copy_and_carry_a_codecs_string() {
        let av1 = PROBE.replace(
            r#"{"codec_type":"video","codec_name":"h264"}"#,
            r#"{"codec_type":"video","codec_name":"av1","profile":"Main","level":1,"pix_fmt":"yuv420p10le"}"#,
        );
        let plan = plan_streams(&av1).unwrap();
        assert_eq!(plan.video_codec, "av1");
        assert_eq!(plan.video_codecs.as_deref(), Some("av01.0.01M.10"));

        let vp9 = PROBE.replace(
            r#"{"codec_type":"video","codec_name":"h264"}"#,
            r#"{"codec_type":"video","codec_name":"vp9","profile":"Profile0","level":-99,"pix_fmt":"yuv420p"}"#,
        );
        let plan = plan_streams(&vp9).unwrap();
        assert_eq!(plan.video_codecs.as_deref(), Some("vp09.00.10.08"));

        let plan = plan_streams(PROBE).unwrap();
        assert_eq!(plan.video_codecs, None, "avc is read off the init segment; the master stays as it was");
    }

    #[test]
    fn duration_can_come_from_mkv_tags() {
        let probe = r#"{
          "streams": [
            {"codec_type":"video","codec_name":"hevc","tags":{"DURATION":"00:41:59.940000000"}}
          ]
        }"#;
        let plan = plan_streams(probe).unwrap();
        assert_eq!(plan.duration_ms, 2_519_940);
    }

    #[test]
    fn args_name_objects_inside_the_server_grammar() {
        let plan = plan_streams(PROBE).unwrap();
        let args = ffmpeg_args(&["http://127.0.0.1:9/in/c".to_string()], "http://127.0.0.1:9/out/c", "r2_", &plan, &RunSeek::default(), None);
        let joined = args.join(" ");
        assert!(joined.contains("r2_cs_%v_%d.m4s"));
        assert!(joined.contains("r2_cinit_%v.mp4"));
        assert!(joined.contains("r2_master.m3u8"));
        assert!(joined.ends_with("r2_client_stream_%v.m3u8"));
        assert!(joined.contains("v:0,agroup:aud a:0,agroup:aud,language:eng,default:yes a:1,agroup:aud,language:por"));
        assert!(joined.contains("-c:a:0 copy"));
        assert!(joined.contains("-c:a:1 aac -b:a:1 448000"));
    }

    #[test]
    fn only_hevc_loses_its_dolby_vision_data() {
        let args = |codec: &str| {
            let plan = plan_streams(&PROBE.replace("h264", codec)).unwrap();
            ffmpeg_args(&["http://x/in".to_string()], "http://x/out", "", &plan, &RunSeek::default(), None).join(" ")
        };
        assert!(args("hevc").contains("-c:v copy -tag:v hvc1 -bsf:v filter_units=remove_types=62-63"));
        assert!(!args("h264").contains("-bsf"));
    }

    #[test]
    fn hevc_carries_its_frame_rate_only_when_it_is_constant() {
        let args = |codec: &str, nominal: &str, average: &str| {
            let video = format!(r#""codec_name":"{codec}","r_frame_rate":"{nominal}","avg_frame_rate":"{average}""#);
            let plan = plan_streams(&PROBE.replace(r#""codec_name":"h264""#, &video)).unwrap();
            ffmpeg_args(&["http://x/in".to_string()], "http://x/out", "", &plan, &RunSeek::default(), None).join(" ")
        };
        let film = args("hevc", "24000/1001", "24000/1001");
        assert!(film.contains("filter_units=remove_types=62-63,hevc_metadata=tick_rate=24000/1001:num_ticks_poc_diff_one=1 "));
        assert!(args("hevc", "25/1", "12500/500").contains("tick_rate=25/1:"));
        assert!(args("hevc", "25822/1077", "25822/1077").contains("tick_rate=24000/1001:"));
        assert!(args("hevc", "24/1", "24/1").contains("tick_rate=24/1:"));
        for (nominal, average) in [("60/1", "24000/1001"), ("24/1", "24000/1001"), ("0/0", "0/0"), ("90000/1", "90000/1"), ("24", "24/1")] {
            assert!(!args("hevc", nominal, average).contains("hevc_metadata"), "{nominal} {average}");
        }
        assert!(args("h264", "24000/1001", "24000/1001").contains("-bsf:v h264_metadata=tick_rate=48000/1001 "));
        assert!(args("h264", "25/1", "25/1").contains("h264_metadata=tick_rate=50/1 "));
        assert!(!args("h264", "60/1", "24000/1001").contains("-bsf"));
        assert!(!args("vp9", "24/1", "24/1").contains("-bsf"));
        let film = plan_streams(&PROBE.replace(r#""codec_name":"h264""#, r#""codec_name":"h264","r_frame_rate":"24/1","avg_frame_rate":"24/1""#)).unwrap();
        let plain = ffmpeg_args(&["http://x/in".to_string()], "http://x/out", "", &without_rate(&film), &RunSeek::default(), None).join(" ");
        assert!(!plain.contains("-bsf"));
        assert!(bitstream_filter_refused("[vost#0:0/copy @ 0x1] Error initializing bitstream filter: h264_metadata"));
        assert!(!bitstream_filter_refused("Stream ends prematurely at 0"));
    }

    #[test]
    fn subtitle_streams_keep_their_stream_order() {
        let probe = r#"{
          "streams": [
            {"codec_type":"video","codec_name":"h264"},
            {"codec_type":"subtitle","codec_name":"hdmv_pgs_subtitle","tags":{"language":"eng"}},
            {"codec_type":"subtitle","codec_name":"ass","tags":{"language":"por","title":"Português"}},
            {"codec_type":"subtitle","codec_name":"subrip"},
            {"codec_type":"attachment","codec_name":"ttf","tags":{"filename":"a.ttf"}}
          ],
          "format": {"duration":"10"}
        }"#;
        let plan = plan_streams(probe).unwrap();
        assert_eq!(plan.bitmap_subtitles, 1);
        assert_eq!(plan.attachments, 1);
        assert_eq!(plan.subtitles.len(), 2);
        assert_eq!(plan.subtitles[0], SubtitleTrack { input_index: 1, codec: "ass".into(), language: "por".into(), title: "Português".into() });
        assert_eq!(plan.subtitles[1].input_index, 2);
        assert_eq!(plan.subtitles[1].language, "und");
    }

    #[test]
    fn separate_streams_map_each_input_once() {
        let mut plan = plan_streams(PROBE).unwrap();
        plan.audios[0].input_file = 1;
        plan.audios[0].input_index = 0;
        plan.audios[1].input_file = 2;
        plan.audios[1].input_index = 0;
        let inputs: Vec<String> = ["v", "a1", "a2"].iter().map(|s| format!("http://127.0.0.1:9/in/{s}")).collect();
        let args = ffmpeg_args(&inputs, "http://127.0.0.1:9/out/c", "", &plan, &RunSeek::default(), None);
        let joined = args.join(" ");
        assert_eq!(joined.matches(" -i ").count(), 3);
        assert!(joined.contains("-map 0:v:0"));
        assert!(joined.contains("-map 1:a:0"));
        assert!(joined.contains("-map 2:a:0"));
        assert!(!joined.contains("-ss"));
    }

    #[test]
    fn a_region_seeks_video_past_the_keyframe_and_audio_to_k_minus_d() {
        let plan = plan_streams(PROBE).unwrap();
        let seek = RunSeek::new(30.03, 0.083);
        assert_eq!(seek.video_seek, Some(30.03 + SEEK_MARGIN_S));
        assert!((seek.audio_seek.unwrap() - 29.947).abs() < 1e-9);
        let args = ffmpeg_args(&["http://127.0.0.1:9/in/c".to_string()], "http://127.0.0.1:9/out/c", "r2_", &plan, &seek, None);
        let joined = args.join(" ");
        // O mesmo arquivo aberto duas vezes: video no quadro-chave, audio em K-D.
        assert!(joined.contains("-ss 30.280 -protocol_whitelist http,tcp -i http://127.0.0.1:9/in/c"));
        assert!(joined.contains("-ss 29.947 -protocol_whitelist http,tcp -i http://127.0.0.1:9/in/c"));
        assert!(joined.contains("-map 0:v:0"));
        assert!(joined.contains("-map 1:a:0"));
        assert!(joined.contains("-map 1:a:1"));
        // Cortado, o audio que era copiado passa a ser convertido (copia nao corta no ponto).
        assert!(!joined.contains("-c:a:0 copy"));
        assert!(joined.contains("-c:a:0 aac"));
    }

    #[test]
    fn from_the_start_the_audio_waits_for_the_first_picture() {
        let seek = RunSeek::new(0.0, 0.125);
        assert_eq!(seek, RunSeek { video_seek: None, audio_seek: None, audio_delay_ms: 125 });
        let plan = plan_streams(PROBE).unwrap();
        let joined = ffmpeg_args(&["http://x/in".to_string()], "http://x/out", "", &plan, &seek, None).join(" ");
        assert!(joined.contains("adelay=delays=125:all=1,aresample=async=1:min_hard_comp=0.1,aformat="));
        assert!(!joined.contains("-ss"));
    }

    #[test]
    fn no_b_frames_no_reshaping() {
        let seek = RunSeek::new(0.0, 0.0);
        let plan = plan_streams(PROBE).unwrap();
        let joined = ffmpeg_args(&["http://x/in".to_string()], "http://x/out", "", &plan, &seek, None).join(" ");
        assert!(joined.contains("-c:a:0 copy"));
        assert!(!joined.contains("adelay"));
    }

    #[test]
    fn video_delay_reads_framecrc() {
        let out = "#tb 0: 1/1000\n#media_type 0: video\n0,     -10088,     -10005,       41,       97, 0x3cb41ee0\n";
        assert!((video_delay_from_framecrc(out).unwrap() - 0.083).abs() < 1e-9);
        assert_eq!(video_delay_from_framecrc(""), None);
    }

    #[test]
    fn region_prefixes() {
        assert_eq!(region_prefix(0), "");
        assert_eq!(region_prefix(3), "r3_");
    }
}

#[cfg(test)]
mod chapter_tests {
    use super::*;

    #[test]
    fn chapters_come_from_ffprobe_in_order_with_fallback_titles() {
        let json = r#"{"streams":[{"codec_type":"video","codec_name":"h264"}],"format":{"duration":"100"},
            "chapters":[{"start_time":"0.000000","end_time":"10.5","tags":{"title":" Intro "}},
                        {"start_time":"10.5","end_time":"10.5"},
                        {"start_time":"10.5","end_time":"99.0"}]}"#;
        let plan = plan_streams(json).unwrap();
        assert_eq!(plan.chapters, vec![
            Chapter { start_ms: 0, end_ms: 10_500, title: "Intro".into() },
            Chapter { start_ms: 10_500, end_ms: 99_000, title: "3".into() },
        ]);
    }
}

#[cfg(test)]
mod print_args {
    /// Imprime o argv de uma regiao para conferir com o ffmpeg de verdade
    /// (`cargo test print_region_args -- --ignored --nocapture`).
    #[test]
    #[ignore]
    fn print_region_args() {
        let probe = r#"{"streams":[{"codec_type":"video","codec_name":"h264"},{"codec_type":"audio","codec_name":"ac3","channels":2,"tags":{"language":"por"}}],"format":{"duration":"60"}}"#;
        let plan = super::plan_streams(probe).unwrap();
        for (k, d) in [(0.0, 0.083), (30.03, 0.083)] {
            let seek = super::RunSeek::new(k, d);
            println!("ARGS {}", super::ffmpeg_args(&["SRC".into()], "OUT", "", &plan, &seek, None).join(" "));
        }
    }
}
