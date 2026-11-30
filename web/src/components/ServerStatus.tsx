import { useEffect, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { useT } from '../i18n/useT'
import { watchServer } from '../serverWatch'

/** Onde recarregar nao perde nada: fora da sala, do titulo e do "Abrir". */
const QUIET_PATHS = ['/', '/recent', '/status', '/downloads']

function canReload(): boolean {
  if (!QUIET_PATHS.includes(location.pathname)) return false
  if (document.querySelector('[role="dialog"]')) return false
  return !document.activeElement?.matches('input, textarea, select, [contenteditable="true"]')
}

/** Avisa quando o servidor some e atualiza o site quando ele tem versao nova. */
export function ServerStatus() {
  const t = useT()
  const [online, setOnline] = useState(true)
  const inRoom = useLocation().pathname.startsWith('/room/')

  useEffect(() => watchServer({ page: '/', canReload, onOnline: setOnline }), [])

  // Na sala quem fala de conexao e o player, que ainda tem video guardado.
  if (online || inRoom) return null
  return <div className="server-offline" role="status">{t('server.offline')}</div>
}
