import { createRoot } from 'react-dom/client'
import { type ReactNode, useEffect, useRef, useState } from 'react'
import {
  Bookmark,
  CalendarDays,
  Clapperboard,
  Flame,
  Library,
  Star,
  Check,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  Heart,
  ListPlus,
  LoaderCircle,
  Play,
  X,
} from 'lucide-react'
import {
  type Show,
  type Status,
  type Watch,
  statuses,
  prettyTime,
  bundledCover,
  type RecordItem,
} from '../data/model.ts'
import { mark, useLibrary, usePrefs, useToast } from '../data/store.ts'

export const href = (s: Show) => '#/show/' + s.id
export const resumeLink = (w: Watch) => '#/play/' + w.show.id + '?resume=' + w.at
export const go = (path: string) => {
  location.hash = path
}
export function Back({ fallback = '#/home' }: { fallback?: string }) {
  const fromPlayer = ['play', 'open'].includes(history.state?.previousPage)
  return (
    <button
      className="icon back"
      aria-label={fromPlayer ? '返回播放页' : '返回'}
      onClick={() => (history.state?.fromSite ? history.back() : go(fallback))}
    >
      <ChevronLeft aria-hidden />
    </button>
  )
}
export function PageHeading({ children }: { children: ReactNode }) {
  return (
    <div className="page-heading">
      <Back />
      <h1>{children}</h1>
    </div>
  )
}
export function Load({
  error,
  loading,
  retry,
  children,
}: {
  error?: string
  loading?: boolean
  retry?: () => void
  children?: ReactNode
}) {
  return error ? (
    <div className="notice" role="alert">
      <CircleAlert size={18} />
      {error}
      {retry && (
        <button className="link" onClick={retry}>
          重试
        </button>
      )}
    </div>
  ) : loading ? (
    <div className="notice" role="status">
      <LoaderCircle className="spin" size={19} />
      加载中…
    </div>
  ) : (
    children
  )
}
export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="empty">
      <h3>{title}</h3>
      {children}
    </div>
  )
}
export function Modal({
  title,
  close,
  children,
  large = false,
}: {
  title: string
  close: () => void
  children: ReactNode
  large?: boolean
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const toast = useToast()
  useEffect(() => {
    const el = dialog.current!
    el.showModal()
    return () => el.close()
  }, [])
  return (
    <dialog
      aria-label={title}
      className={large ? 'large' : ''}
      ref={dialog}
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) close()
      }}
    >
      <section>
        <header className="dialog-head">
          <h2>{title}</h2>
          <button aria-label="关闭" onClick={close} className="icon">
            <X />
          </button>
        </header>
        {children}
        {toast && (
          <div role="status" className="toast">
            {toast}
          </div>
        )}
      </section>
    </dialog>
  )
}
// A separate modal can sit above an existing editor without closing it on cancel.
export function confirmAction(message: string, action: string) {
  return new Promise<boolean>(resolve => {
    const host = document.createElement('div')
    document.body.append(host)
    const root = createRoot(host)
    const cancel = () => finish(false)
    function finish(accepted: boolean) {
      window.removeEventListener('hashchange', cancel)
      root.unmount()
      host.remove()
      resolve(accepted)
    }
    window.addEventListener('hashchange', cancel)
    root.render(
      <Modal title={action} close={cancel}>
        <p>{message}</p>
        <div className="row confirm-actions">
          <button className="btn secondary" onClick={cancel}>取消</button>
          <button className="btn primary" onClick={() => finish(true)}>{action}</button>
        </div>
      </Modal>,
    )
  })
}

