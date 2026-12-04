import './polyfills'
import { createRoot } from 'react-dom/client'
import './tv.css'
import { TvApp } from './TvApp'
import { applyEffects, readTvSettings } from './settings'
import { watchSlowness } from './fx'

applyEffects(readTvSettings().effects)
watchSlowness()

// Erros que escapem nao podem deixar a TV numa tela preta muda: mostra o
// motivo e como voltar.
window.addEventListener('error', (event) => console.error('tv error', event.message))

createRoot(document.getElementById('tv-root')!).render(<TvApp />)
