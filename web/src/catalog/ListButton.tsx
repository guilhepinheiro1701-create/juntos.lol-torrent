import { Check, Plus } from 'lucide-react'
import { toggleList, useInList } from '../myList'
import { useT } from '../i18n/useT'
import type { CatalogMeta } from './tmdb'

interface ListButtonProps {
  meta: Pick<CatalogMeta, 'type' | 'id' | 'name' | 'poster' | 'background' | 'releaseInfo'>
  /** `pill` com texto (destaque, detalhes); `icon` so o circulo. */
  variant?: 'pill' | 'icon'
  className?: string
}

/** "+ Minha lista" / "✓ Na lista": marca para ver depois. */
export function ListButton({ meta, variant = 'pill', className = '' }: ListButtonProps) {
  const t = useT()
  const saved = useInList(meta.type, meta.id)
  const label = saved ? t('list.remove') : t('list.add')
  return (
    <button
      type="button"
      className={`list-button list-button--${variant} ${saved ? 'is-saved' : ''} ${className}`}
      aria-pressed={saved}
      aria-label={label}
      title={label}
      onClick={(event) => { event.stopPropagation(); toggleList(meta) }}
    >
      {saved ? <Check size={18} aria-hidden="true" /> : <Plus size={18} aria-hidden="true" />}
      {variant === 'pill' ? <span>{saved ? t('list.saved') : t('list.short')}</span> : null}
    </button>
  )
}
