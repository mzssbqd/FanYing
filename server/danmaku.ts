import type { DanSeries } from '../src/player/episode.ts'
import { index, normalize, shelf } from '../src/data/model.ts'
import { agent, cache, remote, ServiceError, type Params } from './metadata.ts'
import { limited } from './requests.ts'
import { bilibili } from './bilibili.ts'
import { iqiyi } from './iqiyi.ts'
import gamers from './gamer.json' with { type: 'json' }
import albums from './iqiyi.json' with { type: 'json' }
import media from './bilibili.json' with { type: 'json' }

export const publicSources = ['Bilibili', 'Gamer', 'Animeko', '爱奇艺']
const gamerAPI = 'https://api.gamer.com.tw/anime/v1/'
const terms = new Map<number, string[]>()
for (const row of [...media, ...gamers, ...albums, ...shelf.map(s => ({ bgm: s.id, titles: [s.title, s.alias, s.original] }))]) {
  const names = terms.get(row.bgm) ?? []
  for (const name of row.titles) if (!names.includes(name)) names.push(name)
  terms.set(row.bgm, names)
}

function id(n: unknown) {
  if (typeof n !== 'number' || !Number.isSafeInteger(n) || n < 1 || n > 9999999999)
    throw new ServiceError('弹幕编号无效')
  return n
}

async function search(q: string) {
  const word = normalize(q.trim().slice(0, 100))
  const found = await bilibili({ q })
  const bili = 'animes' in found ? found.animes.map(a => ({ ...a, source: 'Bilibili', animeTitle: a.animeTitle + ' · Bilibili' })) : []
  if (!word || /^md\d+$/.test(word)) return { animes: bili }
  const matches = new Map<number, string>()
  if (/^(?:bgm)?[1-9]\d{0,9}$/.test(word)) {
    const bgm = Number(word.replace(/^bgm/, ''))
    matches.set(bgm, index.get(bgm)?.title ?? terms.get(bgm)?.[0] ?? 'Bangumi')
  } else {
    for (const [bgm, names] of terms) {
      if (names.some(name => normalize(name).includes(word)))
        matches.set(bgm, index.get(bgm)?.title ?? names[0])
    }
  }
  const extra = [...matches].sort((a,b) => a[1].length - b[1].length).slice(0, 20).flatMap(([bgm, name]) => {
    const rows = [{ source: 'Animeko', animeId: bgm, animeTitle: name + ' · Animeko · bgm' + bgm }]
    if (albums.some(a => a.bgm === bgm)) rows.push({ source: '爱奇艺', animeId: bgm, animeTitle: name + ' · 爱奇艺' })
    for (const g of gamers.filter(g => g.bgm === bgm))
      rows.push({ source: 'Gamer', animeId: g.sn, animeTitle: name + ' · Gamer · sn' + g.sn })
    return rows
  })
  const all = [...bili, ...extra].sort((a,b) => a.animeTitle.split(' · ')[0].length - b.animeTitle.split(' · ')[0].length)
  return { animes: [...new Map(all.map(a => [a.source + a.animeId, a])).values()].slice(0, 60) }
}

type BgmEpisode = {
  id: number; subject_id: number; type: number; sort: number; ep?: number
  name: string; name_cn?: string; duration_seconds?: number
}
async function animeko(id: number, number: number, auto: boolean, load: typeof remote) {
  const pageSize = 100
  const offset = Math.floor((number - 1) / pageSize) * pageSize
  const page = (start: number) => cache('animeko:season:' + id + ':' + start, async () => {
    const res = await load('https://api.bgm.tv/v0/episodes?subject_id=' + id + '&type=0&limit=100&offset=' + start)
    if (!Array.isArray(res.data) || !Number.isSafeInteger(res.total))
      throw new ServiceError('Bangumi 分集信息无效', 502)
    const episodes = (res.data as BgmEpisode[])
      .filter(e => e.subject_id === id && e.type === 0 && Number.isSafeInteger(e.id) && e.id > 0 && Number.isFinite(e.sort))
      .map(e => {
        const seasonNumber = e.ep !== undefined && Number.isSafeInteger(e.ep) && e.ep > 0 ? e.ep : undefined
        const title = seasonNumber && seasonNumber !== e.sort
          ? '第 ' + seasonNumber + ' 集（总第 ' + e.sort + ' 集）' : '第 ' + e.sort + ' 集'
        return {
          episodeId: e.id, number: e.sort, seasonNumber, seconds: e.duration_seconds,
          episodeTitle: [title, e.name_cn || e.name].filter(Boolean).join(' · '),
        }
      })
    return { source: 'Animeko', episodes, total: res.total, pageSize }
  }) as Promise<DanSeries & { total: number }>
  let bangumi = await page(offset)
  // A sequel can start at an absolute number beyond the end of its own page list.
  if (auto && offset && !bangumi.episodes.length && bangumi.total > 0 && offset >= bangumi.total)
    bangumi = await page(0)
  if (!bangumi.episodes.length) throw new ServiceError('没有对应的 Bangumi 正片', 404)
  return { bangumi }
}

