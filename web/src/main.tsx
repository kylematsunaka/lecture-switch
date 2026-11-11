import '@fontsource/ibm-plex-sans/latin-400.css'
import '@fontsource/ibm-plex-sans/latin-500.css'
import '@fontsource/ibm-plex-sans/latin-600.css'
import '@fontsource/ibm-plex-mono/latin-500.css'
import './styles/tokens.css'
import './styles/app.css'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { createApi, type Api } from './api'
import { App } from './App'
import { ankiTransport, createBridge, type Bridge } from './bridge'
import { browserStore } from './storage'

export const ROOT_ID = 'lecture-switch-root'

/** Render the app into the page's root element. */
export function mount(api: Api): void {
  const container = document.getElementById(ROOT_ID)
  if (container === null) {
    throw new Error(`Lecture Switch: no #${ROOT_ID} element on this page`)
  }
  document.body.classList.add('ls-page')
  createRoot(container).render(
    <StrictMode>
      <App api={api} store={browserStore()} />
    </StrictMode>,
  )
}

function startInAnki(): void {
  const bridge = createBridge(ankiTransport())
  // Python answers background operations by calling this (anki_entry.reply).
  ;(window as unknown as { lectureSwitch: { reply: Bridge['reply'] } }).lectureSwitch = {
    reply: (id, answer) => bridge.reply(id, answer),
  }
  mount(createApi(bridge))
}

// Anki puts scripts before the page body, so wait for the root element.
// The development preview (dev.tsx) mounts with sample data instead.
if (!import.meta.env.DEV) {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', startInAnki, { once: true })
  } else {
    startInAnki()
  }
}
