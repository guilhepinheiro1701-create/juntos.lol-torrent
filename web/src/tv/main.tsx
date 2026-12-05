import './polyfills'
import { createRoot } from 'react-dom/client'
import './tv.css'
import { TvRoot } from './Root'
import { applyEffects, readTvSettings } from './settings'
import { watchSlowness } from './fx'
import { startTelemetry } from './telemetry'
import { catalogViaServer } from '../catalog/tmdb'

// As listas do catalogo vem do servidor de casa, que guarda uma copia.
catalogViaServer()
applyEffects(readTvSettings().effects)
watchSlowness()
startTelemetry()

// Erros que escapem nao podem deixar a TV numa tela preta muda: mostra o
// motivo e como voltar.
window.addEventListener('error', (event) => console.error('tv error', event.message))

createRoot(document.getElementById('tv-root')!).render(<TvRoot />)
