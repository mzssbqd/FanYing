import type { Entry } from '../data/model.ts'

export type DanEpisode = {
  episodeId: number
  episodeTitle: string
  number?: number // Platform number, or Bangumi's series-wide sort.
  seasonNumber?: number // Bangumi ep, which can restart at 1 in a sequel.
  seconds?: number
}
export type DanSeries = {
  episodes: DanEpisode[]
  animeId?: number
  source?: string
  total?: number
  pageSize?: number
}
type Numbering = 'season' | 'absolute' | 'auto'
export type EpisodeTarget = { number: number; numbering: Numbering; position: number }
export type DanMatch = {
  episodeId: number
  window?: { start: number; end: number; offset: number }
}

export function chineseNumber(s: string) {
  if (/^\d+$/.test(s)) return Number(s)
  let result = 0, digit = 0
  for (const char of s.replaceAll('〇', '零').replace(/[兩两]/g, '二')) {
    const unit = '十百千'.indexOf(char)
    if (unit >= 0) {
      result += (digit || 1) * 10 ** (unit + 1)
      digit = 0
    } else digit = digit * 10 + '零一二三四五六七八九'.indexOf(char)
  }
  return result + digit
}

export function episodeKey(label: string) {
  const text = label.normalize('NFKC').toLowerCase().trim().replace(/\s+/g, '')
  const number = /^(?:第([\d〇零一二三四五六七八九十百千两兩]+)[集话話期]|ep?\.?(\d+)|(\d+))$/.exec(text)
  return number ? '#' + chineseNumber(number[1] || number[2] || number[3]) : text
}

// Storage keys keep the source position. Display and catalog selection use the episode number.
export function mainEpisodeIndex(entry: Entry) {
  if (entry.special) return
  if (entry.rule === '本地文件') return entry.episode
  const target = episodeTarget(entry.label, entry.episode)
  if (!target) return
  return target.number - 1
}

// As in Kazumi's EpisodeRef, history keeps the list position. Never use that
// fallback to turn a known special, fractional episode or range into a main episode.
export function episodeTarget(label: string, position: number): EpisodeTarget | undefined {
  const text = label.normalize('NFKC').trim()
    .replace(/\d{3,4}\s*[pi](?![a-z])|\b(?:4k|8k|uhd|fhd|hd)\b/gi, ' ')
  const season = /第\s*[\d〇零一二三四五六七八九十兩两]+\s*季|(?<![a-z])(?:season|s)\s*\d+/gi
  const rest = text.replace(season, ' ')
  if (/特别篇|特別篇|番外|预告|預告|特典|总集篇|總集篇|花絮|先导|先導|合辑|合集|彩蛋/.test(rest) ||
    /(?:^|[^a-z])(?:sp(?:ecial)?|ova|oad|pv|op|ed|nced|ncop|trailer)(?![a-z])/i.test(rest) ||
    /\d+\.\d+|[\d一二三四五六七八九十]\s*[话話集期]?\s*[-–—~至到+&、/]\s*(?:第|ep?\.?)?\s*[\d一二三四五六七八九十]/i.test(rest)) return
  const absolute = text.match(/(?:总|總|累计|累計)\s*第?\s*(\d+)/)
  const explicit = rest.match(/第\s*([\d〇零一二三四五六七八九十百千两兩]+)\s*[话話集期]/)
  const digits = rest.match(/(?:^|[^a-z])ep?\.?\s*(\d+)/i) ?? rest.match(/(\d+)/)
  const number = absolute ? Number(absolute[1]) : explicit ? chineseNumber(explicit[1]) :
    digits ? Number(digits[1]) : position + 1
  if (!Number.isSafeInteger(number) || number < 1 || number > 100000) return
  return { number, position, numbering: absolute ? 'absolute' : rest !== text ? 'season' : 'auto' }
}

export function danmakuNumber(label: string, position: number) {
  return episodeTarget(label, position)?.number ?? position + 1
}

function unique(episodes: DanEpisode[], number: number, field: 'number' | 'seasonNumber' = 'number') {
  const matches = episodes.filter(ep => ep[field] === number)
  return matches.length === 1 ? matches[0] : undefined
}

function bangumiEpisode(series: DanSeries, target: EpisodeTarget) {
  const { number, numbering, position } = target
  const local = series.episodes.filter(ep => ep.seasonNumber === number)
  const ordered = unique(series.episodes, number)
  if (numbering === 'absolute') return ordered
  if (local.length > 1) return
  if (!local.length) {
    if (numbering === 'season' && ordered?.seasonNumber) return
    if (number === 1 && series.total === 1 && series.episodes.length === 1 &&
      !series.episodes[0].seasonNumber && Number.isInteger(series.episodes[0].number) &&
      (series.episodes[0].number ?? 0) > 0) return series.episodes[0]
    return ordered
  }
  if (numbering === 'season' || !ordered || ordered === local[0]) return local[0]
  // Both the season and absolute numbers exist, e.g. episodes 12–24.
  // A label like S02E12 is explicit. Plain 12 needs another clue from the road.
  if (position + 1 === number) return local[0]
  if (position + 1 === ordered.seasonNumber) return ordered
}

