import { Picker } from './picker.tsx'
import { createContext, useContext, lazy, Suspense, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import {
  Camera,
  ChevronRight,
  Search as Lens,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react'
import { useView } from '../data/navigation.ts'
import { days, genres, nowDay, prettyTime, type Show } from '../data/model.ts'
import { remember, setRecent, useLibrary, usePrefs, useRecent } from '../data/store.ts'
import { message, useData } from '../data/request.ts'
import { PageHeading, Empty, Load, Modal, Poster, go } from './shared.tsx'

const Ask = import.meta.env.MODE !== 'sites' ? lazy(() => import('./ask.tsx')) : null
export const SearchMode = createContext<{
  active: boolean
  toggle: () => void
  launch: (term: string) => void
  pending: string
  consume: () => void
} | null>(null)

export function SearchSwitch() {
  const mode = useContext(SearchMode)
  if (!mode) return null
  return <button className="ask-switch" type="button" role="switch" aria-label="AI 检索"
    aria-checked={mode.active} title="AI 检索 · 将搜索词发送给你设置的模型" onClick={e => {
      e.stopPropagation()
      mode.toggle()
    }}>
    <Sparkles size={15} />AI<span> 检索</span><i aria-hidden />
  </button>
}

const Results = lazy(() => import('./results.tsx'))
const compactSearch = matchMedia('(max-width: 910px)')
function onResize(update: () => void) {
  compactSearch.addEventListener('change', update)
  return () => compactSearch.removeEventListener('change', update)
}
export const useCompactSearch = () => useSyncExternalStore(onResize, () => compactSearch.matches)

function Trace({ close }: { close: () => void }) {
  const [error, setError] = useState(''),
    [loading, setBusy] = useState(false)
  const [matches, set] = useState<{ title: string; score: number; ep: string; time: number }[]>()
  const [url, update] = useState('')
  async function find(file?: File) {
    if (!file) return
    if (file.size > 8 * 1024 * 1024) {
      setError('请选择 8 MB 以内的图片')
      return
    }
    setBusy(true)
    setError('')
    set(undefined)
    update(URL.createObjectURL(file))
    try {
      const res = await fetch('/api/trace', {
        method: 'POST',
        headers: { 'X-Kazumi': 'web', 'Content-Type': file.type },
        body: file,
      })
      const data = await res.json()
      if (!res.ok || data.error) throw Error(data.error || '识别失败')
      set(
        data.result
          .filter((v: { anilist: { isAdult?: boolean } }) => !v.anilist.isAdult)
          .slice(0, 6)
          .map(
            (v: {
              anilist: { title: { native: string } }
              episode: string
              similarity: number
              from: number
            }) => ({ title: v.anilist.title.native, score: v.similarity, ep: v.episode, time: v.from }),
          ),
      )
    } catch (e) {
      setError(message(e))
    } finally {
      setBusy(false)
    }
  }
  useEffect(
    () => () => {
      if (url) URL.revokeObjectURL(url)
    },
    [url],
  )
  return (
    <Modal title="以图搜番" close={close}>
      <p className="hint">选取一张完整的动画截图，将图片发送至 trace.moe 识别片名、集数与时间点。</p>
      {url && <img className="trace-img" src={url} alt="所选截图" />}
      <label className="file btn secondary block">
        <Camera size={19} />
        选取截图
        <input
          type="file"
          accept="image/jpeg,image/png,image/webp"
          disabled={loading}
          onChange={(e) => find(e.target.files?.[0])}
        />
      </label>
      <Load loading={loading} error={error} />
      {matches && !matches.length && <Empty title="没有相似画面" />}
      <div className="choices">
        {matches?.map((v, i) => (
          <a key={i} href={'#/search?q=' + encodeURIComponent(v.title)} onClick={close}>
            <div>
              {v.title}
              <p className="hint">
                {v.ep ? '第 ' + v.ep + ' 集 · ' : ''}
                {prettyTime(v.time)} · 相似度 {(v.score * 100).toFixed(0)}%
              </p>
            </div>
            <ChevronRight />
          </a>
        ))}
      </div>
    </Modal>
  )
}
const years = Array.from(
  { length: new Date().getFullYear() - 1957 },
  (_, i) => new Date().getFullYear() + 1 - i,
)
export function Search({ params, ai }: { ai?: boolean; params: URLSearchParams }) {
  const compact = useCompactSearch()
  const mode = useContext(SearchMode)
  const term = params.get('q') || ''
  const [q, set] = useState(term),
    [trace, scan] = useState(params.has('trace')),
    [advanced, filter] = useView('advanced', false)
  const [tags, tag] = useView('tags', params.get('tag') ? [params.get('tag')!] : [])
  const [sort, order] = useView('sort', params.get('sort') || (term ? 'match' : 'heat'))
  const [kind, setKind] = useView('kind', '')
  const [kinds, setKinds] = useState<string[]>([])
  const types = new Set(['TV', '剧场版', 'WEB', 'OVA', ...kinds])
  if (kind) types.add(kind)
  const [facets, setFacets] = useView<Record<string, string>>('filters', {})
  const input = useRef<HTMLInputElement>(null)
  const recent = useRecent(),
    prefs = usePrefs()
  useEffect(() => {
    set(term)
    if (term) remember(term)
  }, [term])
  const fromCamera = params.has('trace')
  useEffect(() => {
    scan(fromCamera)
  }, [fromCamera])
  const find = (v: string) => {
    const query = v.trim()
    if (query) remember(query)
    if (mode?.active && query) mode.launch(query)
    else go('#/search?q=' + encodeURIComponent(query))
    set(query)
    input.current?.blur()
  }
  const criteria = [
    ['year', '年份', years],
    ['day', '星期', days.map((_, i) => i + 1)],
    ['minScore', '最低分', [1, 2, 3, 4, 5, 6, 7, 8, 9]],
    ['maxScore', '最高分', [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]],
    ['minRank', '排名从', [1, 10, 50, 100, 200, 500, 1000]],
    ['maxRank', '排名至', [10, 50, 100, 200, 500, 1000, 3000]],
  ] as const
  const active = criteria.filter(([key]) => facets[key])
  const reset = () => { tag([]); setFacets({}); setKind('') }
  function changeFacet(key: string, value: string) {
    const next = { ...facets, [key]: value }
    for (const field of ['Score', 'Rank']) {
      const min = 'min' + field, max = 'max' + field
      if (next[min] && next[max] && Number(next[min]) > Number(next[max]))
        delete next[key === min ? max : min]
    }
    setFacets(next)
  }
  const controls = (
    <div className="row search-controls">
      {!compact && <button className="icon" aria-label="以图搜番" title="以图搜番" onClick={() => scan(true)}>
        <Camera size={19} />
      </button>}
      <button className="subtle" aria-expanded={advanced} onClick={() => filter(!advanced)}>
        <SlidersHorizontal size={17} />
        筛选{active.length + tags.length + Number(!!kind) || ''}
      </button>
      <Picker label="作品类型" value={kind}
        options={[['', '全部类型'], ...[...types].map(k => [k, k] as const)]}
        onChange={setKind} />
      <Picker label="番剧排序" value={sort}
        options={[['match', '按相关度'], ['heat', '按热度'], ['rank', '按排名'], ['score', '按评分'],
          ['new', '已加载 · 最新'], ['old', '已加载 · 最早']]}
        onChange={order} />
    </div>
  )
  return (
    <div className="wrap search-page">
      <div className="row space search-title">
        <PageHeading>{term ? '“' + term + '”的搜索结果' : '搜索番剧'}</PageHeading>
        {compact && ai && <SearchSwitch />}
        {!compact && controls}
      </div>
      {compact && <form
        className="search-main"
        onSubmit={(e) => {
          e.preventDefault()
          find(q)
        }}
      >
        <Lens />
        <input
          type="search"
          autoComplete="off"
          enterKeyHint="search"
          id="query"
          ref={input}
          autoFocus={!term && !trace && !params.has('sort')}
          value={q}
          onChange={(e) => set(e.target.value)}
          aria-label="搜索番剧"
          placeholder="输入片名、原名或简称"
        />
        {q && (
          <button
            type="button"
            aria-label="清空"
            className="icon"
            onClick={() => {
              find('')
              input.current?.focus()
            }}
          >
            <X />
          </button>
        )}
        <button type="button" className="icon" aria-label="以图搜番" onClick={() => scan(true)}>
          <Camera />
        </button>
        <button className="btn primary">搜索</button>
      </form>}
      {!term && !prefs.privateMode && !!recent.length && (
        <div className="search-history">
          <span>最近搜索</span>
          {recent.map((r) => (
            <button key={r} onClick={() => find(r)}>
              {r}
            </button>
          ))}
          <button className="subtle" aria-label="清空搜索记录" onClick={() => setRecent([])}>
            <Trash2 size={17} />
          </button>
        </div>
      )}
      {compact && controls}
      {(!term || advanced) && <div className="filters catalog-filters">
        <div className="genres">
          <button
            aria-pressed={!tags.length}
            onClick={() => tag([])}
          >
            全部
          </button>
          {[...new Set([...tags, ...genres, '热血', '治愈', '搞笑', '音乐', '推理', '剧场版'])].map((g) => (
            <button
              key={g}
              disabled={tags.length >= 8 && !tags.includes(g)}
              aria-pressed={tags.includes(g)}
              onClick={() => tag(tags.includes(g) ? tags.filter((v) => v !== g) : [...tags, g])}
            >
              {g}
            </button>
          ))}
        </div>
      </div>}
      {advanced && (
        <div className="advanced">
          {criteria.map(([key, title, options]) => (
            <label key={key}>
              {title}
              <Picker label={title} value={facets[key] || ''}
                options={[['', '不限'], ...options.map(n => [String(n), key === 'day' ? '周' + days[n - 1] : String(n)] as const)]}
                onChange={value => changeFacet(key, value)} />
            </label>
          ))}
        </div>
      )}
      {(!!active.length || !!tags.length || kind) && (
        <div className="search-applied">
          {tags.map(t => <button key={t} onClick={() => tag(tags.filter(v => v !== t))}>{t}<X size={14} /></button>)}
          {active.map(([key, title]) => (
            <button key={key} onClick={() => changeFacet(key, '')}>
              {key === 'day' ? '周' + days[Number(facets[key]) - 1] : title + ' ' + facets[key]}<X size={14} />
            </button>
          ))}
          {kind && <button onClick={() => setKind('')}>{kind}<X size={14} /></button>}
          <button className="link" onClick={reset}>重置筛选</button>
        </div>
      )}
      {Ask && term && mode?.active && <Suspense fallback={null}>
        <Ask term={term} />
      </Suspense>}
      <Suspense fallback={<Load loading />}>
        <Results term={term} sort={sort} tags={tags} facets={facets} kind={kind} setKind={setKind} setKinds={setKinds} />
      </Suspense>
      {trace && <Trace close={() => scan(false)} />}
    </div>
  )
}
const months = ['01', '04', '07', '10']
export function Calendar() {
  const [day, choose] = useView('weekday', nowDay()),
    [season, select] = useView('season', '')
  const p = usePrefs(),
    data = useLibrary()
  const [mode, set] = useView('calendar', p.onlyWatching ? '只看在看' : '全部')
  const req = useData<Show[][]>('calendar', { season })
  const rows = req.data?.[day - 1]?.filter((s) => {
    const item = data.items[s.id]
    if (mode === '只看在看' && item?.status !== '在看') return false
    if (mode === '只看追番' && (!item || item.status === '未收藏')) return false
    if (
      (p.excludeWatched && (item?.status === '看过' || item?.watched)) ||
      (p.excludeDropped && item?.status === '抛弃')
    )
      return false
    return true
  })
  const d = new Date(),
    today = nowDay()
  return (
    <div className="wrap">
      <div className="page-title">
        <PageHeading>放送时间表</PageHeading>
        <Picker label="季度" value={season} onChange={select} options={[
          ['', '本季新番'],
          ...years.slice(1, 27)
            .flatMap(y => months.map((m, i) => [y + '-' + m, y + ' 年 ' + ['冬', '春', '夏', '秋'][i] + '季'] as const).reverse())
            .filter(([key]) => key <= d.getFullYear() + '-' + months[Math.floor(d.getMonth() / 3)]),
        ]} />
      </div>
      <div className="week">
        {days.map((name, i) => {
          const date = new Date(d)
          date.setDate(date.getDate() + 1 + i - today)
          return (
            <button key={name} aria-pressed={day === i + 1} onClick={() => choose(i + 1)}>
              <span>{!season && today === i + 1 ? '今天' : '周' + name}</span>
              {!season && <b>{date.getDate()}</b>}
            </button>
          )
        })}
      </div>
      <div className="heading hour-head">
        <h2>
          星期{days[day - 1]} <small>{rows?.length ?? '–'} 部</small>
        </h2>
        <Picker label="时间表范围" value={mode} onChange={set}
          options={['全部', '只看追番', '只看在看'].map(t => [t, t])} />
      </div>
      <Load {...req}>
        {rows?.length ? (
          <div className="poster-grid">
            {rows.map((s) => (
              <Poster key={s.id} show={s} />
            ))}
          </div>
        ) : (
          <Empty title="当天暂无符合条件的番剧" />
        )}
      </Load>
    </div>
  )
}
