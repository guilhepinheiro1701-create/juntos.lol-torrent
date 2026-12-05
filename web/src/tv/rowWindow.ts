import { useCallback, useSyncExternalStore } from 'react'
import { useFxTier } from './fx'

/**
 * No legado, so as fileiras perto da que esta em foco ficam com as imagens
 * montadas (a da tela, duas acima e duas abaixo), como fazem os apps de TV
 * nos aparelhos fracos: as outras soltam as capas e a memoria de video.
 */
const ROW_WINDOW = 2
let focusedOrder = 0
const orderListeners = new Set<() => void>()
export function setFocusedRow(order: number): void {
  if (order === focusedOrder) return
  focusedOrder = order
  orderListeners.forEach((listener) => listener())
}
function subscribeOrder(listener: () => void) {
  orderListeners.add(listener)
  return () => { orderListeners.delete(listener) }
}
export function useNearFocus(order: number | undefined): boolean {
  const windowed = useFxTier() === 'legacy' && order !== undefined
  const read = useCallback(() => !windowed || Math.abs((order ?? 0) - focusedOrder) <= ROW_WINDOW, [windowed, order])
  return useSyncExternalStore(subscribeOrder, read, read)
}
