import { index, normalize } from '../src/data/model.ts'
import { cache, remote, ServiceError, type Params } from './metadata.ts'
import { limited } from './requests.ts'
import records from './bilibili.json' with { type: 'json' }

// A combined season may cover several Bangumi subjects. Leave these for manual selection.
const catalog = records.map(({ bgm, media, titles }) => {
  const show = index.get(bgm)
  const names = show ? [show.title, ...titles, show.alias] : titles
  return { bgm, media, title: names[0], terms: names.map(normalize) }
})

// These public multipart indexes are absent from the season catalog. Only accept
// the verified title, season and numbered parts, even if the uploader reorders them.
const multipart = [
  { bgm: 139408, bv: 'BV1DJdfY8Er5', title: '阿松', pattern: /^阿松 S1E(\d+)$/, count: 25 },
  { bgm: 50, bv: 'BV1wb411p7bx', title: '机动战士高达（1979）', pattern: /^(\d+)\./, count: 43 },
]

async function parts(entry: typeof multipart[number], load: typeof remote) {
  const { code, data } = await load('https://api.bilibili.com/x/web-interface/view?bvid=' + entry.bv)
  if (code !== 0 || data?.bvid !== entry.bv || !data?.title?.includes(entry.title) || !Array.isArray(data.pages))
    throw new ServiceError('Bilibili 分集索引不匹配', 502)
  const episodes = []
  for (const part of data.pages) {
    const number = Number(entry.pattern.exec(part.part)?.[1])
    if (!Number.isSafeInteger(number) || number < 1 || number > entry.count ||
      !Number.isSafeInteger(part.cid) || part.cid <= 0) continue
    episodes.push({ number, episodeId: part.cid, episodeTitle: part.part as string })
  }
  if (!episodes.length) throw new ServiceError('没有可匹配的正片分集', 404)
  return { bangumi: { source: 'Bilibili', episodes } }
}

function publicId(value: unknown) {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0)
    throw new ServiceError('弹幕编号无效')
  return value
}

function search(query: string) {
  const q = normalize(query.trim().slice(0, 100))
  const results = new Map<number, string>()
  if (q) {
    for (const row of catalog) {
      if (q === String(row.bgm) || row.terms.some((name) => name.includes(q)))
        results.set(row.media, row.title)
    }
  }
  // Allow a public Bilibili media number even for new titles not yet in the index.
  if (/^md[1-9]\d{0,9}$/.test(q)) results.set(Number(q.slice(2)), q)
  const animes = [...results].sort((a,b) => a[1].length - b[1].length).slice(0, 40)
    .map(([animeId, title]) => ({ animeId, animeTitle: title + ' · md' + animeId }))
  const videos = multipart.filter(entry => q && (entry.bv.toLowerCase() === q || String(entry.bgm) === q ||
    normalize(entry.title).includes(q) || normalize(index.get(entry.bgm)?.original ?? '').includes(q)))
    .map(entry => ({ animeId: entry.bv, animeTitle: entry.title + ' · ' + entry.bv }))
  return { animes: [...videos, ...animes] }
}

type Episode = { section_type: number; title: string; long_title?: string; cid: number; duration?: number }

async function season(media: number, load: typeof remote) {
  const base = 'https://api.bilibili.com/pgc/'
  const info = await load(base + 'review/user?media_id=' + media)
  const id = info.result?.media?.season_id
  if (info.code !== 0 || !Number.isSafeInteger(id) || id < 1)
    throw new ServiceError('Bilibili 暂未提供这部作品的分集信息', 502)
  const { code, result } = await load(base + 'view/web/season?season_id=' + id)
  if (code !== 0 || result?.media_id !== media || result.season_id !== id || !Array.isArray(result.episodes))
    throw new ServiceError('Bilibili 分集信息不匹配，请手动选择其他作品', 502)
  const episodes = (result.episodes as Episode[])
    .filter((ep) => ep.section_type === 0 && Number.isSafeInteger(ep.cid) && ep.cid > 0)
    .map((ep) => {
      const title = String(ep.title).trim()
      const digits = /^\d+$/.test(title)
      // Preserve gaps and distinguish preview clips and dubbed film editions.
      const number = digits ? Number(title) : /^(原版|正片|全片|原声版)$/.test(title) ? 1 : undefined
      return {
        episodeId: ep.cid, number,
        seconds: ep.duration && ep.duration > 0 ? ep.duration / 1000 : undefined,
        episodeTitle: [(digits ? '第 ' + title + ' 集' : title), ep.long_title].filter(Boolean).join(' · '),
      }
    })
  if (!episodes.length) throw new ServiceError('这部作品暂无可匹配的 Bilibili 正片', 404)
  return { bangumi: { source: 'Bilibili', episodes } }
}

async function comments(cid: number, send: typeof fetch) {
  const reply = await send('https://comment.bilibili.com/' + cid + '.xml', {
    redirect: 'error', signal: AbortSignal.timeout(14000),
  })
  if (!reply.ok) {
    await reply.body?.cancel()
    throw new ServiceError('Bilibili 弹幕请求失败（' + reply.status + '）', 502)
  }
  const xml = await limited(reply, 3 * 1024 * 1024)
  if (!xml.includes('<chatid>' + cid + '</chatid>') || /<!DOCTYPE/i.test(xml))
    throw new ServiceError('Bilibili 未返回对应分集的弹幕', 502)
  // Keep time, mode, size and color. Drop sender hashes, row IDs and timestamps.
  return { xml: xml.replace(/<d p="([^",]+,[^",]+,[^",]+,[^",]+),[^"]*"/g, '<d p="$1"') }
}

export async function bilibili(p: Params, load = remote, send = fetch) {
  if (typeof p.q === 'string') return search(p.q)
  if (p.episode !== undefined) return comments(publicId(p.episode), send)
  const video = multipart.find(entry => entry.bgm === p.bgm || entry.bv === p.series)
  if (video) return cache('bilibili:parts:' + video.bv, () => parts(video, load)) as ReturnType<typeof parts>
  let media: number
  if (p.bgm !== undefined) {
    const bgm = publicId(p.bgm)
    const rows = catalog.filter((row) => row.bgm === bgm)
    if (!rows.length) return { errorMessage: '暂无对应的 Bilibili 条目，可手动搜索片名或输入 md 号。' }
    media = rows[0].media
    if (rows.length !== 1 || catalog.some((row) => row.media === media && row.bgm !== bgm))
      return { errorMessage: '这部作品有多个对应条目，请手动选择作品和集数。' }
  } else media = publicId(p.series)
  return cache('bilibili:season:' + media, () => season(media, load)) as ReturnType<typeof season>
}
