import { useState } from 'react'
import { Boot } from './Boot'
import { ProfilePicker } from './ProfileScreens'
import { TvApp } from './TvApp'
import { exitApp } from './tizen'
import { leaveProfile, selectProfile, sessionProfile } from './profiles'
import { markFirstCover, markTelemetry } from './telemetry'

type Stage = { at: 'boot' } | { at: 'pick' } | { at: 'app'; profile: string }

/**
 * A abertura (que ja baixa o catalogo), a escolha do perfil e o app. Trocar
 * de perfil remonta o app inteiro: cada perfil le as proprias listas.
 */
export function TvRoot() {
  // A pagina recarregou sozinha (versao nova): volta para o mesmo perfil.
  const [again] = useState(sessionProfile)
  const [stage, setStage] = useState<Stage>({ at: 'boot' })
  const enter = (id: string) => {
    markFirstCover('capaDepoisDoPerfil', performance.now())
    selectProfile(id)
    setStage({ at: 'app', profile: id })
  }
  if (stage.at === 'boot') {
    return <Boot fast={again !== null} onReady={() => { markTelemetry('abertura', performance.now()); if (again) enter(again); else setStage({ at: 'pick' }) }} />
  }
  if (stage.at === 'pick') return <ProfilePicker onPick={(profile) => enter(profile.id)} onBack={exitApp} />
  return <TvApp key={stage.profile} onSwitchProfile={() => { leaveProfile(); setStage({ at: 'pick' }) }} />
}
