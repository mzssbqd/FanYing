import { agent, discover, remote } from './metadata.ts'
import { dayMs, dayNumber, mazeRoot, sections, stills, type Feature } from '../src/data/daily.ts'
import type { Show } from '../src/data/model.ts'

type Keys = { TMDB_READ_TOKEN?: string; FANART_API_KEY?: string }
type Link = { bgm_id: string; tmdb_id?: string; tvdb_id?: string }
type Art = { width: number; height: number; url: string; file_path: string; iso_639_1: string | null;
  vote_count: number; vote_average: number; likes: string; lang: string }
const hd = (a: Art) => a.width >= 1920 && a.height >= 1080 && Math.abs(a.width / a.height - 16 / 9) < 0.03
const numeric = (s?: string) => s && /^\d{1,10}$/.test(s)
const mapping = 'https://rhilip.github.io/BangumiExtLinker/data/anime_map.json'

// Series backdrops with embedded titles, incompatible crops or unrelated artwork.
const excluded = new Set([1607751, 1275376, 1007660, 549570, 1299240, 565405, 1330673, 590823, 965532, 1232123, 854076, 570210, 1090279])
async function maze(id: string, signal: AbortSignal) {
  const root = 'https://api.tvmaze.com'
  const response = await fetch(root + '/lookup/shows?thetvdb=' + id, {
    signal, redirect: 'manual', headers: { 'user-agent': agent },
  })
  if (response.status === 404) return
  const path = new URL(response.headers.get('location') || '/', root)
  let series
  if (response.ok) series = await response.json()
  else if (path.origin === root && /^\/shows\/\d+$/.test(path.pathname))
    series = await remote(root + path.pathname, { signal })
  else throw Error('TVmaze lookup failed')
  if (String(series.externals?.thetvdb) !== id || series.type !== 'Animation' || !numeric(String(series.id))) return
  const images = await remote(root + '/shows/' + series.id + '/images', { signal })
  const image = images.find((i: { type: string; resolutions: { original: Art } }) =>
    i.type === 'background' && hd(i.resolutions.original) &&
    !excluded.has(Number(i.resolutions.original.url.match(/\/(\d+)\.jpg$/)?.[1])))?.resolutions.original.url
  if (image?.startsWith(mazeRoot)) return image as string
}