export function favoriteText(yes?: boolean) {
  return yes ? '取消喜欢' : '喜欢'
}
export function Favorite({ show, bubble = false }: { show: Show; bubble?: boolean }) {
  const active = !!useLibrary().items[show.id]?.favorite
  return (
    <button
      className={'icon heart ' + (bubble ? 'bubble ' : '') + (active ? 'active' : '')}
      aria-label={show.title + ' · ' + favoriteText(active)}
      title={favoriteText(active)}
      aria-pressed={active}
      onClick={() => mark(show, { favorite: !active })}
    >
      {bubble && (
        <svg className="balloon" viewBox="0 0 42 42" aria-hidden>
          <path d="M20 3C10 3 3 9 3 19c0 7 3 11 8 14l-2 6 10-4c12 1 20-5 20-16S31 2 20 3Z" />
        </svg>
      )}
      <Heart fill={active ? 'currentColor' : 'none'} />
    </button>
  )
}
export function Collect({ show, icon = false }: { show: Show; icon?: boolean }) {
  const [open, setOpen] = useState(false)
  const item = useLibrary().items[show.id]
  const status = item?.status || '未收藏',
    active = status !== '未收藏'
  const choose = (value: Status) => {
    if (mark(show, { status: value, ...(value === '看过' ? { watched: true } : {}) })) setOpen(false)
  }
  return (
    <>
      <button
        className={icon ? 'hero-save' : 'btn secondary'}
        title={active ? status : '加入追番'}
        aria-label={active ? '追番状态 · ' + status : '加入追番'}
        onClick={() => setOpen(true)}
      >
        {active ? <Check /> : <ListPlus />}
        {!icon && (active ? status : '追番')}
      </button>
      {open && (
        <Modal title="追番状态" close={() => setOpen(false)}>
          <div className="row space">
            <b>{show.title}</b>
            <Favorite show={show} />
          </div>
          <div className="choices">
            {[...statuses.slice(1), statuses[0]].map((v) => (
              <button className={status === v ? 'selected' : ''} key={v} onClick={() => choose(v)}>
                {v === '未收藏' ? '取消追番' : v}
                {v === status && <Check size={17} />}
              </button>
            ))}
          </div>
        </Modal>
      )}
    </>
  )
}
export function Cover({ show, priority = false }: { show: Show; priority?: boolean }) {
  const { imageMirror, privateMode, cacheCovers } = usePrefs()
  const [failed, set] = useState(''),
    [noCors, fallback] = useState('')
  const poster = bundledCover(show.id)
  const [broken, setBroken] = useState('')
  const img = show.cover
  const mirrored = img ? 'https://wsrv.nl/?w=460&url=' + encodeURIComponent(img) : ''
  const url = poster && broken !== poster ? poster : imageMirror && failed !== mirrored ? mirrored : img
  if (!url || failed === url)
    return (
      <div className="no-cover">
        <img src="/symbol.svg" alt="" />
        {show.title}
      </div>
    )
  const cacheable =
    cacheCovers &&
    !privateMode &&
    url !== noCors &&
    (url === poster || /^https:\/\/(?:lain|cdn)\.bgm\.tv\//.test(url))
  return (
    <img
      alt=""
      decoding="async"
      loading={priority ? 'eager' : 'lazy'}
      key={cacheable ? 'cached' : 'plain'}
      crossOrigin={cacheable ? 'anonymous' : undefined}
      src={url}
      onError={() => (url === poster ? setBroken(url) : cacheable ? fallback(url) : set(url))}
    />
  )
}
export function PosterMarks({ item, score }: { item?: RecordItem; score?: number }) {
  const state = item?.status && item.status !== '未收藏' ? item.status : item?.watched ? '看过' : ''
  return (
    <>
      {state && (
        <span className="status-tag" data-state={state}>
          {state === '在看' ? (
            <Play size={12} fill="currentColor" />
          ) : state === '看过' ? (
            <Check size={14} />
          ) : state === '想看' ? (
            <Bookmark size={13} />
          ) : null}
          {state}
        </span>
      )}
      {!!score && (
        <span className="score" title="Bangumi 评分">
          <Star size={14} fill="currentColor" /> {score.toFixed(1)}
        </span>
      )}
    </>
  )
}

export function Chapter({ title, count }: { title: string; count?: number }) {
  const Icon =
    title === '继续观看'
      ? Play
      : title === '正在热播'
        ? Flame
        : title === '今日放送'
          ? CalendarDays
          : title === '关联作品'
            ? Clapperboard
            : Library
  return (
    <>
      <span className="chapter-icon" aria-hidden>
        <Icon size={16} fill={Icon === Play ? 'currentColor' : 'none'} />
      </span>
      {title}
      {count !== undefined && <small>{count} 部</small>}
    </>
  )
}

export function Poster({
  show,
  caption,
  priority = false,
  watch,
}: {
  show: Show
  caption?: string
  priority?: boolean
  watch?: Watch
}) {
  const { ratings } = usePrefs()
  const item = useLibrary().items[show.id]
  if (watch) {
    const percent = Math.min(100, (watch.seconds / watch.duration) * 100)
    return (
      <article className="poster resume-card">
        <a href={resumeLink(watch)}>
          <div className="resume-cover">
            <Cover show={show} />
          </div>
          <div className="resume-copy">
            <h3 title={show.title}>{show.title}</h3>
            <div className="poster-desc">
              {watch.entry.label} · {prettyTime(watch.seconds)}
              {watch.duration > 0 && ' / ' + prettyTime(watch.duration)}
            </div>
            {watch.duration > 0 && (
              <div className="progress-line">
                <i style={{ width: percent + '%' }} />
              </div>
            )}
            <b>
              <Play size={14} fill="currentColor" /> 继续播放
            </b>
          </div>
        </a>
      </article>
    )
  }
  return (
    <article className="poster">
      <a href={href(show)}>
        <div className="art">
          <Cover show={show} priority={priority} />
          <PosterMarks item={item} score={ratings ? show.score : undefined} />
        </div>
        <h3 title={show.title}>{show.title}</h3>
        <div className="poster-desc">
          {caption ||
            [show.date?.slice(0, 4), ...show.tags.slice(0, 2)].filter(Boolean).join(' · ') ||
            show.original}
        </div>
      </a>
      <Favorite show={show} bubble />
    </article>
  )
}
export function Rail({
  title,
  link,
  children,
  wide = false,
  count,
  extra,
}: {
  title: string
  link?: string
  children: ReactNode
  wide?: boolean
  count?: number
  extra?: ReactNode
}) {
  const scroll = useRef<HTMLDivElement>(null)
  const step = (n: number) => {
    const s = scroll.current!
    const gap = parseFloat(getComputedStyle(s).columnGap)
    const reduce =
      matchMedia('(prefers-reduced-motion: reduce)').matches ||
      document.documentElement.classList.contains('reduce')
    s.scrollBy({ left: n * (s.clientWidth + gap), behavior: reduce ? 'instant' : 'smooth' })
  }
  return (
    <section className="rail">
      <div className="heading">
        <h2>
          {link ? (
            <a href={link}>
              <Chapter title={title} count={count} />
            </a>
          ) : (
            <Chapter title={title} count={count} />
          )}
        </h2>
        {extra}
        <div className="rail-nav">
          <button aria-label={title + ' · 上一页'} className="icon" onClick={() => step(-1)}>
            <ChevronLeft />
          </button>
          <button aria-label={title + ' · 下一页'} className="icon" onClick={() => step(1)}>
            <ChevronRight />
          </button>
        </div>
      </div>
      <div className={'track' + (wide ? ' wide' : '')} ref={scroll} data-rail={title}>
        {children}
      </div>
    </section>
  )
}
export function Tabs<T extends string>({
  values,
  value,
  change,
  label,
}: {
  values: readonly T[]
  value: T
  change: (t: T) => void
  label?: string
}) {
  return (
    <div className="tabs" role="group" aria-label={label}>
      {values.map((t) => (
        <button aria-pressed={t === value} key={t} onClick={() => change(t)}>
          {t}
        </button>
      ))}
    </div>
  )
}
