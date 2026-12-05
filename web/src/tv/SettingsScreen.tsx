import { useEffect, useRef, useState } from 'react'
import type { LanguageChoice, QualityChoice } from '../catalog/autoPick'
import { focusFirst } from './focus'
import { readTvSettings, writeTvSettings, type TvSettings } from './settings'
import { forgetMeasure, fxReason, useFxTier, type FxChoice, type FxTier } from './fx'

const QUALITIES: Array<[QualityChoice, string]> = [['auto', 'Automática'], ['2160p', '4K'], ['1080p', 'Full HD'], ['720p', 'HD']]
const EFFECTS: Array<[FxChoice, string]> = [['auto', 'Automático'], ['full', 'Completos'], ['lite', 'Leves'], ['legacy', 'Legado']]
const TIER_LABEL: Record<FxTier, string> = { glass: 'vidro líquido', frost: 'vidro fosco', lite: 'leves', legacy: 'legado' }
const LANGUAGES: Array<[LanguageChoice, string]> = [['dubbed', 'Dublado'], ['original', 'Original (legendado)'], ['auto', 'Tanto faz']]

export function SettingsScreen({ active }: { active: boolean }) {
  const [settings, setSettings] = useState<TvSettings>(readTvSettings)
  const rootRef = useRef<HTMLDivElement>(null)
  const tier = useFxTier()
  const reason = fxReason()
  useEffect(() => {
    if (active && rootRef.current && !rootRef.current.contains(document.activeElement)) focusFirst(rootRef.current)
  }, [active])
  const change = (next: Partial<TvSettings>) => {
    const merged = { ...settings, ...next }
    setSettings(merged)
    writeTvSettings(merged)
  }
  return (
    <div className="tv-page" ref={rootRef}>
      <div className="tv-page-scroll" data-scroll="320">
        <div className="tv-scroll-inner">
        <h1 className="tv-page-title">Configurações</h1>
        <section className="tv-setting">
          <h2>Qualidade preferida</h2>
          <p>Em 4K o vídeo demora mais para começar. Full HD é o melhor equilíbrio na maioria das TVs.</p>
          <div className="tv-setting-options" data-row>
            {QUALITIES.map(([value, label]) => (
              <button key={value} type="button" data-focus data-autofocus={value === settings.quality ? true : undefined} className={`tv-chip${settings.quality === value ? ' is-on' : ''}`} onClick={() => change({ quality: value })}>{label}</button>
            ))}
          </div>
        </section>
        <section className="tv-setting">
          <h2>Idioma do áudio</h2>
          <div className="tv-setting-options" data-row>
            {LANGUAGES.map(([value, label]) => (
              <button key={value} type="button" data-focus className={`tv-chip${settings.language === value ? ' is-on' : ''}`} onClick={() => change({ language: value })}>{label}</button>
            ))}
          </div>
        </section>
        <section className="tv-setting">
          <h2>Legendas em português automáticas</h2>
          <p>Liga a legenda sozinha quando o áudio não é em português.</p>
          <div className="tv-setting-options" data-row>
            <button type="button" data-focus className={`tv-chip${settings.autoSubs ? ' is-on' : ''}`} onClick={() => change({ autoSubs: true })}>Ligadas</button>
            <button type="button" data-focus className={`tv-chip${!settings.autoSubs ? ' is-on' : ''}`} onClick={() => change({ autoSubs: false })}>Desligadas</button>
          </div>
        </section>
        <section className="tv-setting">
          <h2>Efeitos visuais</h2>
          <p>Vidro, brilhos e fundo ambiente. No automático, a TV é medida e usa o máximo que aguenta sem engasgar. O legado volta ao visual de antes, sem animações, para TVs que travam. Agora: <b>{TIER_LABEL[tier]}</b>{reason ? ` (${reason})` : ''}.</p>
          <div className="tv-setting-options" data-row>
            {EFFECTS.map(([value, label]) => (
              <button key={value} type="button" data-focus className={`tv-chip${settings.effects === value ? ' is-on' : ''}`}
                onClick={() => { if (value === 'auto') forgetMeasure(); change({ effects: value, effectsChosen: value !== 'auto' }) }}>{label}</button>
            ))}
          </div>
        </section>
        <section className="tv-setting">
          <h2>Sobre</h2>
          <p>Conectado ao servidor em <b>{location.host}</b>. Ele precisa estar ligado e na mesma rede da TV. As atualizações chegam sozinhas.</p>
          <div className="tv-setting-options" data-row>
            <button type="button" data-focus className="tv-chip" onClick={() => location.reload()}>Recarregar o app</button>
          </div>
        </section>
        </div>
      </div>
    </div>
  )
}
