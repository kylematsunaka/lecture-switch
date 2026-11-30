import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import type { Api } from './api'
import { Message } from './controls'
import { formatCount } from './format'
import { Icon, type IconName } from './Icon'
import { AddTab } from './screens/AddTab'
import { CardsTab } from './screens/CardsTab'
import { SettingsView } from './screens/SettingsView'
import { DecksTab } from './screens/DecksTab'
import {
  loadPrefs,
  rememberDeck,
  rememberTag,
  savePrefs,
  TABS,
  withFolderChoice,
  type Prefs,
  type PrefsStore,
  type Tab,
} from './storage'

type View = Tab | 'settings'

const TAB_LABELS: Record<Tab, { label: string; icon: IconName }> = {
  decks: { label: 'Decks', icon: 'folder' },
  cards: { label: 'Cards', icon: 'search' },
  add: { label: 'Add', icon: 'add' },
}

export function App({ api, store }: { api: Api; store: PrefsStore | null }) {
  const [prefs, setPrefs] = useState<Prefs>(() => loadPrefs(store))
  const [view, setView] = useState<View>(prefs.tab)
  // Cards the automatic clean-up turned off on this visit, until dismissed.
  const [cleaned, setCleaned] = useState(0)
  const tabRefs = useRef<Partial<Record<Tab, HTMLButtonElement | null>>>({})

  useEffect(() => savePrefs(store, prefs), [store, prefs])

  // The page background is the body's, outside this component's own element.
  const background = prefs.background
  useEffect(() => {
    document.documentElement.dataset.lsBackground = background
  }, [background])

  const autoClean = prefs.autoClean
  useEffect(() => {
    if (!autoClean) return
    api
      .checkUp()
      .then((found) => (found.on > 0 ? api.cleanUp() : null))
      .then((result) => {
        // No "still mounted" guard: if this effect runs twice, the second run
        // finds nothing left to turn off, and the first run's count is the one to show.
        if (result !== null && result.suspended > 0) setCleaned(result.suspended)
      })
      // Nothing is lost if this fails: the Cards tab shows the same clean-up as a button.
      .catch(() => undefined)
  }, [api, autoClean])

  const updatePrefs = (change: Partial<Prefs>) =>
    setPrefs((previous) => ({ ...previous, ...change }))

  const chooseFolders = (deckId: number, grouping: string | null) =>
    setPrefs((previous) => ({
      ...previous,
      folderBy: withFolderChoice(previous.folderBy, deckId, grouping),
    }))

  const openTab = (tab: Tab) => {
    setView(tab)
    updatePrefs({ tab })
  }

  const seeCards = (deckId: number | null) => {
    updatePrefs({
      tab: 'cards',
      search: { text: '', state: 'all', kind: 'all' },
      place: { by: 'deck', deckId },
    })
    setView('cards')
  }

  const seeCleanedUp = () => {
    updatePrefs({
      tab: 'cards',
      search: { text: '', state: 'all', kind: 'all' },
      place: { by: 'cleanup', reason: null },
    })
    setView('cards')
    setCleaned(0)
  }

  // Arrow keys move between tabs, as in any tab bar (WAI-ARIA tabs pattern).
  const onTabKey = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return
    const current = view === 'settings' ? -1 : TABS.indexOf(view)
    const step = event.key === 'ArrowRight' ? 1 : -1
    const next = TABS[(current + step + TABS.length) % TABS.length] ?? 'decks'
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
              tabIndex={view === tab || (view === 'settings' && tab === 'decks') ? 0 : -1}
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
          <span className="ls-settings-label">Settings</span>
        </button>
      </header>
      <main
        id="ls-panel"
        className="ls-panel"
        {...(view === 'settings'
          ? { 'aria-label': 'Settings' }
          : { role: 'tabpanel', 'aria-labelledby': `ls-tab-${view}` })}
      >
        {cleaned > 0 && (
          <Message tone="success">
            <p>
              Turned off <span className="ls-num">{formatCount(cleaned)}</span> broken{' '}
              {cleaned === 1 ? 'card or extra copy' : 'cards and extra copies'}.
            </p>
            <div className="ls-actions">
              <button
                type="button"
                className="ls-btn ls-btn-ghost ls-btn-small"
                onClick={seeCleanedUp}
              >
                See them
              </button>
              <button
                type="button"
                className="ls-btn ls-btn-ghost ls-btn-small"
                onClick={() => setCleaned(0)}
              >
                Dismiss
              </button>
            </div>
          </Message>
        )}
        {view === 'decks' && (
          <DecksTab
            api={api}
            view={prefs.deckView}
            onViewChange={(deckView) => updatePrefs({ deckView })}
            folderId={prefs.folderId}
            onFolderChange={(folderId) => updatePrefs({ folderId })}
            onSeeCards={seeCards}
            onAddCard={() => openTab('add')}
          />
        )}
        {view === 'cards' && (
          <CardsTab
            // A clean-up that just ran changed what's on, so the tab reads its counts again.
            key={cleaned > 0 ? 'cleaned' : 'cards'}
            api={api}
            query={prefs.search}
            place={prefs.place}
            usu={prefs.usu}
            folderBy={prefs.folderBy}
            folderOpen={prefs.folderOpen}
            recentTags={prefs.recentTags}
            cardMenu={prefs.cardMenu}
            seenTips={prefs.seenTips}
            onTipSeen={(tip) =>
              setPrefs((previous) => ({
                ...previous,
                seenTips: [...new Set([...previous.seenTips, tip])],
              }))
            }
            onTagUsed={(tag) =>
              setPrefs((previous) => ({
                ...previous,
                recentTags: rememberTag(previous.recentTags, tag),
              }))
            }
            onFolderOpenChange={(folderOpen) => updatePrefs({ folderOpen })}
            onQueryChange={(search) => updatePrefs({ search })}
            onPlaceChange={(place) => updatePrefs({ place })}
            onFolderByChange={chooseFolders}
          />
        )}
        {view === 'add' && (
          <AddTab
            api={api}
            kind={prefs.addKind}
            deckId={prefs.addDeckId}
            recentDecks={prefs.recentDecks}
            pictureSide={prefs.pictureSide}
            onKindChange={(addKind) => updatePrefs({ addKind })}
            onDeckChange={(addDeckId) => updatePrefs({ addDeckId })}
            onPictureSideChange={(pictureSide) => updatePrefs({ pictureSide })}
            onAdded={(deckId) =>
              setPrefs((previous) => ({
                ...previous,
                recentDecks: rememberDeck(previous.recentDecks, deckId),
              }))
            }
          />
        )}
        {view === 'settings' && (
          <SettingsView
            api={api}
            preferredDeckId={prefs.addDeckId}
            usu={prefs.usu}
            autoClean={prefs.autoClean}
            folderBy={prefs.folderBy}
            background={prefs.background}
            onBackgroundChange={(next) => updatePrefs({ background: next })}
            cardMenu={prefs.cardMenu}
            onCardMenuChange={(cardMenu) => updatePrefs({ cardMenu })}
            onFolderByChange={chooseFolders}
            onUsuChange={(usu) => updatePrefs({ usu })}
            onAutoCleanChange={(next) => updatePrefs({ autoClean: next })}
          />
        )}
      </main>
    </div>
  )
}
