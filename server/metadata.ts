import { ruleURL } from '../src/rules/repository.ts'
import type { Show } from '../src/data/model.ts'

export const agent = 'mzssbqd/FanYing/0.3.0'
const api = 'https://api.bgm.tv/v0'
const next = 'https://next.bgm.tv/p1'
const mirror = 'https://api.kazumi.fyi/kazumi/v1'
const store = new Map<string, { until: number; data: Promise<unknown> }>()
export function cache(key: string, fn: () => Promise<unknown>, ms = 5 * 60 * 1000) {
  const hit = store.get(key)
  if (hit && hit.until > Date.now()) return hit.data
  if (store.size >= 120) store.delete(store.keys().next().value!)
  const data = fn().catch((e) => {
    store.delete(key)
    throw e
  })
  store.set(key, { until: Date.now() + ms, data })
  return data
}
export class ServiceError extends Error {
  status: number
  constructor(message: string, status = 400) {
    super(message)
    this.status = status
  }
}
export function localProxy(input?: string) {
  if (!input) return undefined
  const url = new URL(input)
  if (
    url.protocol !== 'http:' ||
    !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.pathname !== '/'
  )
    throw Error('KAZUMI_HTTP_PROXY 只接受本机 HTTP 代理地址')
  return url.href
}
export async function remote(url: string, options: RequestInit = {}) {
  const r = await fetch(url, {
    ...options,
    headers: { 'user-agent': agent, ...options.headers },
    signal: options.signal ? AbortSignal.any([options.signal, AbortSignal.timeout(14000)]) : AbortSignal.timeout(14000),
    // Workers support manual redirects. Reject 3xx before forwarding any credentials.
    redirect: 'manual',
  })
  if (!r.ok) {
    await r.body?.cancel()
    throw new ServiceError(
      new URL(url).hostname + ' 返回 ' + r.status + (r.status === 429 ? '，请稍后重试' : ''),
      502,
    )
  }
  if (r.status === 204) return {}
  return r.json()
}
function id(n: unknown) {
  if (!/^[1-9]\d{0,9}$/.test(String(n))) throw new ServiceError('作品或剧集编号无效')
  return Number(n)
}
const num = (n: unknown, max = 10000) => Math.max(0, Math.min(Math.trunc(Number(n) || 0), max))
type Bgm = {
  id: number
  name: string
  nameCN?: string
  name_cn?: string
  images?: { large?: string; common?: string }
  type?: number
  nsfw?: boolean
  rating?: { score: number; rank?: number; total: number; count?: Record<number, number> }
  rank?: number
  metaTags?: string[]
  tags?: { name: string }[]
  date?: string
  airtime?: { date: string }
  platform?: string | { type: string }
  total_episodes?: number
  eps?: number
  summary?: string
  infobox?: { key: string; value: unknown }[]
}
export function show(s: Bgm, detail = false): Show {
  const rating = s.rating
  const names = detail && Array.isArray(s.infobox) && s.infobox.find(row => row?.key === '别名')?.value
  const aliases = Array.isArray(names)
    ? names.map(row => textParam(row?.v)).filter(Boolean).slice(0, 20)
    : []
  return {
    id: s.id,
    title: s.name_cn || s.nameCN || s.name,
    original: s.name || '',
    cover: (detail ? s.images?.large : s.images?.common) || s.images?.large || '',
    score: rating?.score,
    rank: s.rank || rating?.rank,
    votes: rating?.total,
    tags: (s.tags?.map((t) => t.name) ?? s.metaTags ?? [])
      .filter((t) => !['日本', 'TV', 'WEB', '剧场版'].includes(t))
      .slice(0, detail ? 14 : 4),
    date: s.date || s.airtime?.date || '',
    kind: typeof s.platform === 'string' ? s.platform : s.platform?.type || '',
    eps: s.eps || s.total_episodes || 0,
    ...(aliases.length && { aliases }),
    ...(detail && { summary: s.summary, counts: rating?.count ? Object.values(rating.count) : [] }),
  }
}
function many(rows: (Bgm | { subject: Bgm })[], detail = false) {
  return rows
    .map((x) => ('subject' in x ? x.subject : x))
    .filter((s) => s?.id && !s.nsfw && (!s.type || s.type === 2))
    .map((s) => show(s, detail))
}
// Recommendations need summaries and more tags than compact search cards.
export async function discover(load: typeof remote, keyword: string, sort: 'heat' | 'score' | 'rank' | 'match',
  filters: Record<string, string[]>, offset = 0) {
  const result = await load(api + '/search/subjects?limit=20&offset=' + offset, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ keyword, sort, filter: { ...filters, type: [2], nsfw: false } }),
  })
  return many(result.data, true).filter(s => Number.isSafeInteger(s.id) && s.id > 0 && s.title)
}
function textParam(s: unknown, max = 100) {
  return typeof s === 'string' ? s.trim().slice(0, max) : ''
}
export type Params = Record<string, unknown>
export type DanmakuConfig = { DANDANAPI_APPID?: string; DANDANAPI_KEY?: string }

