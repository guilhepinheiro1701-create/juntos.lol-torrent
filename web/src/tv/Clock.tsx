import { useEffect, useState } from 'react'

const now = () => new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })

/** As horas, no canto: da para decidir se um filme ainda cabe na noite. */
export function Clock({ className }: { className: string }) {
  const [time, setTime] = useState(now)
  useEffect(() => {
    const timer = window.setInterval(() => setTime(now()), 10_000)
    return () => window.clearInterval(timer)
  }, [])
  return <time className={className}>{time}</time>
}
