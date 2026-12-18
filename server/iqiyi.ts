import { inflateSync } from 'node:zlib'
import { agent, cache, ServiceError, type Params } from './metadata.ts'
import { limited } from './requests.ts'
import records from './iqiyi.json' with { type: 'json' }

const api = 'https://pcw-api.iqiyi.com/'
const pageSize = 50
const albumBySubject = new Map(records.map(r => [r.bgm, r.album]))
const valid = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n > 0

function requests(send: typeof fetch) {
  const deadline = AbortSignal.timeout(16000)
  async function get(url: string) {
    deadline.throwIfAborted()
    const res = await send(url, {
      headers: { 'user-agent': agent }, redirect: 'error',
      signal: AbortSignal.any([deadline, AbortSignal.timeout(8000)]),
    })
    if (!res.ok) {
      await res.body?.cancel()
      throw new ServiceError('爱奇艺请求失败（' + res.status + '）', 502)
    }
    return res
  }
  return { get, json: async (url: string) => JSON.parse(await limited(await get(url), 1024 * 1024)) }
}

type Episode = { tvId: number; order: number; effective: boolean; contentType: number; name: string; subtitle?: string }
async function season(album: string, page: number, send: typeof fetch) {
  const { json } = requests(send)
  const info = await json('https://pcw-api.iq.com/api/decode/' + album + '?platformId=3&modeCode=intl&langCode=sg')
  if (info.code !== '0' || !valid(info.data)) throw new ServiceError('爱奇艺专辑编号无效', 502)
  const { code, data } = await json(api + 'albums/album/avlistinfo?aid=' + info.data + '&page=' + page + '&size=' + pageSize)
  if (code !== 'A00000' || Number(data?.albumId) !== info.data || !Array.isArray(data.epsodelist))
    throw new ServiceError('爱奇艺分集与条目不匹配', 502)
  // The service spells the main list "epsodelist". Previews have separate lists.
  const episodes = (data.epsodelist as Episode[])
    .filter(e => e.contentType === 1 && e.effective === true && valid(e.tvId) && valid(e.order))
    .map(e => ({ episodeId: e.tvId, number: e.order, episodeTitle: [e.name, e.subtitle].filter(Boolean).join(' · ') }))
  if (!episodes.length) throw new ServiceError('没有对应的爱奇艺正片', 404)
  const total = Number(data.total)
  return { bangumi: { source: '爱奇艺', episodes, pageSize, total: valid(total) ? total : undefined } }
}

const entities: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }
async function segment(res: Response, limit: number) {
  const reader = res.body?.getReader()
  if (!reader) throw new ServiceError('爱奇艺弹幕分片为空', 502)
  const chunks: Uint8Array[] = []
  let length = 0
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    length += value.length
    if (length > 1024 * 1024) {
      await reader.cancel()
      throw new ServiceError('爱奇艺弹幕分片过大', 413)
    }
    chunks.push(value)
  }
  const xml = inflateSync(Buffer.concat(chunks), { maxOutputLength: 4 * 1024 * 1024 }).toString('utf8')
  if (!xml.includes('<code>A00000</code>') || !xml.includes('</danmu>') || /<!DOCTYPE/i.test(xml))
    throw new ServiceError('爱奇艺弹幕格式无效', 502)
  const rows = xml.split('<bulletInfo>').slice(1)
  const comments = []
  const count = Math.min(limit, rows.length)
  // Spread the response budget across all five-minute windows, including the ending.
  for (let i = 0; i < count; i++) {
    const row = rows[Math.floor(i * rows.length / count)]
    const time = Number(/<showTime>(\d+(?:\.\d+)?)<\/showTime>/.exec(row)?.[1])
    const color = /<color>([\da-f]{6})<\/color>/i.exec(row)?.[1]
    const text = /<content>([^<]+)<\/content>/.exec(row)?.[1].trim()
    if (!text || !Number.isFinite(time)) continue
    // Detach the short string so it cannot keep a multi-megabyte XML buffer alive.
    const m = Buffer.from(text.slice(0, 300)).toString().replace(/&(amp|lt|gt|quot|apos);/g, (_, key) => entities[key])
    comments.push({ p: [time, 1, color ? parseInt(color, 16) : 0xffffff, '爱奇艺'].join(','), m })
  }
  if (rows.length && !comments.length) throw new ServiceError('爱奇艺未能解析弹幕', 502)
  return comments
}

async function comments(tvId: number, send: typeof fetch) {
  const { get, json } = requests(send)
  const { code, data } = await json(api + 'video/video/baseinfo/' + tvId)
  if (code !== 'A00000' || data?.tvId !== tvId || !valid(data.durationSec))
    throw new ServiceError('爱奇艺分集信息无效', 502)
  if (data.displayBarrage === false) throw new ServiceError('本集未开放爱奇艺弹幕', 404)
  const digits = String(tvId).padStart(4, '0')
  const base = 'https://cmts.iqiyi.com/bullet/' + digits.slice(-4, -2) + '/' + digits.slice(-2) + '/' + tvId + '_300_'
  const total = Math.ceil(data.durationSec / 300)
  const count = Math.min(total, 30)
  const parts = []
  for (let start = 1; start <= count; start += 3) {
    const pages = Array.from({ length: Math.min(3, count - start + 1) }, (_, i) => start + i)
    const batch = await Promise.allSettled(pages.map(async page =>
      segment(await get(base + page + '.z'), Math.floor(10000 / count))))
    for (const result of batch) if (result.status === 'fulfilled') parts.push(result.value)
  }
  if (!parts.length) throw new ServiceError('爱奇艺弹幕分片均未能加载', 502)
  const warning = parts.length < total ? '爱奇艺弹幕仅加载了 ' + parts.length + '/' + total + ' 个分片' : undefined
  return { comments: parts.flat(), warning }
}

export async function iqiyi(p: Params, send = fetch) {
  if (p.episode !== undefined) {
    if (!valid(p.episode)) throw new ServiceError('爱奇艺弹幕编号无效')
    return comments(p.episode, send)
  }
  const bgm = p.bgm ?? p.series
  const number = p.number ?? 1
  if (!valid(bgm) || !valid(number) || number > 100000) throw new ServiceError('爱奇艺分集编号无效')
  const album = albumBySubject.get(bgm)
  if (!album) return { errorMessage: '暂无唯一对应的爱奇艺专辑' }
  const page = Math.ceil(number / pageSize)
  return cache('iqiyi:season:' + album + ':' + page, () => season(album, page, send)) as ReturnType<typeof season>
}
