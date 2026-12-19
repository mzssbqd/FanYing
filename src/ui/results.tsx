import { useEffect, useMemo } from 'react'
import { ChevronDown, ChevronRight, Play, Search, Star } from 'lucide-react'
import { localSearch, normalize, type Show } from '../data/model.ts'
import { useView } from '../data/navigation.ts'
import { useData } from '../data/request.ts'
import { searchHits, searchIntent } from '../data/search.ts'
import { useLibrary, usePrefs, watches } from '../data/store.ts'
import { Chapter, Cover, Empty, Favorite, href, Load, Poster, resumeLink } from './shared.tsx'

const limit = 20
type Page = { total: number; items: Show[] }
type Batch = { key: string; items: Show[]; offset: number; keyword: string }
type Props = {
  term: string
  sort: string
  tags: string[]
  facets: Record<string, string>
  kind: string
  setKind: (kind: string) => void
  setKinds: (kinds: string[]) => void
}

type Season = { show: Show; season: number }

function SeriesFeature({ seasons, requested }: { seasons: Season[]; requested: number }) {
  const [selected, select] = useView('selectedSeason', 0)
  const current = seasons.find(s => s.show.id === selected)
    ?? seasons.find(s => s.season === requested) ?? seasons[0]
  const { show } = current
  const prefs = usePrefs()
  const library = useLibrary()
  const recent = !prefs.privateMode && watches(library).find(w => w.show.id === show.id && !w.complete)
  const canPlay = !!recent || (show.date ? show.date <= new Date().toISOString().slice(0, 10) : show.eps > 0)
  const start = Math.max(0, Math.min(seasons.indexOf(current) - 1, seasons.length - 3))
  const nearby = seasons.slice(start, start + 3).filter(s => s !== current)
  const tags = show.tags.filter(t => !/^\d{4}/.test(t)).slice(0, 2)
  return (
    <article className="series-feature" aria-label="系列作品">
      <div className="season-deck">
        {[...nearby, current].map(({ show: entry }, i) => (
          <div key={entry.id} className={'season-cover ' + (entry === show ? 'front' : i ? 'right' : 'left')}>
            <Cover show={entry} priority />
            {entry === show
              ? <a className="series-art" href={href(show)} aria-label={show.title + ' 详情'} />
              : <button type="button" tabIndex={-1} aria-label={entry.title} onClick={() => select(entry.id)} />}
          </div>
        ))}
      </div>
      <div className="series-info" aria-live="polite">
        <h2><a href={href(show)}>{show.title}</a></h2>
        {show.original && show.original !== show.title && <p>{show.original}</p>}
        <div className="facts">
          {prefs.ratings && canPlay && !!show.score && <b><Star size={17} fill="currentColor" />{show.score.toFixed(1)}</b>}
          <span>{[show.kind, show.eps > 0 && show.eps + ' 集', ...tags].filter(Boolean).join(' · ')}</span>
        </div>
      </div>
      <div className="season-links" role="group" aria-label="选择季度">
        {seasons.map(({ show: entry, season }) => (
          <button key={entry.id} type="button" title={entry.title} onClick={() => select(entry.id)}
            aria-pressed={show.id === entry.id}>
            <span>第 {season} 季 {entry.title.match(/\bpart\.?\s*\d+/i)?.[0]}</span>
            <i aria-hidden />
            <small>{entry.date.slice(0, 7).replace('-', '.') || '待定'}</small>
          </button>
        ))}
      </div>
      <div className="hero-controls">
        {canPlay && <a className="btn primary" href={recent ? resumeLink(recent) : '#/play/' + show.id}>
          <Play fill="currentColor" />{recent ? '继续观看' : '播放'}
        </a>}
        <a className={'btn ' + (canPlay ? 'secondary' : 'primary')} href={href(show)}>详情<ChevronRight /></a>
        <Favorite show={show} />
      </div>
    </article>
  )
}

function Cards({ rows, compact = false }: { rows: Season[]; compact?: boolean }) {
  if (!rows.length) return null
  return (
    <div className={'poster-grid' + (compact ? ' compact-results' : '')}>
      {rows.map(({ show, season }) => (
        <Poster key={show.id} show={show} caption={[
          season ? '第 ' + season + ' 季' : show.kind,
          show.date.slice(0, 4),
          show.eps > 1 && show.eps + ' 集',
        ].filter(Boolean).join(' · ')} />
      ))}
    </div>
  )
}

