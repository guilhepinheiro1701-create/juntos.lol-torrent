/**
 * O app acompanha o servidor de onde veio: percebe quando ele cai e volta (o
 * Umbrel dorme), e quando passa a entregar uma versao nova.
 *
 * Nao ha numero de versao para perguntar. O arquivo de entrada tem o conteudo
 * no nome (index-BOp8RbTb.js), e a pagina sai do servidor com `no-store`:
 * pedir a pagina de novo e ver se ela ainda aponta para o mesmo arquivo diz
 * tudo, sem GitHub e sem nada alem do proprio servidor.
 */

export const POLL_MS = 60_000
export const RETRY_MS = 5_000
export const IDLE_MS = 60_000
const TIMEOUT_MS = 8_000
const RELOADED_KEY = 'juntos.reloadedFor'

/** O arquivo de entrada que a pagina carrega; vazio se nao for um build. */
export function entryOf(html: string): string {
  return /<script\b[^>]*\bsrc="([^"]*\/assets\/[^"]+\.js)"/i.exec(html)?.[1] ?? ''
}

export interface ServerWatchOptions {
  /** A pagina deste app no servidor: "/" ou "/tv/". */
  page: string
  /** Falso enquanto recarregar interromperia alguem (filme, busca, janela). */
  canReload: () => boolean
  onOnline: (online: boolean) => void
  /** Trocados so nos testes. */
  current?: string
  reload?: () => void
}

/** Devolve a funcao que para de acompanhar. */
export function watchServer({
  page, canReload, onOnline,
  current = entryOf(document.head.innerHTML + document.body.innerHTML),
  reload = () => location.reload(),
}: ServerWatchOptions): () => void {
  let stopped = false
  let timer = 0
  let checking = false
  let failures = 0
  let pending = ''
  let lastInput = Date.now()

  const onInput = () => { lastInput = Date.now() }

  const schedule = (ms: number) => {
    window.clearTimeout(timer)
    if (!stopped) timer = window.setTimeout(() => { void check() }, ms)
  }

  const applyUpdate = () => {
    if (!pending || Date.now() - lastInput < IDLE_MS || !canReload()) return
    // Uma vez por versao: se a pagina recarregada ainda vier com a antiga,
    // insistir seria recarregar para sempre. Sem onde anotar, nao recarrega.
    try {
      if (sessionStorage.getItem(RELOADED_KEY) === pending) return
      sessionStorage.setItem(RELOADED_KEY, pending)
    } catch {
      return
    }
    reload()
  }

  const check = async () => {
    if (stopped || checking) return
    checking = true
    const abort = new AbortController()
    const timeout = window.setTimeout(() => abort.abort(), TIMEOUT_MS)
    try {
      const response = await fetch(page, { cache: 'no-store', signal: abort.signal })
      if (!response.ok) throw new Error(`status ${response.status}`)
      const entry = entryOf(await response.text())
      if (stopped) return
      if (failures >= 2) onOnline(true)
      failures = 0
      pending = current && entry && entry !== current ? entry : ''
      applyUpdate()
    } catch {
      if (stopped) return
      // Uma falha sozinha e so a rede piscando.
      failures += 1
      if (failures === 2) onOnline(false)
    } finally {
      window.clearTimeout(timeout)
      checking = false
      schedule(failures > 0 ? RETRY_MS : POLL_MS)
    }
  }

  // De volta a tela, ou a rede voltou: confere ja, sem esperar a vez.
  const now = () => { if (document.visibilityState === 'visible') schedule(0) }

  const inputs = ['keydown', 'pointerdown', 'pointermove', 'touchstart', 'wheel'] as const
  for (const name of inputs) window.addEventListener(name, onInput, { passive: true, capture: true })
  document.addEventListener('visibilitychange', now)
  window.addEventListener('online', now)
  schedule(POLL_MS)

  return () => {
    stopped = true
    window.clearTimeout(timer)
    for (const name of inputs) window.removeEventListener(name, onInput, { capture: true })
    document.removeEventListener('visibilitychange', now)
    window.removeEventListener('online', now)
  }
}
