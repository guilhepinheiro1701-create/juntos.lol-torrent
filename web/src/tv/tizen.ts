/** O que a pagina pede a TV Samsung (Tizen): teclas do controle e sair do app. */
interface TizenWindow {
  tizen?: {
    tvinputdevice?: { registerKey: (key: string) => void }
    application?: { getCurrentApplication: () => { exit: () => void } }
  }
}

/** Sem isso o controle Samsung nao manda as teclas de midia para a pagina. */
export function registerRemoteKeys() {
  const tizen = (window as unknown as TizenWindow).tizen
  for (const key of ['MediaPlayPause', 'MediaPlay', 'MediaPause', 'MediaStop', 'MediaRewind', 'MediaFastForward']) {
    try { tizen?.tvinputdevice?.registerKey(key) } catch {}
  }
}

export function exitApp() {
  const tizen = (window as unknown as TizenWindow).tizen
  try { tizen?.application?.getCurrentApplication().exit(); return } catch {}
  history.back()
}