export function pairedSeries(series: DanSeries) {
  const eps = series.episodes
  return series.source === 'Bilibili' && eps.length >= 2 &&
    eps.every((ep, i) => ep.number === i + 1 && /\s+\/\s+/.test(ep.episodeTitle))
}

export function needsReference(series: DanSeries, target: EpisodeTarget) {
  return !!series.source && !['Animeko', 'DanDanPlay'].includes(series.source) &&
    (pairedSeries(series) || target.numbering === 'absolute' ||
      target.number !== target.position + 1 || (series.episodes[0]?.number ?? 1) > 1)
}

// The two editions may trim different intros. Keep only the part of the
// timeline that both duration estimates assign to the same episode.
function pairedMatch(
  series: DanSeries, reference: DanSeries, number: number, videoSeconds?: number,
): DanMatch | undefined {
  const part = Math.ceil(number / 2)
  const combined = series.episodes[part - 1]
  // The combined catalog starts at one even when Bangumi sort continues from a prior season.
  const field = reference.episodes.some(ep => ep.seasonNumber != null) ? 'seasonNumber' : 'number'
  const first = unique(reference.episodes, 2 * part - 1, field)
  const second = unique(reference.episodes, 2 * part, field)
  if (!combined?.seconds || !first?.seconds || !second?.seconds) return
  const expected = number % 2 ? first.seconds : second.seconds
  if (videoSeconds && Math.abs(videoSeconds - expected) > 30) return
  const a = first.seconds, b = combined.seconds - second.seconds
  if (Math.abs(a - b) > Math.min(30, 0.05 * Math.min(a, second.seconds))) return
  const window = number % 2
    ? { start: 0, end: Math.min(a, b), offset: 0 }
    : { start: Math.max(a, b), end: combined.seconds, offset: (a + b) / 2 }
  return { episodeId: combined.episodeId, window }
}

export function resolveDanmaku(
  series: DanSeries, target: EpisodeTarget, reference?: DanSeries, videoSeconds?: number,
): DanMatch | undefined {
  const { number } = target
  if (!Number.isFinite(videoSeconds)) videoSeconds = undefined
  if (series.source === 'Animeko') {
    const episode = bangumiEpisode(series, target)
    // A full double-length video cannot share the timeline of just one half.
    if (episode?.seconds && videoSeconds && Math.abs(videoSeconds / episode.seconds - 2) < 0.15) return
    if (episode) return { episodeId: episode.episodeId }
    return
  }
  if (!series.source || series.source === 'DanDanPlay') {
    // DanDanPlay's automatic ID convention differs from explicit manual IDs.
    const episodeId = series.animeId && number <= 9999
      ? series.animeId * 10000 + number : series.episodes[number - 1]?.episodeId
    return episodeId ? { episodeId } : undefined
  }
  const ref = reference && bangumiEpisode(reference, target)
  const local = ref?.seasonNumber ?? number
  if (pairedSeries(series)) {
    if (!reference || !ref) return
    if (reference.total === series.episodes.length * 2) {
      const whole = unique(series.episodes, local)
      if (videoSeconds && whole?.seconds && Math.abs(whole.seconds - videoSeconds) <= 30)
        return { episodeId: whole.episodeId }
      return pairedMatch(series, reference, local, videoSeconds)
    }
    if (reference.total !== series.episodes.length) return
  }
  // Switch numbering only when the provider's episode list confirms the scheme.
  const first = series.episodes[0]?.number
  const usesSort = first !== undefined && first > 1 && reference?.episodes[0]?.number === first
  if (target.numbering === 'season' && !ref && first !== undefined && first > 1 && !series.pageSize) return
  if (reference && !ref && (usesSort || reference.episodes.some(ep => ep.seasonNumber === number))) return
  const wanted = usesSort && ref?.number ? ref.number : local
  const ep = unique(series.episodes, wanted)
  if (ep) return { episodeId: ep.episodeId }
}

export function matchEpisode(series: DanSeries, label: string, position: number) {
  const target = episodeTarget(label, position)
  return target && resolveDanmaku(series, target)?.episodeId
}

export function alignDanmaku<T extends { time: number }>(items: T[], match: DanMatch) {
  if (!match.window) return items
  const { start, end, offset } = match.window
  return items.filter(item => item.time >= start && item.time < end)
    .map(item => ({ ...item, time: item.time - offset }))
}