type GamerEpisode = { episode: string | number; videoSn: number }
function gamer(p: Params, load: typeof remote) {
  const auto = p.bgm !== undefined
  const key = id(auto ? p.bgm : p.series)
  const rows = gamers.filter(g => auto ? g.bgm === key : g.sn === key)
  if (!rows.length) return { errorMessage: '暂无动画疯条目' }
  const { acg, sn } = rows[0]
  if (auto && (rows.length !== 1 || gamers.some(g => g.bgm !== key && (g.sn === sn || g.acg === acg))))
    return { errorMessage: '动画疯合并了多个季度，请手动选集' }
  return cache('gamer:season:' + sn, async () => {
    const { data } = await load(gamerAPI + 'video.php?videoSn=' + sn)
    const main = data?.anime?.episodes?.[0]
    if (data?.anime?.acgSn !== acg || data.video?.videoSn !== sn || !Array.isArray(main))
      throw new ServiceError('动画疯分集与条目不匹配', 502)
    const episodes = (main as GamerEpisode[])
      .filter(e => Number.isSafeInteger(e.videoSn) && e.videoSn > 0 && /^[1-9]\d*$/.test(String(e.episode)))
      .map(e => ({ number: Number(e.episode), episodeId: e.videoSn, episodeTitle: '第 ' + e.episode + ' 集' }))
    if (!episodes.length) throw new ServiceError('没有对应的动画疯正片', 404)
    return { bangumi: { source: 'Gamer', episodes } }
  })
}

async function comments(source: 'Gamer' | 'Animeko', episode: number, send: typeof fetch) {
  const gamer = source === 'Gamer'
  const url = gamer ? gamerAPI + 'danmu.php?geo=TW%2CHK&videoSn=' + episode
    : 'https://api.animeko.org/v1/danmaku/' + episode
  const res = await send(url, { redirect: 'error', signal: AbortSignal.timeout(12000), headers: { 'user-agent': agent } })
  if (!res.ok) {
    await res.body?.cancel()
    throw new ServiceError(source + ' 弹幕请求失败（' + res.status + '）', 502)
  }
  const data = JSON.parse(await limited(res, 4 * 1024 * 1024))
  const rows = gamer ? data?.data?.danmu : data?.danmakuList
  if (!Array.isArray(rows)) throw new ServiceError(source + ' 弹幕格式无效', 502)
  const comments = []
  for (const row of rows) {
    const info = gamer ? row : row?.danmakuInfo
    if (typeof info?.text !== 'string' || !info.text.trim()) continue
    const raw = gamer ? info.time : info.playTime
    if (!Number.isFinite(raw) || raw < 0) continue
    const time = raw / (gamer ? 10 : 1000)
    const mode = gamer ? [1,5,4][info.position] : info.location === 'TOP' ? 5 : info.location === 'BOTTOM' ? 4 : 1
    const color = gamer && /^#[a-f0-9]{6}$/i.test(info.color) ? parseInt(info.color.slice(1), 16) : info.color
    const rgb = Number.isInteger(color) ? color & 0xffffff : 0xffffff
    comments.push({ p: [time, mode || 1, rgb, source].join(','), m: info.text.trim().slice(0, 300) })
  }
  if (rows.length && !comments.length) throw new ServiceError(source + ' 未能解析弹幕', 502)
  return { comments }
}

// Requests stay independent so a slow provider never blocks another one's first frame.
export async function publicDanmaku(p: Params, load = remote, send = fetch) {
  if (typeof p.q === 'string' && p.aggregate === true) return search(p.q)
  if (!p.source || p.source === 'Bilibili') return bilibili(p, load, send)
  if (p.source === '爱奇艺') return iqiyi(p, send)
  if (p.source !== 'Gamer' && p.source !== 'Animeko') throw new ServiceError('未知的弹幕来源')
  if (p.episode !== undefined) return comments(p.source, id(p.episode), send)
  if (p.source === 'Gamer') return gamer(p, load)
  return animeko(id(p.bgm ?? p.series), id(p.number ?? 1), p.bgm !== undefined, load)
}