export async function metadata(action: string, p: Params, config: DanmakuConfig = {}, load = remote) {
  const offset = num(p.offset)
  const limit = num(p.limit, 100) || 24
  const page = '?limit=' + limit + '&offset=' + offset
  switch (action) {
    case 'trending': {
      const url = p.mirror
        ? mirror + '/popular/subjects' + page
        : next + '/trending/subjects' + page + '&type=2'
      return many((await load(url)).data)
    }
    case 'calendar': {
      const season = String(p.season ?? '')
      let path = next + '/calendar'
      if (season) {
        if (!/^(19|20)\d{2}-(01|04|07|10)$/.test(season)) throw new ServiceError('季度格式不正确')
        const [y, m] = season.split('-').map(Number)
        path =
          mirror +
          '/calendar/season?start=' +
          season +
          '-01&end=' +
          new Date(Date.UTC(y, m + 2, 1)).toISOString().slice(0, 10)
      }
      const data = await load(path)
      return Array.from({ length: 7 }, (_, i) => many(data[String(i + 1)] || []))
    }
    case 'search': {
      const sort = ['heat', 'rank', 'score', 'match'].includes(String(p.sort)) ? p.sort : 'heat'
      const filter: Params = {
        type: [2],
        nsfw: false,
        rank: [
          num(p.minRank) ? '>=' + num(p.minRank, 99999) : sort === 'rank' ? '>0' : '>=0',
          '<=' + (num(p.maxRank, 99999) || 99999),
        ],
      }
      if (Array.isArray(p.tags))
        filter.tag = p.tags
          .map((t) => textParam(t, 32))
          .filter(Boolean)
          .slice(0, 8)
      if (num(p.year)) {
        const y = num(p.year, 2100)
        filter.air_date = ['>=' + y + '-01-01', '<' + (y + 1) + '-01-01']
      }
      if (num(p.minScore) || num(p.maxScore))
        filter.rating = ['>=' + num(p.minScore, 10), '<=' + (num(p.maxScore, 10) || 10)]
      if (p.day) filter.air_weekday = [num(p.day, 7)]
      const r = await load(api + '/search/subjects' + page, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ keyword: textParam(p.q), sort, filter }),
      })
      return { total: r.total, items: many(r.data) }
    }
    case 'detail':
      return show(await load(api + '/subjects/' + id(p.id)), true)
    case 'episodes':
      return load(api + '/episodes' + page + '&subject_id=' + id(p.id) + '&type=' + num(p.type, 6))
    case 'relations': {
      const data = await load(api + '/subjects/' + id(p.id) + '/subjects')
      return data
        .filter((s: Bgm) => s.type === 2 && !s.nsfw)
        .map((s: Bgm & { relation: string }) => ({ ...show(s), relation: s.relation }))
    }
    case 'characters':
      return load(api + '/subjects/' + id(p.id) + '/characters')
    case 'staff':
      return load(api + '/subjects/' + id(p.id) + '/persons')
    case 'comments':
      return load(next + '/subjects/' + id(p.id) + '/comments' + page)
    case 'episode-comments':
      return load(next + '/episodes/' + id(p.id) + '/comments' + page)
    case 'character':
      return load(next + '/characters/' + id(p.id))
    case 'character-comments':
      return load(next + '/characters/' + id(p.id) + '/comments' + page)
    case 'catalog':
    case 'plugin': {
      const url = ruleURL(action, p)
      if (!url) throw new ServiceError('规则名无效')
      return load(url)
    }
    case 'danmaku': {
      const app = config.DANDANAPI_APPID,
        secret = config.DANDANAPI_KEY
      if (!app || !secret) throw new ServiceError('未配置弹弹play 凭据，可导入 XML 或 JSON 弹幕', 503)
      const path =
        '/api/v2/' +
        (p.q
          ? 'search/episodes'
          : p.bgm
            ? 'bangumi/bgmtv/' + id(p.bgm)
            : p.series
              ? 'bangumi/' + id(p.series)
              : 'comment/' + id(p.episode))
      const query = p.q
        ? '?anime=' + encodeURIComponent(textParam(p.q)) + '&v2=true'
        : p.episode
          ? '?withRelated=true&chConvert=' + num(p.convert, 2)
          : ''
      const stamp = String(Math.floor(Date.now() / 1000))
      const signature = await crypto.subtle.digest(
        'SHA-256',
        new TextEncoder().encode(app + stamp + path + secret),
      )
      return remote('https://api.dandanplay.net' + path + query, {
        headers: {
          'X-Auth': '1',
          'X-AppId': app,
          'X-Timestamp': stamp,
          'X-Signature': btoa(String.fromCharCode(...new Uint8Array(signature))),
        },
      })
    }
    case 'releases': {
      const r = await load('https://api.github.com/repos/Predidit/Kazumi/releases/latest')
      return { version: r.tag_name, link: r.html_url }
    }
    default:
      throw new ServiceError('未知接口', 404)
  }
}
export async function bgmSync(p: Params, send = remote) {
  const token = textParam(p.token, 512)
  if (!token) throw new ServiceError('缺少 Bangumi 个人令牌')
  const headers = { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }
  if (p.operation === 'push') {
    if (!Number.isInteger(p.type) || Number(p.type) < 1 || Number(p.type) > 5)
      throw new ServiceError('无效的收藏状态')
    return send(api + '/users/-/collections/' + id(p.id), {
      method: 'POST',
      headers,
      body: JSON.stringify({ type: p.type, ...(p.rate ? { rate: num(p.rate, 10) } : {}) }),
    })
  }
  const me = await send(api + '/me', { headers })
  const data = await send(
    api +
      '/users/' +
      encodeURIComponent(me.username) +
      '/collections?subject_type=2&limit=50&offset=' +
      num(p.offset, 100000),
    { headers },
  )
  return {
    name: me.nickname,
    total: data.total,
    items: data.data
      .filter((i: { subject?: Bgm }) => i.subject)
      .map((i: { subject: Bgm; type: number; rate: number; updated_at: string }) => ({
        show: show(i.subject),
        type: i.type,
        rate: i.rate,
        at: Date.parse(i.updated_at),
      })),
  }
}
