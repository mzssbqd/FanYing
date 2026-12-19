import { Picker } from './picker.tsx'
import { siteName, siteTitle } from '../data/brand.ts'
import { useEffect, useState } from 'react'
import {
  ArrowUpRight,
  Check,
  CirclePlay,
  MessageSquare,
  NotebookPen,
  Play,
  Share2,
  Star,
} from 'lucide-react'
import { mainEpisodeIndex } from '../player/episode.ts'
import { cloud } from '../data/prefs.ts'
import { useView } from '../data/navigation.ts'
import { episodeKinds, films, index, onlineLinks, type Show } from '../data/model.ts'
import { message, useData } from '../data/request.ts'
import { notify, useLibrary, usePrefs, watches } from '../data/store.ts'
import {
  Back,
  Collect,
  Cover,
  Empty,
  Favorite,
  Load,
  Modal,
  Poster,
  Rail,
  resumeLink,
  Tabs,
} from './shared.tsx'
import { BBCode } from './bbcode.tsx'
import { Review, Watched } from './collection.tsx'
import './detail.css'

type Comment = {
  id: number
  user: { nickname: string; avatar?: { small?: string } }
  content?: string
  comment?: string
  rate?: number
  createdAt?: number
  updatedAt?: number
  replies?: Comment[]
}
function Reply({ item: c }: { item: Comment }) {
  const time = c.createdAt || c.updatedAt
  return (
    <div className="reply">
      {c.user?.avatar?.small && <img loading="lazy" src={c.user.avatar.small} alt="" />}
      <div>
        <div className="row">
          <b>{c.user?.nickname || '匿名'}</b>
          {!!c.rate && (
            <small>
              <Star size={13} /> {c.rate}
            </small>
          )}
          {time && <time>{new Date(time * 1000).toLocaleDateString()}</time>}
        </div>
        <p>
          <BBCode content={c.content || c.comment || ''} />
        </p>
        {!!c.replies?.length && (
          <details>
            <summary>查看 {c.replies.length} 条回复</summary>
            {c.replies.map((x) => (
              <Reply key={x.id} item={x} />
            ))}
          </details>
        )}
      </div>
    </div>
  )
}
export function Comments({ id, action = 'comments' }: { id: number; action?: string }) {
  const [offset, set] = useState(0)
  const req = useData<Comment[] | { total: number; data: Comment[] }>(action, { id, offset, limit: 20 })
  if (cloud && req.error) {
    const path =
      action === 'episode-comments'
        ? 'ep/' + id
        : action === 'character-comments'
          ? 'character/' + id
          : 'subject/' + id + '/comments'
    return (
      <Empty title="暂时无法加载站内评论">
        <p className="hint" role="alert">
          {req.error}
        </p>
        <button className="link" onClick={req.retry}>
          重试
        </button>
        {' · '}
        <a className="link" href={'https://bgm.tv/' + path} target="_blank" rel="noopener noreferrer">
          在 Bangumi 查看评论 <ArrowUpRight size={14} />
        </a>
      </Empty>
    )
  }
  const arr = Array.isArray(req.data) ? req.data : req.data?.data
  return (
    <Load {...req}>
      {arr?.length ? arr.map((c) => <Reply item={c} key={c.id} />) : <Empty title="暂时没有评论" />}
      {!Array.isArray(req.data) && req.data && req.data.total > 20 && (
        <div className="paginator">
          <button disabled={!offset} onClick={() => set(offset - 20)}>
            上一页
          </button>
          {offset / 20 + 1} / {Math.ceil(req.data.total / 20)}
          <button disabled={offset + 20 >= req.data.total} onClick={() => set(offset + 20)}>
            下一页
          </button>
        </div>
      )}
    </Load>
  )
}
export interface Ep {
  id: number
  name: string
  name_cn: string
  airdate: string
  sort: number
  duration: string
  desc: string
  comment: number
}
function Episodes({ id }: { id: number }) {
  const [type, set] = useView('epType', 0),
    [offset, start] = useView('epOffset', 0),
    [focus, inspect] = useState<Ep>()
  const req = useData<{ data: Ep[]; total: number }>('episodes', { id, type, offset, limit: 50 })
  const seen = new Set(watches(useLibrary(), false)
    .filter(w => w.show.id === id && w.complete)
    .map(w => mainEpisodeIndex(w.entry)))
  return (
    <>
      <div className="row space ep-filters">
        <Picker label="剧集类型" value={type} options={episodeKinds.map((name, i) => [i, name])}
          onChange={value => { set(value); start(0) }} />
        {!!req.data && req.data.total > 50 && (
          <Picker label="分集范围" value={offset} onChange={start}
            options={Array.from({ length: Math.ceil(req.data.total / 50) }, (_, i) =>
              [i * 50, (i * 50 + 1) + ' – ' + Math.min(i * 50 + 50, req.data!.total)] as const)} />
        )}
      </div>
      <Load {...req}>
        {!req.data?.data?.length ? (
          <Empty title="暂无这一类剧集" />
        ) : (
          req.data.data.map((e, i) => (
            <div className="episode-row" key={e.id}>
              <a href={'#/play/' + id + '?ep=' + (offset + i) + '&type=' + type + '&episodeId=' + e.id +
                (type ? '&sort=' + e.sort : '')}>
                <small>{String(e.sort).padStart(2, '0')}</small>
                <div>
                  <h3>
                    {e.name_cn || e.name || '第 ' + e.sort + ' 集'}
                    {!type && seen.has(offset + i) && <Check size={16} />}
                  </h3>
                  <p>
                    {e.airdate}　{e.duration}
                  </p>
                </div>
                <CirclePlay size={22} />
              </a>
              <button aria-label={'第 ' + e.sort + ' 集讨论'} className="subtle" onClick={() => inspect(e)}>
                <MessageSquare size={16} />
                {e.comment}
              </button>
            </div>
          ))
        )}
      </Load>
      {focus && (
        <Modal title={focus.name_cn || focus.name || '分集讨论'} close={() => inspect(undefined)} large>
          <p className="prose">{focus.desc}</p>
          <Comments id={focus.id} action="episode-comments" />
        </Modal>
      )}
    </>
  )
}
type Person = {
  id: number
  name: string
  nameCN?: string
  summary?: string
  relation: string
  images?: { medium?: string; small?: string }
  actors?: { name: string }[]
}
function Character({ person, close }: { person: Person; close: () => void }) {
  const req = useData<Person>('character', { id: person.id })
  return (
    <Modal title={req.data?.nameCN || person.name} close={close} large>
      <div className="character">
        <img src={person.images?.medium || person.images?.small} alt="" />
        <p className="prose">{req.data?.summary || person.summary || req.error}</p>
      </div>
      <h3>角色讨论</h3>
      <Comments id={person.id} action="character-comments" />
    </Modal>
  )
}
function People({ id, staff = false }: { id: number; staff?: boolean }) {
  const req = useData<Person[]>(staff ? 'staff' : 'characters', { id })
  const [focus, inspect] = useState<Person>()
  return (
    <Load {...req}>
      {!req.data?.length ? (
        <Empty title="暂无资料" />
      ) : (
        <div className="people">
          {req.data.map((p, i) => {
            const info = (
              <>
                {p.images?.medium ? (
                  <img src={p.images.medium} loading="lazy" alt="" />
                ) : (
                  <span className="initial">{p.name[0]}</span>
                )}
                <div>
                  <h3>{p.name}</h3>
                  <p>{[p.relation, p.actors?.[0]?.name].filter(Boolean).join(' · ')}</p>
                </div>
              </>
            )
            return staff ? (
              <a
                key={i}
                className="person"
                href={'https://bgm.tv/person/' + p.id}
                target="_blank"
                rel="noreferrer"
              >
                {info}
              </a>
            ) : (
              <button className="person" key={i} onClick={() => inspect(p)}>
                {info}
              </button>
            )
          })}
        </div>
      )}
      {focus && <Character person={focus} close={() => inspect(undefined)} />}
    </Load>
  )
}
export function Providers({ id }: { id: number }) {
  const providers = Object.entries(index.get(id)?.links ?? {}).filter(([k]) => onlineLinks[k])
  return !providers.length ? null : (
    <div className="providers">
      <span>平台入口</span>
      {providers.map(([k, key]) => (
        <a key={k} href={onlineLinks[k][1] + encodeURIComponent(key)} target="_blank" rel="noreferrer">
          {onlineLinks[k][0]} <ArrowUpRight size={14} />
        </a>
      ))}
    </div>
  )
}
function Related({ id }: { id: number }) {
  const req = useData<(Show & { relation: string })[]>('relations', { id })
  if (!req.data?.length) return <Load {...req} />
  return (
    <Rail title="关联作品">
      {req.data.map((s, i) => (
        <Poster key={s.id + '-' + i} show={s} caption={s.relation} />
      ))}
    </Rail>
  )
}
function Rating({ show: s }: { show: Show }) {
  if (!s.score) return null
  return (
    <div className="rating">
      <b>{s.score.toFixed(1)}</b>
      <div>
        {s.rank ? '#' + s.rank : 'Bangumi'}
        <p>{s.votes ? s.votes + ' 人评分' : '评分'}</p>
      </div>
      {!!s.counts && (
        <div className="rating-bars">
          {s.counts.map((v, i) => (
            <i
              key={i}
              style={{ height: Math.max(2, (100 * v) / Math.max(1, ...s.counts!)) + '%' }}
              title={i + 1 + ' 分 · ' + v + ' 人'}
            />
          ))}
        </div>
      )}
    </div>
  )
}
export function Detail({ id }: { id: number }) {
  const req = useData<Show>('detail', { id })
  const lib = useLibrary(),
    prefs = usePrefs()
  const local = index.get(id) || lib.items[id]?.show
  const s = req.data || local,
    film = films.find((f) => f.id === id)
  const [review, edit] = useState(false)
  const [tab, set] = useView('details', '介绍')
  const recent = prefs.privateMode ? undefined : watches(lib).find((w) => w.show.id === id && !w.complete)
  useEffect(() => {
    if (s) document.title = s.title + ' · ' + siteName
    return () => {
      document.title = siteTitle
    }
  }, [s])
  if (!s)
    return (
      <div className="wrap">
        <Back />
        <Load {...req} />
      </div>
    )
  async function share() {
    const data = { title: s!.title, text: s!.title, url: 'https://bgm.tv/subject/' + s!.id }
    try {
      if (navigator.share) await navigator.share(data)
      else {
        await navigator.clipboard.writeText(data.url)
        notify('作品链接已复制')
      }
    } catch (e) {
      if ((e as Error).name !== 'AbortError') notify(message(e))
    }
  }
  return (
    <div className="wrap detail">
      <div className="row space detail-nav">
        <Back />
        <button className="icon" aria-label="分享作品" onClick={share}>
          <Share2 />
        </button>
      </div>
      <article className="profile">
        <div className="thumb">
          <Cover show={s} priority />
        </div>
        <div className="profile-text">
          <h1>{s.title}</h1>
          <p className="original">{s.original !== s.title ? s.original : film?.jp}</p>
          <p className="byline">
            {[s.date, s.kind, s.eps > 1 ? s.eps + ' 集' : ''].filter(Boolean).join('　')}
          </p>
          {prefs.ratings && <Rating show={s} />}
        </div>
        <div className="profile-actions">
          <a className="btn primary" href={recent ? resumeLink(recent) : '#/play/' + id}>
            <Play fill="currentColor" />
            {recent ? '继续观看' : '播放'}
          </a>
          <Collect show={s} />
          <Watched show={s} />
          <Favorite show={s} />
          <button className="icon" title="评分与短评" aria-label="评分与短评" onClick={() => edit(true)}>
            <NotebookPen />
          </button>
        </div>
        <div className="tags">
          {s.tags.slice(0, 8).map((t) => (
            <a key={t} href={'#/search?tag=' + encodeURIComponent(t)}>
              #{t}
            </a>
          ))}
        </div>
      </article>
      <div className="detail-tabs">
        <Tabs label="作品资料" value={tab} change={set} values={['介绍', '剧集', '角色', '制作', '短评']} />
      </div>
      <section className="tab-body">
        {tab === '介绍' && (
          <>
            {req.error && <Load {...req} />}
            <p className="prose">{s.summary || film?.line || (req.loading ? '正在加载…' : '暂无简介')}</p>
            <Providers id={id} />
            {lib.items[id]?.note || lib.items[id]?.rating ? (
              <button className="note" onClick={() => edit(true)}>
                我的短评　{lib.items[id].rating || '–'} 分<p>{lib.items[id].note}</p>
              </button>
            ) : null}
            <Related id={id} />
          </>
        )}
        {tab === '剧集' && <Episodes id={id} />}
        {tab === '角色' && <People id={id} />}
        {tab === '制作' && <People id={id} staff />}
        {tab === '短评' && <Comments id={id} />}
      </section>
      {review && <Review show={s} close={() => edit(false)} />}
    </div>
  )
}
