import mascot from './xiaoying.webp'
import { cloud } from '../data/prefs.ts'
import { useRef } from 'react'
import { CalendarDays, ChevronLeft, ChevronRight, Info, Play, Shuffle, Sparkles, Star } from 'lucide-react'
import { useView } from '../data/navigation.ts'
import { useDaily } from '../data/useDaily.ts'
import { shelf, days, nowDay, type Show } from '../data/model.ts'
import { useLibrary, usePrefs, watches } from '../data/store.ts'
import { useData, useOnline } from '../data/request.ts'
import { Chapter, Collect, Load, Poster, Rail, href, resumeLink } from './shared.tsx'

function Spotlight() {
  const films = useDaily()
  const [slideIndex, set] = useView('film', 0)
  const pos = slideIndex % films.length
  const slide = (n: number) => set((i) => (i + n + films.length) % films.length)
  const film = films[pos]
  const show = film.show
  const length = [...show.title].length
  const { privateMode, ratings } = usePrefs()
  const history = watches(useLibrary()).find((w) => !privateMode && w.show.id === show.id && !w.complete)
  const touch = useRef([0, 0])
  return (
    <section
      className="spotlight"
      aria-label="每日精选"
      onKeyDown={(e) => {
        if (e.target instanceof Element && e.target.closest('dialog')) return
        if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
          e.preventDefault()
          slide(e.key === 'ArrowLeft' ? -1 : 1)
        }
      }}
      aria-roledescription="轮播"
      onTouchStart={(e) => {
        touch.current = [e.touches[0].clientX, e.touches[0].clientY]
      }}
      onTouchEnd={(e) => {
        const x = e.changedTouches[0].clientX - touch.current[0],
          y = e.changedTouches[0].clientY - touch.current[1]
        if (Math.abs(x) > 55 && Math.abs(x) > Math.abs(y) * 1.6) slide(x < 0 ? 1 : -1)
      }}
    >
      <a className="scene" href={href(show)} aria-label={show.title + ' 详情'} key={show.id}>
        <img
          alt={show.title + ' 剧照'}
          src={film.image}
          crossOrigin={film.duration ? undefined : 'anonymous'}
          referrerPolicy="no-referrer"
          fetchPriority="high"
          style={{ objectPosition: film.position ?? film.focus + '% center' }}
        />
      </a>
      <div className="eyeline">
        <Sparkles size={16} aria-hidden />
        每日精选{film.section && ' · ' + film.section}
      </div>
      <div className="lead" aria-live="polite" aria-atomic="true">
        <h1 className={length > 14 ? 'long' : length >= 8 ? 'medium' : undefined}>
          <a href={href(show)}>{show.title}</a>
        </h1>
        <div className="facts">
          {ratings && !!show.score && (
            <>
              <b>
                <Star size={17} fill="currentColor" />
                {show.score.toFixed(1)}
              </b>
              <i />
            </>
          )}
          {show.date.slice(0, 4)}
          {film.duration ? <><i />{film.duration} 分钟<i />宫崎骏</> : (
            <>
              {show.kind && <><i />{show.kind}</>}
              {show.eps > 0 && <><i />{show.eps} 集</>}
            </>
          )}
        </div>
        <p>{show.summary?.replace(/\s+/g, ' ').trim()}</p>
        <div className="hero-controls">
          <a className="btn primary" href={history ? resumeLink(history) : '#/play/' + show.id}>
            <Play fill="currentColor" />
            {history ? '继续观看' : '播放'}
          </a>
          <a className="btn secondary" href={href(show)}>
            <Info /> 查看详情
          </a>
          <Collect show={show} icon key={show.id} />
        </div>
      </div>
      <div className="carousel">
        <div className="marks">
          {films.map((f, i) => (
            <button
              key={f.show.id}
              aria-current={i === pos}
              aria-label={'精选 · ' + f.show.title}
              onClick={() => set(i)}
            >
              {String(i + 1).padStart(2, '0')}
            </button>
          ))}
        </div>
        <div className="flip">
          <button aria-label="上一部精选" className="icon" onClick={() => slide(-1)}>
            <ChevronLeft />
          </button>
          <button aria-label="下一部精选" className="icon" onClick={() => slide(1)}>
            <ChevronRight />
          </button>
        </div>
      </div>
    </section>
  )
}
export function Home({ ai }: { ai?: boolean }) {
  const lib = useLibrary(),
    prefs = usePrefs()
  const [offset, change] = useView('offset', 0)
  const history = watches(lib)
    .filter((w) => !w.complete)
    .slice(0, 12)
  const online = useOnline()
  const trends = useData<Show[]>('trending', { limit: 18, mirror: cloud || prefs.bgmMirror }, online)
  const calendar = useData<Show[][]>('calendar', {}, online)
  const day = nowDay()
  const selection = shelf.filter((s) => !prefs.hideWatched || !lib.items[s.id]?.watched)
  const start = offset % Math.max(1, selection.length)
  const row = [...selection.slice(start), ...selection.slice(0, start)].slice(0, 18)
  const today = calendar.data?.[day - 1]
  return (
    <div className="wrap discovery">
      <Spotlight />
      {ai && <a className="ask-home" href="#/ask" aria-label="AI 找番">
        <img src={mascot} alt="" />
        <strong>AI 找番</strong>
        <span>想看什么？来和小映聊聊</span>
        <ChevronRight size={19} />
      </a>}
      {!online && (
        <div className="row space offline-note">
          <span>设备已离线</span>
          <a className="link" href="#/downloads">
            查看已缓存视频 <ChevronRight size={16} />
          </a>
        </div>
      )}
      {history.length > 0 && !prefs.privateMode && (
        <Rail title="继续观看" count={history.length} wide link="#/history">
          {history.map((w) => (
            <Poster key={w.show.id} show={w.show} watch={w} />
          ))}
        </Rail>
      )}
      {row.length > 0 && (
        <Rail
          title="片单精选"
          count={selection.length}
          link="#/shelf"
          extra={selection.length > 18 && (
            <button className="subtle" onClick={() => change((v) => v + 18)}>
              <Shuffle size={16} />
              换一批
            </button>)
          }
        >
          {row.map((s, i) => (
            <Poster key={s.id} show={s} priority={i < 6} />
          ))}
        </Rail>
      )}
      {trends.data?.length ? (
        <Rail title="正在热播" link="#/search?sort=heat">
          {trends.data.map((s, i) => (
            <Poster key={s.id} show={s} priority={i < 7} />
          ))}
        </Rail>
      ) : trends.loading ? (
        <section className="rail">
          <div className="heading">
            <h2>
              <Chapter title="正在热播" />
            </h2>
          </div>
          <div className="track">
            {Array.from({ length: 7 }, (_, i) => (
              <div className="poster skeleton" key={i} />
            ))}
          </div>
        </section>
      ) : (
        <Load {...trends} error={trends.error && '热播榜加载失败 · ' + trends.error} />
      )}
      {today?.length ? (
        <Rail
          title="今日放送"
          link="#/calendar"
          extra={
            <span className="muted">
              <CalendarDays size={17} />
              星期{days[day - 1]}
            </span>
          }
        >
          {today.map((s) => (
            <Poster key={s.id} show={s} />
          ))}
        </Rail>
      ) : (
        <Load {...calendar} error={calendar.error && '放送表加载失败 · ' + calendar.error} />
      )}
    </div>
  )
}
