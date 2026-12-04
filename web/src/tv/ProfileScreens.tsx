import { useEffect, useRef, useState } from 'react'
import qrcode from 'qrcode-generator'
import { AVATARS } from './avatarList'
import { AvatarArt, ProfileImage } from './avatars'
import { KEY, focusFirst, isKey, move, throttleRepeat, type Direction } from './focus'
import { Icon } from './ui'
import { MAIN_ID, MAX_PROFILES, NAME_MAX, removeProfile, saveProfile, useProfiles, type Profile } from './profiles'

const ARROWS: Record<string, Direction> = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' }
const pace = throttleRepeat(110)

/** Setas e Voltar numa tela que nao esta dentro do app (TvApp cuida das dele). */
function useScreenKeys(onBack: () => void, rootRef: React.RefObject<HTMLElement | null>) {
  const back = useRef(onBack)
  back.current = onBack
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return
      if (isKey(event, KEY.back)) { event.preventDefault(); back.current(); return }
      // Digitando o nome com um teclado de verdade (testes no PC).
      if (document.activeElement instanceof HTMLInputElement) return
      const direction = ARROWS[event.key]
      if (direction) {
        event.preventDefault()
        if (pace(event)) move(direction)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  useEffect(() => {
    const timer = window.setTimeout(() => { if (rootRef.current) focusFirst(rootRef.current) }, 30)
    return () => window.clearTimeout(timer)
  }, [rootRef])
}

/** "Quem esta assistindo?" */
export function ProfilePicker({ onPick, onBack }: { onPick: (profile: Profile) => void; onBack: () => void }) {
  const { profiles, last } = useProfiles()
  const [editing, setEditing] = useState(false)
  const [open, setOpen] = useState<Profile | 'new' | null>(null)
  const rootRef = useRef<HTMLDivElement>(null)
  useScreenKeys(() => (editing ? setEditing(false) : onBack()), rootRef)
  if (open) {
    return <ProfileEditor profile={open === 'new' ? null : open} onDone={() => { setOpen(null); setEditing(false) }} />
  }
  return (
    <div className="tv-profiles" data-layer-top ref={rootRef}>
      <div className="tv-profiles-brand">juntos</div>
      <h1 className="tv-profiles-title">{editing ? 'Escolha o perfil para editar' : 'Quem está assistindo?'}</h1>
      <div className="tv-profiles-row" data-row>
        {profiles.map((profile) => (
          <button key={profile.id} type="button" className={`tv-profile${editing ? ' is-editing' : ''}`} data-focus
            data-autofocus={profile.id === (last ?? MAIN_ID) ? true : undefined}
            onClick={() => (editing ? setOpen(profile) : onPick(profile))}>
            <ProfileImage profile={profile} className="tv-profile-pic" />
            {editing ? <span className="tv-profile-pen"><Icon name="edit" size={40} /></span> : null}
            <span className="tv-profile-name">{profile.name}</span>
          </button>
        ))}
        {profiles.length < MAX_PROFILES ? (
          <button type="button" className="tv-profile is-add" data-focus onClick={() => setOpen('new')}>
            <span className="tv-avatar tv-profile-pic tv-profile-plus"><Icon name="plus" size={72} /></span>
            <span className="tv-profile-name">Adicionar</span>
          </button>
        ) : null}
      </div>
      <div className="tv-profiles-actions" data-row>
        <button type="button" className="tv-btn tv-glass" data-focus onClick={() => setEditing((on) => !on)}>
          <span>{editing ? 'Pronto' : 'Editar perfis'}</span>
        </button>
      </div>
    </div>
  )
}

const LETTERS = 'abcdefghijklmnopqrstuvwxyz'.split('')

/** Criar ou editar um perfil: nome, avatar pronto ou foto pelo celular. */
export function ProfileEditor({ profile, onDone }: { profile: Profile | null; onDone: () => void }) {
  const [name, setName] = useState(profile?.name ?? '')
  const [avatar, setAvatar] = useState(profile?.avatar ?? AVATARS[Math.floor(Math.random() * AVATARS.length)].id)
  const [photo, setPhoto] = useState(profile?.photo)
  const [qr, setQr] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  useScreenKeys(() => (qr ? setQr(false) : confirmDelete ? setConfirmDelete(false) : onDone()), rootRef)

  const type = (key: string) => setName((now) => {
    if (now.length >= NAME_MAX) return now
    // Primeira letra de cada palavra em maiuscula: no controle nao ha Shift.
    const upper = now.length === 0 || now.endsWith(' ')
    return now + (upper ? key.toUpperCase() : key)
  })
  const save = () => {
    const saved = saveProfile({ id: profile?.id, name, avatar, ...(photo ? { photo } : {}) })
    if (saved) onDone()
  }

  if (qr) {
    return <PhotoQr onPhoto={(url) => { setPhoto(url); setQr(false) }} onCancel={() => setQr(false)} />
  }
  return (
    <div className="tv-profiles tv-profile-editor" data-layer-top ref={rootRef}>
      <h1 className="tv-profiles-title">{profile ? 'Editar perfil' : 'Novo perfil'}</h1>
      <div className="tv-editor-body">
        <div className="tv-editor-side">
          <ProfileImage profile={{ avatar, photo }} className="tv-editor-pic" />
          <div className={`tv-editor-name${name ? '' : ' is-empty'}`}>{name || 'Nome'}<span className="tv-caret" /></div>
          <div className="tv-keyboard tv-editor-keys">
            {[0, 1, 2, 3].map((line) => (
              <div key={line} className="tv-keyboard-line" data-row>
                {LETTERS.slice(line * 7, line * 7 + 7).map((key, j) => (
                  <button key={key} type="button" className="tv-key" data-focus data-autofocus={!profile && line === 0 && j === 0 ? true : undefined} onClick={() => type(key)}>{key}</button>
                ))}
              </div>
            ))}
            <div className="tv-keyboard-line" data-row>
              <button type="button" className="tv-key is-wide" data-focus onClick={() => type(' ')}><Icon name="space" size={30} /> Espaço</button>
              <button type="button" className="tv-key is-wide" data-focus onClick={() => setName((now) => now.slice(0, -1))}><Icon name="del" size={30} /> Apagar</button>
            </div>
          </div>
        </div>
        <div className="tv-editor-main">
          <h2 className="tv-row-title">Escolha um avatar</h2>
          <div className="tv-avatar-grid">
            {[0, 1].map((line) => (
              <div key={line} className="tv-avatar-line" data-row>
                {AVATARS.slice(line * 8, line * 8 + 8).map((item) => (
                  <button key={item.id} type="button" className={`tv-avatar-pick${!photo && avatar === item.id ? ' is-on' : ''}`} data-focus
                    data-autofocus={profile && !photo && avatar === item.id ? true : undefined}
                    aria-label="Avatar" onClick={() => { setAvatar(item.id); setPhoto(undefined) }}>
                    <span className="tv-avatar"><AvatarArt id={item.id} /></span>
                  </button>
                ))}
              </div>
            ))}
          </div>
          <div className="tv-actions" data-row>
            <button type="button" className={`tv-btn tv-glass${photo ? ' is-on' : ''}`} data-focus data-autofocus={profile && photo ? true : undefined} onClick={() => setQr(true)}>
              <Icon name="phone" size={34} /><span>{photo ? 'Trocar a foto' : 'Foto pelo celular'}</span>
            </button>
          </div>
          <div className="tv-actions" data-row>
            <button type="button" className="tv-btn is-primary" data-focus disabled={!name.trim()} onClick={save}><span>Salvar</span></button>
            <button type="button" className="tv-btn tv-glass" data-focus onClick={onDone}><span>Cancelar</span></button>
            {profile && profile.id !== MAIN_ID ? (
              confirmDelete
                ? <button type="button" className="tv-btn tv-btn-danger" data-focus data-autofocus onClick={() => { removeProfile(profile.id); onDone() }}><span>Apagar de vez</span></button>
                : <button type="button" className="tv-btn tv-glass" data-focus onClick={() => setConfirmDelete(true)}><span>Apagar perfil</span></button>
            ) : null}
          </div>
          {confirmDelete ? <p className="tv-editor-warn">O “Continuar assistindo” e a lista deste perfil serão apagados nesta TV.</p> : null}
        </div>
      </div>
    </div>
  )
}

type QrState =
  | { stage: 'asking' }
  | { stage: 'ready'; url: string; token: string; expiresAt: number }
  | { stage: 'error'; message: string }

/** Desenha o QR como SVG (quadradinhos escuros sobre branco). */
export function QrCode({ text, size }: { text: string; size: number }) {
  const qr = qrcode(0, 'M')
  qr.addData(text)
  qr.make()
  const count = qr.getModuleCount()
  let path = ''
  for (let r = 0; r < count; r++) {
    for (let c = 0; c < count; c++) if (qr.isDark(r, c)) path += `M${c + 4} ${r + 4}h1v1h-1z`
  }
  return (
    <svg className="tv-qr" width={size} height={size} viewBox={`0 0 ${count + 8} ${count + 8}`} shapeRendering="crispEdges" aria-label={text}>
      <rect width={count + 8} height={count + 8} fill="#fff" />
      <path d={path} fill="#000" />
    </svg>
  )
}

/**
 * Foto pelo celular: a TV pede um codigo de uso unico ao servidor, mostra o
 * QR da pagina de envio e pergunta de tempos em tempos se a foto chegou.
 */
export function PhotoQr({ onPhoto, onCancel }: { onPhoto: (url: string) => void; onCancel: () => void }) {
  const [state, setState] = useState<QrState>({ stage: 'asking' })
  const [attempt, setAttempt] = useState(0)
  const rootRef = useRef<HTMLDivElement>(null)
  const done = useRef(onPhoto)
  done.current = onPhoto
  useScreenKeys(onCancel, rootRef)

  useEffect(() => {
    let live = true
    setState({ stage: 'asking' })
    fetch('/api/profile-photos/tokens', { method: 'POST' })
      .then((response) => {
        if (response.status === 403) throw new Error('Isto só funciona com a TV e o celular na rede de casa.')
        if (!response.ok) throw new Error('O servidor do juntos não respondeu. Tente de novo.')
        return response.json() as Promise<{ token: string; path: string; expiresAt: number }>
      })
      .then((got) => { if (live) setState({ stage: 'ready', url: location.origin + got.path, token: got.token, expiresAt: got.expiresAt }) })
      .catch((error: unknown) => { if (live) setState({ stage: 'error', message: error instanceof Error ? error.message : 'Não deu certo.' }) })
    return () => { live = false }
  }, [attempt])

  const token = state.stage === 'ready' ? state.token : null
  useEffect(() => {
    if (!token) return
    let live = true
    const check = () => {
      fetch(`/api/profile-photos/tokens/${token}`)
        .then((response) => response.json() as Promise<{ status: string; photo?: string }>)
        .then((got) => {
          if (!live) return
          if (got.status === 'done' && got.photo) done.current(got.photo)
          else if (got.status === 'expired' || got.status === 'unknown') setState({ stage: 'error', message: 'O código expirou.' })
        })
        .catch(() => {})
    }
    const timer = window.setInterval(check, 2000)
    return () => { live = false; window.clearInterval(timer) }
  }, [token])

  return (
    <div className="tv-profiles tv-photo-qr" data-layer-top ref={rootRef}>
      <h1 className="tv-profiles-title">Foto pelo celular</h1>
      <div className="tv-qr-body">
        <div className="tv-qr-box">
          {state.stage === 'ready' ? <QrCode text={state.url} size={420} /> : <div className="tv-qr-wait">{state.stage === 'error' ? '!' : <span className="tv-spinner" />}</div>}
        </div>
        <ol className="tv-qr-steps">
          <li>Abra a câmera do celular e aponte para o código.</li>
          <li>Toque no link, escolha uma foto e envie.</li>
          <li>A foto aparece aqui sozinha.</li>
          {state.stage === 'ready' ? <li className="tv-qr-url">Ou digite no navegador: <b>{state.url}</b></li> : null}
          {state.stage === 'error' ? <li className="tv-qr-error">{state.message}</li> : null}
          <li className="tv-qr-note">O celular precisa estar no mesmo Wi-Fi. O código vale 10 minutos e uma foto.</li>
        </ol>
      </div>
      <div className="tv-actions" data-row>
        {state.stage === 'error' ? <button type="button" className="tv-btn is-primary" data-focus data-autofocus onClick={() => setAttempt((n) => n + 1)}><span>Gerar outro código</span></button> : null}
        <button type="button" className="tv-btn tv-glass" data-focus data-autofocus={state.stage !== 'error' ? true : undefined} onClick={onCancel}><span>Voltar</span></button>
      </div>
    </div>
  )
}
