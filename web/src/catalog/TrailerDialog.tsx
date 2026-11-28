import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import { useT } from '../i18n/useT'
import type { MetaTrailer } from './tmdb'

interface TrailerDialogProps {
  trailers: MetaTrailer[]
  title: string
  onClose: () => void
}

/**
 * O trailer por cima de tudo. youtube-nocookie: o YouTube so grava cookie se
 * a pessoa der play, nao so por abrir a pagina do filme.
 */
export function TrailerDialog({ trailers, title, onClose }: TrailerDialogProps) {
  const t = useT()
  const [index, setIndex] = useState(0)
  const current = trailers[index]
  useEffect(() => {
    // Na captura e parando ali: o Esc fecha so o trailer, nao os detalhes atras.
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.stopPropagation()
      event.preventDefault()
      onClose()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [onClose])
  if (!current) return null
  // Direto no body: dentro dos detalhes (que tem transform) o "fixed" ficava
  // preso a caixa dos detalhes em vez de cobrir a tela.
  return createPortal(
    <div className="trailer-backdrop" role="dialog" aria-modal="true" aria-label={`${t('details.trailer')}: ${title}`} onClick={onClose}>
      <div className="trailer-box" onClick={(event) => event.stopPropagation()}>
        <button type="button" className="trailer-close" aria-label={t('details.close')} onClick={onClose}>
          <X size={18} aria-hidden="true" />
        </button>
        <div className="trailer-frame">
          <iframe
            key={current.ytId}
            src={`https://www.youtube-nocookie.com/embed/${current.ytId}?autoplay=1&rel=0&modestbranding=1`}
            title={current.title || title}
            allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
            allowFullScreen
            referrerPolicy="strict-origin-when-cross-origin"
          />
        </div>
        {trailers.length > 1 ? (
          <div className="trailer-picks" role="tablist" aria-label={t('details.trailer')}>
            {trailers.map((trailer, position) => (
              <button
                key={trailer.ytId}
                type="button"
                role="tab"
                aria-selected={position === index}
                className={position === index ? 'is-on' : ''}
                onClick={() => setIndex(position)}
              >
                {trailer.title || `${t('details.trailer')} ${position + 1}`}
              </button>
            ))}
          </div>
        ) : null}
      </div>
    </div>,
    document.body,
  )
}
