import { useEffect, useRef, useState } from 'react'
import { isFinished, readRecents, subscribeRecents, type RecentEntry } from '../recents'

/** Menos que isto e so ter aberto o titulo: nao ha de onde continuar. */
const STARTED_MS = 30_000

/** Os recentes - atualizados so com a tela visivel (o player grava a cada 5s). */
export function useRecents(active: boolean): RecentEntry[] {
  const [entries, setEntries] = useState(readRecents)
  const stale = useRef(false)
  const activeRef = useRef(active)
  activeRef.current = active
  useEffect(() => subscribeRecents(() => {
    if (activeRef.current) setEntries(readRecents())
    else stale.current = true
  }), [])
  useEffect(() => {
    if (active && stale.current) { stale.current = false; setEntries(readRecents()) }
  }, [active])
  return entries
}

/** Separa o que ficou no meio do que ja foi visto ate o fim, cada um do mais recente ao mais antigo. */
export function splitRecents(entries: RecentEntry[]): { watching: RecentEntry[]; finished: RecentEntry[] } {
  const started = entries.filter((entry) => entry.positionMs > STARTED_MS)
  return {
    watching: started.filter((entry) => !isFinished(entry)),
    finished: started.filter(isFinished),
  }
}