export default function Results({ term, sort, tags, facets, kind, setKind, setKinds }: Props) {
  const [batch, setBatch] = useView<Batch | null>('batch', null)
  const intent = useMemo(() => searchIntent(term), [term])
  const query = { tags, sort: ['new', 'old'].includes(sort) ? 'match' : sort, ...facets, limit }
  const key = JSON.stringify([term, query])
  const current = batch?.key === key ? batch : null
  const offset = current?.offset ?? 0
  const keyword = current?.offset ? current.keyword : intent.keyword
  const primary = useData<Page>('search', { ...query, q: keyword, offset })
  // Only retry an expanded title when the first page contains no title match.
  const retryTerm = !offset && keyword !== term && !!primary.data &&
    !searchHits(primary.data.items, intent, sort).some(hit => hit.matches)
  const original = useData<Page>('search', { ...query, q: term, offset: 0 }, retryTerm)
  const result = retryTerm && (original.loading || original.error || original.data?.items.length) ? original : primary
  const filtered = !!tags.length || Object.values(facets).some(Boolean)
  const hits = useMemo(() => {
    const items = [...(current?.items ?? []), ...(result.data?.items ?? [])]
    // A local preview must not displace the server's ranked results or bypass its filters.
    if (!items.length && normalize(term) && !filtered && !result.loading && (result.error || !result.data?.total))
      items.push(...localSearch(intent.keyword))
    return searchHits(items, intent, sort)
  }, [current, result.data, result.error, result.loading, filtered, intent, sort, term])
  useEffect(() => {
    setKinds([...new Set(hits.map(r => r.show.kind).filter(Boolean))])
  }, [hits, setKinds])
  const candidates = kind ? hits.filter(r => r.show.kind === kind) : hits
  const matches = candidates.filter(r => r.matches)
  const others = candidates.filter(r => !r.matches)
  const collapsed = !current && matches.length > 0 && others.length > 0 && !result.error
  const shown = collapsed ? matches : [...matches, ...others]
  const seasons = term
    ? shown.filter(r => r.season).sort((a, b) => a.season - b.season || a.show.date.localeCompare(b.show.date))
    : []
  const series = seasons.length > 1
  const related = series ? matches.filter(r => !r.season) : []
  const local = !offset && !result.loading && !result.data?.total && hits.length > 0
  const more = collapsed || (!!result.data && offset + limit < result.data.total)
  function loadMore() {
    setBatch({
      key,
      keyword: result === original ? term : keyword,
      items: collapsed ? [] : hits.map(r => r.show),
      offset: collapsed ? 0 : offset + limit,
    })
  }
  return (
    <>
      {intent.suggestion && (
        <div className="search-hint">
          <Search size={16} aria-hidden />
          <span>你是不是想找 <a className="link" href={'#/search?q=' + encodeURIComponent(intent.suggestion)}>{intent.suggestion}</a></span>
        </div>
      )}
      {series && <SeriesFeature seasons={seasons} requested={intent.season} />}
      {local && <p className="hint">本地片单</p>}
      {intent.season > 0 && !seasons.some(r => r.season === intent.season) && !result.loading && !result.error && !!shown.length &&
        <p className="hint">当前结果未确认第 {intent.season} 季，以下是其他候选作品。</p>}
      {series ? (
        <>
          {!!related.length && (
            <section className="series-related">
              <div className="heading"><h2><Chapter title="关联作品" /></h2></div>
              <Cards rows={related} compact={related.length <= 3} />
            </section>
          )}
          {!collapsed && <Cards rows={others} />}
        </>
      ) : <Cards rows={shown} />}
      <Load {...result}>
        {!shown.length && <Empty title={kind ? '当前结果没有这种类型' : '没有找到番剧'}>
          {kind ? <button className="link" onClick={() => setKind('')}>查看全部类型</button> : '试试其他片名或移除筛选条件'}
        </Empty>}
        {more && <div className="paginator">
          <button onClick={loadMore}>
            加载更多 <ChevronDown size={17} />
          </button>
        </div>}
      </Load>
    </>
  )
}
