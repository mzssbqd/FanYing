import { useData } from './data/request.ts'
import { siteName } from './data/brand.ts'
import { accents, cloud, styles } from './data/prefs.ts'
import { useContext, useEffect, useState, useLayoutEffect, useRef } from 'react'
import { createRoot } from 'react-dom/client'
import {
  CalendarDays,
  Clapperboard,
  Compass,
  History,
  Library,
  Search,
  Settings2,
  HardDriveDownload,
  Menu,
  X,
  ScanLine,
  Play,
  ChevronRight,
  MonitorPlay,
  CircleUserRound,
} from 'lucide-react'
import { getPrefs, usePrefs, useToast } from './data/store.ts'
import { initNavigation, transition, restore, switchSettingsTab } from './data/navigation.ts'
import { Home } from './ui/home.tsx'
import { SearchMode, SearchSwitch, useCompactSearch } from './ui/search.tsx'
import { Pages } from './ui/pages.tsx'
import { ProfileLink } from './ui/personal.tsx'
import './style.css'
import './ui/browse.css'
import './ui/collection.css'
import { startOffline } from './data/offline.ts'

const nav = [
  ['home', '发现', Compass],
  ['calendar', '时间表', CalendarDays],
  ['shelf', '我的番单', Library],
] as const
const utilities = [
  ['open', '打开视频', MonitorPlay],
  ['history', '观看历史', History],
  ['downloads', '离线缓存', HardDriveDownload],
  ['settings', '设置', Settings2],
] as const
const start = () => location.hash.slice(2) || 'home'
function Brand() {
  return (
    <a className="wordmark" aria-label={siteName + ' 首页'} href="#/home">
      <img src="/symbol.svg" width="43" height="40" alt="" />
      <span>{siteName}</span>
    </a>
  )
}
function Navigation({ page, term, ai }: { page: string; term: string; ai: boolean }) {
  const mode = useContext(SearchMode)
  const [menu, show] = useState(false)
  const compact = useCompactSearch()
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => {
    const keys = (e: KeyboardEvent) => {
      if (e.key === 'Escape') show(false)
      if (
        ((e.key === '/' && !e.metaKey && !e.ctrlKey) ||
          ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k')) &&
        !document.querySelector('dialog[open]') &&
        !(e.target instanceof HTMLElement && e.target.closest('input,textarea,select,[contenteditable]'))
      ) {
        e.preventDefault()
        const field = document.querySelector<HTMLInputElement>('#query')
        if (field) {
          field.focus()
          field.select()
        } else location.hash = '#/search'
      }
    }
    window.addEventListener('keydown', keys)
    return () => {
      window.removeEventListener('keydown', keys)
    }
  }, [])
  const active = (n: string) => (page === n ? 'page' : undefined)
  const center = cloud && (
    <a aria-current={active('my')} href="#/my" aria-label="个人中心">
      <CircleUserRound size={21} aria-hidden />
      个人中心
    </a>
  )
  return (
    <>
      <header className={cloud ? 'top server-nav' : 'top'}>
        <div className="wrap top-line">
          <Brand />
          <nav className="desktop-nav" aria-label="主导航">
            {nav.map(([n, t, Icon]) => (
              <a key={n} aria-current={active(n)} href={'#/' + n}>
                <Icon size={21} aria-hidden />
                {t}
              </a>
            ))}
          </nav>
          <div className="tools">
            {compact ? (
              <a className="quick-search" aria-label="搜索" href="#/search"
                onClick={(e) => {
                  const field = document.querySelector<HTMLInputElement>('#query')
                  if (field) {
                    e.preventDefault()
                    field.focus()
                    field.select()
                  }
                }}>
                <Search size={19} />
              </a>
            ) : (
              <form className="quick-search" role="search"
                onClick={() => input.current?.focus()}
                onSubmit={(e) => {
                  e.preventDefault()
                  const q = input.current!.value.trim()
                  if (!q && page !== 'search') return input.current!.focus()
                  if (q && mode?.active) return mode.launch(q)
                  location.hash = '#/search' + (q ? '?q=' + encodeURIComponent(q) : '')
                }}>
                <button aria-label="搜索"><Search size={19} /></button>
                <input ref={input} id="query" type="search" enterKeyHint="search" autoComplete="off"
                  aria-label="搜索番剧" placeholder="搜索番剧、别名…" defaultValue={term} />
                {ai ? <SearchSwitch /> : <kbd>/</kbd>}
              </form>
            )}
            {utilities.map(([n, t, Icon]) => (
              <a
                key={n}
                title={t}
                className={'icon tool-' + n}
                aria-label={t}
                aria-current={active(n)}
                href={'#/' + n}
              >
                <Icon />
              </a>
            ))}
            <button
              aria-expanded={menu}
              aria-label="更多菜单"
              className="icon mobile-menu"
              onClick={() => show(!menu)}
            >
              {menu ? <X /> : <Menu />}
            </button>
            {cloud && <ProfileLink active={page === 'my'} />}
          </div>
        </div>
      </header>
      {menu && (
        <div className="mobile-more" onClick={() => show(false)}>
          <nav>
            {[
              ...utilities,
              ['search?trace=1', '以图搜番', ScanLine],
            ].map(([n, t, Icon]) => (
              <a key={String(n)} href={'#/' + n}>
                <Icon />
                {String(t)}
                <ChevronRight size={17} />
              </a>
            ))}
          </nav>
        </div>
      )}
      <nav aria-label="移动端导航" className="bottom-nav">
        {[...nav, ['history', '历史', History] as const].map(([n, t, Icon]) => (
          <a key={n} aria-current={active(n)} href={'#/' + n}>
            <Icon />
            {t}
          </a>
        ))}
        {center}
      </nav>
    </>
  )
}
function App() {
  const capabilities = useData<{ ai?: boolean }>('capabilities', {}, import.meta.env.MODE !== 'sites', 5000)
  const ai = capabilities.loading ? undefined : !!capabilities.data?.ai
  const [path, set] = useState(start)
  const [page, raw = ''] = path.split('?')
  const [name, id] = page.split('/')
  const prefs = usePrefs(),
    toast = useToast()
  useLayoutEffect(restore, [path])
  useEffect(() => {
    if (name !== 'settings' && name !== 'rules') return
    document.addEventListener('click', switchSettingsTab)
    return () => document.removeEventListener('click', switchSettingsTab)
  }, [name])
  useEffect(() => {
    const change = () => {
      transition()
      set(start())
    }
    window.addEventListener('hashchange', change)
    return () => window.removeEventListener('hashchange', change)
  }, [])
  useLayoutEffect(() => {
    const root = document.documentElement
    const scheme = matchMedia('(prefers-color-scheme: light)')
    const sync = () => {
      const light = prefs.theme === 'light' || (prefs.theme === 'system' && scheme.matches)
      root.dataset.theme = light ? 'light' : 'dark'
      document
        .querySelector('meta[name="theme-color"]')
        ?.setAttribute('content', light ? '#fcfbf7' : prefs.oled ? '#000000' : '#18181b')
    }
    sync()
    scheme.addEventListener('change', sync)
    root.classList.toggle('black', prefs.oled)
    root.classList.toggle('dense', prefs.dense)
    root.classList.toggle('reduce', prefs.avoidMotion)
    const [color, , foreground] = accents.find(([value]) => value === prefs.accent) ?? accents[0]
    root.dataset.appearance = styles.find(([id]) => id === prefs.appearance)?.[0] ?? styles[0][0]
    root.style.setProperty('--accent', color)
    root.style.setProperty('--primary-text', foreground)
    root.classList.toggle('pale-accent', foreground !== 'white')
    return () => scheme.removeEventListener('change', sync)
  }, [prefs])
  const [active, switchMode] = useState(false)
  const [pending, queue] = useState('')
  const term = name === 'search' ? new URLSearchParams(raw).get('q') || '' : ''
  const mode = ai ? {
    active, pending,
    toggle() {
      switchMode(!active)
      const input = document.querySelector<HTMLInputElement>('#query')
      queue(!active && input?.value.trim() === term ? term : '')
      if (!active && (!term || input?.value.trim() !== term)) input?.focus()
    },
    launch(query: string) {
      queue(query)
      location.hash = '#/search?q=' + encodeURIComponent(query)
    },
    consume() { queue('') },
  } : null
  const player = name === 'play' || name === 'open'
  return (
    <SearchMode.Provider value={mode}>
      {!player && <Navigation ai={!!ai} page={name} term={term} key={path} />}
      <main className={player ? 'player-page' : name === 'home' ? 'home' : 'page'}>
        {name === 'home' ? (
          <Home ai={ai} />
        ) : (
          <Pages
            key={player || name === 'shelf' || name === 'search' ? path : page}
            ai={ai}
            page={name}
            id={Number(id)}
            params={new URLSearchParams(raw)}
          />
        )}
      </main>
      {!player && (
        <footer className="wrap footer">
          <a href="#/open">
            <Play size={16} />
            打开视频
          </a>
          <a href="#/settings?tab=about">
            <Clapperboard size={16} />
            关于 {siteName}
          </a>
        </footer>
      )}
      {toast && (
        <div role="status" className="toast">
          {toast}
        </div>
      )}
    </SearchMode.Provider>
  )
}
initNavigation(getPrefs().startup)
startOffline()
createRoot(document.getElementById('root')!).render(<App />)
