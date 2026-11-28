import { Bookmark } from 'lucide-react'
import { PosterCard, type TitleOpen } from '../catalog/PosterCard'
import { listEntryToMeta, useMyList } from '../myList'

type Translate = (key: string) => string

/** A "Minha lista" na aba Recentes: tudo o que foi marcado, em grade. */
export function MyListGrid({ onOpen, t }: { onOpen: (open: TitleOpen) => void; t: Translate }) {
  const list = useMyList()
  return (
    <section className="recent-page mylist-page" aria-label={t('list.row')}>
      <h2>{t('list.row')}</h2>
      {list.length === 0 ? (
        <div className="recent-empty">
          <Bookmark size={26} aria-hidden="true" />
          <strong>{t('list.emptyTitle')}</strong>
          <p>{t('list.emptyHint')}</p>
        </div>
      ) : (
        <div className="search-grid">
          {list.map((entry) => (
            <PosterCard key={`${entry.type}:${entry.id}`} meta={listEntryToMeta(entry)} onOpen={onOpen} />
          ))}
        </div>
      )}
    </section>
  )
}
