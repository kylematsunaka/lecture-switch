import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import type { Api } from './api'
import { Icon, type IconName } from './Icon'
import { AddTab } from './screens/AddTab'
import { CardsTab } from './screens/CardsTab'
import { SettingsView } from './screens/SettingsView'
import { StudyTab } from './screens/StudyTab'
import { loadPrefs, savePrefs, TABS, type Prefs, type PrefsStore, type Tab } from './storage'

type View = Tab | 'settings'

const TAB_LABELS: Record<Tab, { label: string; icon: IconName }> = {
  study: { label: 'Study', icon: 'play' },
  cards: { label: 'Cards', icon: 'search' },
  add: { label: 'Add', icon: 'add' },
}

export function App({ api, store }: { api: Api; store: PrefsStore | null }) {
  const [prefs, setPrefs] = useState<Prefs>(() => loadPrefs(store))
  const [view, setView] = useState<View>(prefs.tab)
  const tabRefs = useRef<Partial<Record<Tab, HTMLButtonElement | null>>>({})

  useEffect(() => savePrefs(store, prefs), [store, prefs])

  const updatePrefs = (change: Partial<Prefs>) =>
    setPrefs((previous) => ({ ...previous, ...change }))

  const openTab = (tab: Tab) => {
    setView(tab)
    updatePrefs({ tab })
  }

  const seeCards = (deckId: number | null) => {
    updatePrefs({ tab: 'cards', search: { text: '', state: 'all', deckId } })
    setView('cards')
  }

  // Arrow keys move between tabs, as in any tab bar (WAI-ARIA tabs pattern).
  const onTabKey = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return
    const current = view === 'settings' ? -1 : TABS.indexOf(view)
    const step = event.key === 'ArrowRight' ? 1 : -1
    const next = TABS[(current + step + TABS.length) % TABS.length] ?? 'study'
    event.preventDefault()
    openTab(next)
    tabRefs.current[next]?.focus()
  }

  return (
    <div className="ls-app">
      <header className="ls-header">
        <div className="ls-tabs" role="tablist" aria-label="Lecture Switch" onKeyDown={onTabKey}>
          {TABS.map((tab) => (
            <button
              key={tab}
              ref={(node) => {
                tabRefs.current[tab] = node
              }}
              type="button"
              role="tab"
              id={`ls-tab-${tab}`}
              aria-selected={view === tab}
              aria-controls="ls-panel"
              tabIndex={view === tab || (view === 'settings' && tab === 'study') ? 0 : -1}
              className="ls-tab"
              onClick={() => openTab(tab)}
            >
              <Icon name={TAB_LABELS[tab].icon} />
              {TAB_LABELS[tab].label}
            </button>
          ))}
        </div>
        <button
          type="button"
          className="ls-btn ls-btn-ghost ls-settings-button"
          aria-pressed={view === 'settings'}
          onClick={() => setView(view === 'settings' ? prefs.tab : 'settings')}
        >
          <Icon name="settings" />
          Settings
        </button>
      </header>
      <main
        id="ls-panel"
        className="ls-panel"
        {...(view === 'settings'
          ? { 'aria-label': 'Settings' }
          : { role: 'tabpanel', 'aria-labelledby': `ls-tab-${view}` })}
      >
        {view === 'study' && (
          <StudyTab api={api} onAddCard={() => openTab('add')} onSeeCards={seeCards} />
        )}
        {view === 'cards' && (
          <CardsTab
            api={api}
            query={prefs.search}
            onQueryChange={(search) => updatePrefs({ search })}
          />
        )}
        {view === 'add' && (
          <AddTab
            api={api}
            kind={prefs.addKind}
            deckId={prefs.addDeckId}
            onKindChange={(addKind) => updatePrefs({ addKind })}
            onDeckChange={(addDeckId) => updatePrefs({ addDeckId })}
          />
        )}
        {view === 'settings' && <SettingsView api={api} preferredDeckId={prefs.addDeckId} />}
      </main>
    </div>
  )
}
