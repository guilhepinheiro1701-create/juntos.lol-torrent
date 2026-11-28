import { memo } from 'react'
import { useT } from '../i18n/useT'
import { Carousel } from './Carousel'
import { FadeImg } from './FadeImg'
import type { CatalogMeta } from './tmdb'
import type { TitleOpen } from './PosterCard'

interface Top10RowProps {
  title: string
  metas: CatalogMeta[]
  onOpen: (open: TitleOpen) => void
}

/**
 * Os 10 mais populares agora, com o numero da posicao grande, vazado, atras
 * da capa - a forma que as plataformas usam para "o que todo mundo esta
 * vendo", sem precisar de texto nenhum.
 */
export const Top10Row = memo(function Top10Row({ title, metas, onOpen }: Top10RowProps) {
  const t = useT()
  const top = metas.filter((meta) => meta.poster).slice(0, 10)
  if (top.length < 3) return null
  return (
    <section className="catalog-row top10-row" aria-label={title}>
      <h2>{title}</h2>
      <Carousel prevLabel={t('catalog.scrollBack')} nextLabel={t('catalog.scrollForward')}>
        {top.map((meta, index) => (
          <button
            key={`${meta.type}:${meta.id}`}
            type="button"
            className="top10-card"
            aria-label={`${index + 1}. ${meta.name}`}
            onClick={(event) => onOpen({ meta, rect: event.detail > 0 ? event.currentTarget.querySelector('.top10-art')?.getBoundingClientRect() : undefined })}
          >
            <span className="top10-rank" aria-hidden="true">{index + 1}</span>
            <span className="top10-art">
              <FadeImg src={meta.poster} alt="" loading="lazy" />
            </span>
          </button>
        ))}
      </Carousel>
    </section>
  )
})
