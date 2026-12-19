import { Picker } from './picker.tsx'
import { useMemo, useState } from 'react'
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  Check,
  CheckCircle,
  ChevronDown,
  Grid2X2,
  Heart,
  List,
  Play,
  Search,
  Star,
  Trash2,
  X,
} from 'lucide-react'
import { useView } from '../data/navigation.ts'
import { genres, index, localSearch, shelf, statuses, prettyTime, type Show } from '../data/model.ts'
import {
  getLibrary,
  mark,
  notify,
  removeHistory,
  save,
  updatePrefs,
  useLibrary,
  usePrefs,
  watches,
} from '../data/store.ts'
import { message, saveFile } from '../data/request.ts'
import { fromSelections, toSelections } from '../data/sync.ts'
import { PageHeading, confirmAction, Chapter, Cover, Empty, Favorite, href, Modal, PosterMarks, resumeLink, Tabs } from './shared.tsx'

export function Watched({ show, label = false }: { show: Show; label?: boolean }) {
  const yes = !!useLibrary().items[show.id]?.watched
  return (
    <button
      className={'icon watched ' + (yes ? 'active' : '')}
      aria-pressed={yes}
      aria-label={show.title + ' · 看过'}
      title={yes ? '取消看过' : '标记看过'}
      onClick={() => mark(show, { watched: !yes })}
    >
      {yes ? <CheckCircle /> : <Check />}
      {label && '看过'}
    </button>
  )
}
export function SearchField({
  q,
  onChange,
  placeholder,
}: {
  q: string
  onChange: (v: string) => void
  placeholder: string
}) {
  return (
    <label className="field-search">
      <Search size={19} />
      <input
        value={q}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        aria-label={placeholder}
      />
      {q && (
        <button className="icon" aria-label="清除输入" onClick={() => onChange('')}>
          <X size={16} />
        </button>
      )}
    </label>
  )
}
export function Shelf({ params }: { params: URLSearchParams }) {
  const data = useLibrary(),
    prefs = usePrefs()
  const views = ['全部作品', '追番', '看过', '喜欢', '未看过'] as const
  const [tab, setTab] = useView<(typeof views)[number]>(
    'collection',
    params.has('watching') ? '追番' : '全部作品',
  )
  const [searching, enableSearch] = useView('searching', false)
  const [genre, setGenre] = useView('genre', '全部')
  const [q, setQuery] = useView('term', '')
  const [sort, setSort] = useView('sort', '默认排序')
  const [status, setStatus] = useView('status', '全部')
  const [editing, edit] = useState<Show>()
  const [more, showMore] = useState(false)
  const [error, setError] = useState('')
  const list = useMemo(() => {
    const all = [...localSearch(q)]
    const decorated = Object.values(data.items).filter(
      (v) =>
        !index.has(v.show.id) && (v.favorite || v.watched || v.status !== '未收藏' || v.note || v.rating),
    )
    const shows: Show[] = [
      ...all,
      ...decorated
        .filter((v) => [v.show.title, v.show.original].join(' ').toLowerCase().includes(q.toLowerCase()))
        .map((v) => v.show),
    ]
    const filtered = shows.filter((s) => {
      const item = data.items[s.id]
      if (genre !== '全部' && !s.tags.includes(genre)) return false
      if (tab === '看过') return item?.watched
      if (tab === '喜欢') return item?.favorite
      if (tab === '未看过') return !item?.watched
      if (tab === '追番')
        return item && item.status !== '未收藏' && (status === '全部' || item.status === status)
      return true
    })
    if (sort === '最近更新' || (tab === '追番' && sort === '默认排序'))
      filtered.sort((a, b) => (data.items[b.id]?.at ?? 0) - (data.items[a.id]?.at ?? 0))
    if (sort === '首播时间') filtered.sort((a, b) => b.date.localeCompare(a.date))
    if (sort === '片名') filtered.sort((a, b) => a.title.localeCompare(b.title, 'zh-CN'))
    if (sort === '我的评分')
      filtered.sort((a, b) => (data.items[b.id]?.rating ?? 0) - (data.items[a.id]?.rating ?? 0))
    return filtered
  }, [q, genre, tab, sort, status, data])
  const groups =
    sort === '默认排序' && tab === '全部作品'
      ? [
          list.filter((s) => index.get(s.id)?.suggested),
          list.filter((s) => !index.get(s.id)?.suggested),
        ].filter((group) => group.length)
      : [list]
  const marked = Object.values(data.items)
  async function clear() {
    if (!await confirmAction('清空这台设备上所有“看过”和“喜欢”标记？追番状态、笔记和历史会保留。', '清空标记')) return
    const latest = getLibrary()
    const items = { ...latest.items }
    for (const v of Object.values(items))
      if (v.favorite || v.watched)
        items[v.show.id] = { ...v, watched: false, favorite: false, at: Date.now() }
    if (save({ ...latest, items })) showMore(false)
  }
  return (
    <div className={'wrap personal' + (searching || q ? ' is-searching' : '')}>
      <div className="page-title">
        <div>
          <PageHeading>我的番单</PageHeading>
          <p>
            追番 <b>{marked.filter((v) => v.status !== '未收藏').length}</b> 部　看过{' '}
            <b>{marked.filter((v) => v.watched).length}</b> 部　喜欢{' '}
            <b>{marked.filter((v) => v.favorite).length}</b> 部
          </p>
        </div>
        <div className="row manage">
          <button
            className="icon search-shelf"
            aria-label="搜索清单"
            aria-expanded={searching}
            onClick={() => {
              if (searching) {
                enableSearch(false)
                setQuery('')
              } else {
                enableSearch(true)
                requestAnimationFrame(() =>
                  document.querySelector<HTMLInputElement>('.personal .field-search input')?.focus(),
                )
              }
            }}
          >
            {searching ? <X /> : <Search />}
          </button>
          <button className="btn primary" onClick={() => showMore(true)}>
            管理清单
            <ChevronDown size={16} />
          </button>
        </div>
      </div>
      <div className="shelf-tools">
        <Tabs label="清单筛选" values={views} value={tab} change={setTab} />
        <SearchField q={q} onChange={setQuery} placeholder="片名或简称" />
      </div>
      <div className="filters">
        <div className="genres">
          {['全部', ...genres].map((v) => (
            <button key={v} aria-pressed={genre === v} onClick={() => setGenre(v)}>
              {v}
            </button>
          ))}
        </div>
        <div className="row">
          {tab === '追番' && (
            <Picker label="状态" value={status} onChange={setStatus}
              options={['全部', ...statuses.slice(1)].map(t => [t, t])} />
          )}
          <span className="muted">{list.length} 部</span>
          <Picker label="排序" value={sort} onChange={setSort}
            options={['默认排序', '最近更新', '首播时间', '片名', '我的评分'].map(t => [t, t])} />
          <div className="view-mode">
            <button
              aria-label="海报视图"
              aria-pressed={!prefs.listView}
              onClick={() => updatePrefs({ listView: false })}
            >
              <Grid2X2 size={18} />
            </button>
            <button
              aria-label="列表视图"
              aria-pressed={prefs.listView}
              onClick={() => updatePrefs({ listView: true })}
            >
              <List size={19} />
            </button>
          </div>
        </div>
      </div>
      {groups.map((group, i) => (
        <section className="shelf-group" key={i}>
          {groups.length > 1 && (
            <h2>
              <Chapter title={i ? '更多番剧' : '精选推荐'} count={group.length} />
            </h2>
          )}
          <div className={prefs.listView ? 'line-list' : 'poster-grid'}>
            {group.map((s) => {
              const v = data.items[s.id]
              return (
                <article className="shelf-item" key={s.id}>
                  <a className="thumb" href={href(s)} aria-label={s.title}>
                    <Cover show={s} />
                    {!prefs.listView && (
                      <PosterMarks item={v} score={prefs.ratings ? s.score : undefined} />
                    )}
                  </a>
                  {!prefs.listView && <Favorite show={s} bubble />}
                  <div className="shelf-caption">
                    <a href={href(s)}>
                      <h3>{s.title}</h3>
                    </a>
                    <div className="shelf-meta">
                      {[s.date?.slice(0, 4), ...s.tags.slice(0, 2)].filter(Boolean).join(' · ')}
                      {!!v?.rating && (
                        <b>
                          <Star size={13} fill="currentColor" /> {v.rating}
                        </b>
                      )}
                    </div>
                    {prefs.listView && v?.note && <p>{v.note}</p>}
                  </div>
                  <div className="mark-row">
                    <Watched show={s} label={!prefs.listView} />
                    <button
                      className="shelf-tag"
                      onClick={() => edit(s)}
                      aria-label={s.title + ' · 追番与笔记'}
                    >
                      {prefs.listView && v?.status && v.status !== '未收藏' ? v.status : '编辑记录'}
                    </button>
                    {prefs.listView && <Favorite show={s} />}
                  </div>
                </article>
              )
            })}
          </div>
        </section>
      ))}
      {!list.length && (
        <Empty title={q ? '没有找到匹配的作品' : '这里还没有作品'}>
          <div className="row shelf-empty">
            <button
              className="btn secondary"
              onClick={() => {
                setQuery('')
                setTab('全部作品')
                setGenre('全部')
                setStatus('全部')
              }}
            >
              看看全部作品
            </button>
            <a className="btn secondary" href={'#/search?q=' + encodeURIComponent(q)}>
              搜索更多番剧
            </a>
          </div>
        </Empty>
      )}
      {editing && <Review show={editing} close={() => edit(undefined)} />}
      {more && (
        <Modal
          title="管理清单"
          close={() => {
            showMore(false)
            setError('')
          }}
        >
          <p className="hint">
            沿用「我的看番清单」的 {shelf.length}{' '}
            个作品编号。以下文件只包含这些作品的看过和喜欢标记。完整备份可在设置里导出。
          </p>
          <div className="choices">
            <button
              onClick={() => saveFile(JSON.stringify(toSelections(data), null, 2), 'selections.json')}
            >
              <ArrowDownToLine size={18} />
              导出标记
            </button>
            <label className="file">
              <ArrowUpFromLine size={18} />
              导入标记
              <input
                type="file"
                accept=".json"
                onChange={async (e) => {
                  const file = e.target.files?.[0]
                  e.target.value = ''
                  if (!file) return
                  try {
                    const raw = JSON.parse(await file.text()),
                      previous = getLibrary(),
                      next = fromSelections(raw, previous)
                    if (
                      await confirmAction('用文件中的 ' + raw.selections.length + ' 条标记更新本地清单？', '更新清单') &&
                      save(previous === getLibrary() ? next : fromSelections(raw, getLibrary()))
                    ) {
                      notify('标记已更新')
                      showMore(false)
                    }
                  } catch (e) {
                    setError(message(e))
                  }
                }}
              />
            </label>
            <a href="#/settings?tab=sync">同步与备份</a>
            <button className="danger" onClick={clear}>
              <Trash2 size={17} />
              清空标记
            </button>
          </div>
          {error && <p className="danger">{error}</p>}
        </Modal>
      )}
    </div>
  )
}
export function Review({ show, close }: { show: Show; close: () => void }) {
  const item = useLibrary().items[show.id]
  const [note, write] = useState(item?.note || ''),
    [rating, rate] = useState(item?.rating ?? 0)
  const [status, choose] = useState(item?.status ?? '未收藏'),
    [favorite, like] = useState(item?.favorite ?? false),
    [watched, watch] = useState(item?.watched ?? false)
  return (
    <Modal title={show.title} close={close}>
      <div className="row review">
        <button aria-pressed={watched} onClick={() => watch(!watched)}>
          <CheckCircle size={18} />
          看过
        </button>
        <button aria-pressed={favorite} onClick={() => like(!favorite)}>
          <Heart size={18} fill={favorite ? 'currentColor' : 'none'} />
          喜欢
        </button>
      </div>
      <label className="form-field">
        追番状态
        <Picker label="追番状态" value={status} onChange={choose} options={statuses.map(t => [t, t])} />
      </label>
      <div className="form-field">
        我的评分 · {rating || '未评分'}
        <div className="rating-picker">
          {Array.from({ length: 10 }, (_, i) => (
            <button aria-label={i + 1 + ' 分'} key={i} onClick={() => rate(rating === i + 1 ? 0 : i + 1)}>
              <Star fill={i < rating ? '#ffcb61' : 'none'} />
            </button>
          ))}
        </div>
      </div>
      <label className="form-field">
        短评
        <textarea
          placeholder="记下想重看的瞬间"
          maxLength={1000}
          value={note}
          onChange={(e) => write(e.target.value)}
        />
      </label>
      <button
        className="btn primary block"
        onClick={() => {
          if (mark(show, { note, rating, status, watched, favorite })) close()
        }}
      >
        保存
      </button>
    </Modal>
  )
}
export function History() {
  const history = watches(useLibrary())
  const [q, set] = useView('term', '')
  const filtered = history.filter((w) => w.show.title.toLowerCase().includes(q.toLowerCase()))
  const date = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium' })
  return (
    <div className="wrap narrow">
      <div className="page-title">
        <PageHeading>观看历史</PageHeading>
        <button
          className="subtle"
          disabled={!history.length}
          onClick={async () => {
            if (await confirmAction('删除所有观看历史与分集进度？', '清空历史')) removeHistory()
          }}
        >
          <Trash2 size={16} />
          清空历史
        </button>
      </div>
      {!!history.length && <SearchField q={q} onChange={set} placeholder="搜索历史" />}
      {!filtered.length && (
        <Empty title={q ? '没有匹配的历史' : '还没有观看记录'}>
          <a className="btn secondary" href="#/home">
            去发现
          </a>
        </Empty>
      )}
      {filtered.map((w, i) => (
        <section key={w.show.id}>
          {(!i || date.format(filtered[i - 1].at) !== date.format(w.at)) && (
            <h2 className="history-day">{date.format(w.at)}</h2>
          )}
          <div className="history-row">
            <a className="thumb" href={w.show.id > 0 ? href(w.show) : resumeLink(w)}>
              <Cover show={w.show} />
            </a>
            <div>
              <h3>
                <a href={w.show.id > 0 ? href(w.show) : resumeLink(w)}>{w.show.title}</a>
              </h3>
              <p>
                {w.entry.label} ·{' '}
                {w.complete ? '已看完' : prettyTime(w.seconds) + ' / ' + prettyTime(w.duration)}
              </p>
              <small>{w.entry.rule}</small>
            </div>
            <a className="icon" title="继续观看" href={resumeLink(w)}>
              <Play fill="currentColor" />
            </a>
            <button
              className="icon"
              aria-label={'删除 ' + w.show.title}
              onClick={async () => {
                if (await confirmAction('删除《' + w.show.title + '》的观看记录？', '删除记录')) removeHistory(w.show.id)
              }}
            >
              <X />
            </button>
          </div>
        </section>
      ))}
    </div>
  )
}
