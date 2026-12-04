/**
 * Avatares prontos: ilustracoes do Open Peeps (Pablo Stanley, licenca CC0),
 * geradas uma vez com a DiceBear e guardadas como SVG (avatar-art/LICENCA.md).
 */
const files = import.meta.glob<string>('./avatar-art/p*.svg', { eager: true, query: '?url', import: 'default' })

export interface Avatar { id: string; src: string }

export const AVATARS: Avatar[] = Object.entries(files)
  .map(([path, src]) => ({ id: /\/(p\d+)\.svg$/.exec(path)![1], src }))
  .sort((a, b) => Number(a.id.slice(1)) - Number(b.id.slice(1)))

/** Perfis de antes (ou um avatar que saiu) ficam com o primeiro. */
export function avatarById(id: string): Avatar {
  // Os primeiros perfis usavam a1..a12.
  const wanted = /^a\d+$/.test(id) ? `p${id.slice(1)}` : id
  return AVATARS.find((a) => a.id === wanted) ?? AVATARS[0]
}