export async function artwork(link: Link, keys: Keys, signal: AbortSignal, get = remote) {
  const match = /^(tv|movie)\/(\d+)(?:\/season\/\d+)?$/.exec(link.tmdb_id || '')
  if (match && keys.TMDB_READ_TOKEN) {
    const url = 'https://api.themoviedb.org/3/' + match[1] + '/' + match[2] + '/images?include_image_language=null'
    try {
      const { backdrops } = await get(url, { signal, headers: { Authorization: 'Bearer ' + keys.TMDB_READ_TOKEN } })
      const quality = (a: Art) => a.vote_average * a.vote_count / (a.vote_count + 3)
      const best = (backdrops as Art[]).filter(a => hd(a) && a.iso_639_1 === null && /^\/[a-zA-Z0-9]+\.jpg$/.test(a.file_path))
        .sort((a, b) => quality(b) - quality(a))[0]
      if (best) return 'https://image.tmdb.org/t/p/original' + best.file_path
    } catch { signal.throwIfAborted(); console.warn('每日精选 · TMDB 查询失败') }
  }
  const movie = match?.[1] === 'movie'
  const id = movie ? match[2] : link.tvdb_id
  if (numeric(id) && keys.FANART_API_KEY) {
    try {
      const url = 'https://webservice.fanart.tv/v3.2/' + (movie ? 'movies/' : 'tv/') + id
      const response = await get(url, { signal, headers: { 'api-key': keys.FANART_API_KEY } })
      const images: Art[] = response[movie ? 'moviebackground' : 'showbackground'] || []
      const best = images.filter(a => hd(a) && (!a.lang || a.lang === '00') &&
        /^https:\/\/assets\.fanart\.tv\/fanart\//.test(a.url)).sort((a, b) => +b.likes - +a.likes)[0]
      if (best) return best.url
    } catch { signal.throwIfAborted(); console.warn('每日精选 · Fanart 查询失败') }
  }
  if (stills[+link.bgm_id]) return mazeRoot + stills[+link.bgm_id]
  if (!movie && numeric(link.tvdb_id)) return maze(link.tvdb_id!, signal)
}

export async function buildDaily(day: number, keys: Keys, load: typeof remote, read = remote, lookup = artwork) {
  const date = new Date(day * dayMs)
  const year = date.getUTCFullYear(), month = date.getUTCMonth()
  const since = (time: number) => ['>=' + new Date(time).toISOString().slice(0, 10), '<=' + date.toISOString().slice(0, 10)]
  const signal = AbortSignal.timeout(16000)
  const query: typeof load = (url, init) => load(url, { ...init, signal: AbortSignal.any([signal, AbortSignal.timeout(6500)]) })
  const [links, ...pages] = await Promise.allSettled([
    read(mapping, { signal: AbortSignal.timeout(8000) }) as Promise<Link[]>,
    discover(query, '', 'heat', { air_date: since(Date.UTC(year, month - month % 3, 1)) }),
    discover(query, '', 'score', { air_date: since(Date.UTC(year - 2, month, date.getUTCDate())), rating_count: ['>=300'], rating: ['>=7'] }),
    discover(query, '', 'rank', { rank: ['>0'], air_date: ['<' + (year - 2) + '-01-01'], rating_count: ['>=3000'] }),
    discover(query, '', 'heat', {}, (day % 10) * 20),
    discover(query, '', 'score', { rating_count: ['>=200', '<=4000'], rating: ['>=7'] }),
  ] as const)
  const wanted = new Set(pages.flatMap(p => p.status === 'fulfilled' ? p.value.map(s => s.id) : []))
  const ids = new Map<number, Link>()
  if (links.status === 'fulfilled') {
    for (const row of links.value) if (wanted.has(+row.bgm_id)) ids.set(+row.bgm_id, row)
  } else console.warn('每日精选 · 编号映射不可用')
  const result: Feature[] = []
  const seen = new Set<number>()
  const jobs: { show: Show; link: Link; section: string }[] = []
  for (const [i, page] of pages.entries()) {
    if (page.status === 'rejected') { console.warn('每日精选 · 查询失败', sections[i]); continue }
    const rows = page.value.filter(s => s.date && s.date <= date.toISOString().slice(0, 10) &&
      s.summary && !/[ぁ-んァ-ヶ]/.test(s.summary.slice(0, 60)) && !seen.has(s.id))
    let count = 0
    for (let j = 0; j < rows.length; j++) {
      const s = rows[(j + day * 3) % rows.length]
      const link = ids.get(s.id)
      const summary = s.summary!.split(/\n\s*\[/)[0].trim().slice(0, 160)
      if (!summary) continue
      const show = { ...s, counts: undefined, aliases: undefined, summary }
      if (stills[s.id]) result.push({ show, image: mazeRoot + stills[s.id], section: sections[i] })
      else if (link && count < (keys.TMDB_READ_TOKEN || keys.FANART_API_KEY ? 3 : 1) &&
          (numeric(link.tvdb_id) || (link.tmdb_id && (keys.TMDB_READ_TOKEN || keys.FANART_API_KEY)))) {
        jobs.push({ show, link, section: sections[i] })
        count++
      } else continue
      seen.add(s.id)
    }
  }
  // Limit simultaneous image catalogue requests, including TVmaze lookups.
  for (let i = 0; i < jobs.length && !signal.aborted; i += 3) {
    const batch = await Promise.allSettled(jobs.slice(i, i + 3).map(async ({ show, link, section }) => {
      const image = await lookup(link, keys, AbortSignal.any([signal, AbortSignal.timeout(5000)]))
      if (image) result.push({ show, image, section })
    }))
    if (batch.some(v => v.status === 'rejected')) console.warn('每日精选 · 部分图库不可用')
  }
  if (!result.length) throw Error('没有可用的每日横图')
  return result
}

export function dailyCatalog() {
  let current: { day: number; until: number; data: Promise<Feature[]> } | undefined
  return (keys: Keys, load: typeof remote, day = dayNumber()) => {
    if (current?.day === day && current.until > Date.now()) return current.data
    const data = buildDaily(day, keys, load)
    current = { day, until: Infinity, data }
    data.catch(() => {
      if (current?.data === data) current.until = Date.now() + 300000
    })
    return data
  }
}
