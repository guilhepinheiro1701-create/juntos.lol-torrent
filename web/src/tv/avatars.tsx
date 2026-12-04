import type { Profile } from './profiles'
import { avatarById } from './avatarList'

/** O avatar pronto (sem foto). */
export function AvatarArt({ id }: { id: string }) {
  return <img className="tv-avatar-art" src={avatarById(id).src} alt="" decoding="async" />
}

/** A imagem do perfil: a foto, se houver, ou o avatar. */
export function ProfileImage({ profile, className }: { profile: Pick<Profile, 'avatar' | 'photo'>; className?: string }) {
  return (
    <span className={`tv-avatar ${className ?? ''}`}>
      {profile.photo ? <img src={profile.photo} alt="" decoding="async" /> : <AvatarArt id={profile.avatar} />}
    </span>
  )
}
