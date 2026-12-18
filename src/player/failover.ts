import { index, sourceTitle, type Road, type Show } from '../data/model.ts'
import { sourcePriority, type Match, type Rule } from '../rules/engine.ts'
import type { Channel, Pick } from './source.ts'
import { chineseNumber, episodeTarget } from './episode.ts'

// Switching lines must not restart the entire wait. A later interruption during
// playback gets a fresh recovery window, regardless of how long the user paused.
export function playbackBudget() {
  const duration = 24_000
  let until = Date.now() + duration
  return {
    get expired() { return until <= Date.now() },
    remaining: (limit = duration) => Math.max(0, Math.min(limit, until - Date.now())),
    settled() { until = Infinity },
    recover() { if (until === Infinity) until = Date.now() + duration },
  }
}

// Preserve signed queries. Fragments never reach the source.
export const addressKey = (url: string) => url.split('#', 1)[0]

function episodeKey(label: string) {
  const text = label.normalize('NFKC').toLowerCase().trim().replace(/\s+/g, '')
  const number = /^(?:第(\d+)[集话話期]|ep\.?(\d+)|(\d+))$/.exec(text)
  return number ? '#' + (number[1] || number[2] || number[3]).replace(/^0+(?=\d)/, '') : text
}

// A line can omit episodes, reverse their order or include specials.
function uniqueEpisode(road: Road, key: string, show?: Show) {
  let match = -1
  for (const [index, item] of road.episodes.entries()) {
    if ((show ? sourceKey(road, index, show) : episodeKey(item.label)) !== key) continue
    if (match !== -1) return -1
    match = index
  }
  return match
}

export type SourceResults = Map<Rule, Promise<{ rule: Rule; matches: Match[] }>>
const seasonSuffix = /(?:第\s*([\d〇零一二三四五六七八九十兩两]+)\s*季|\bseason\s*(\d+))$/i
function titleKey(name: string) {
  return name.normalize('NFKC').toLowerCase().trim()
    .replace(seasonSuffix, (_, cn, en) => '第' + chineseNumber(cn || en) + '季')
    .replace(/[・·]/g, '·')
    .replace(/\s+/g, '')
}

function sourceNames(show: Show) {
  const full = titleKey(sourceTitle(show))
  const season = full.match(seasonSuffix)?.[0]
  const aliases = [index.get(show.id)?.title, ...(show.aliases ?? [])]
    .filter((name): name is string => !!name && (!season || titleKey(name).endsWith(season)))
  const base = season && full.slice(0, -season.length)
  return [sourceTitle(show), show.title, ...aliases, show.original]
    .filter(name => name && titleKey(name) !== base)
}

// A shorter query can find both “第2季” and “第二季”. Only accept the full title or a verified alias.
export function sourceQuery(title: string, show?: Show) {
  const full = title.normalize('NFKC').trim()
  const base = full.replace(seasonSuffix, '').trim()
  const names = show && title === sourceTitle(show) ? sourceNames(show) : [title]
  const keys = new Set(names.map(titleKey))
  const matches = (m: Match) => keys.has(titleKey(m.name))
  if (base.length >= 2 && base !== full) return { primary: base, fallback: title, matches }
  const alternate = names.find(name => titleKey(name) !== titleKey(title) &&
    /[\u4e00-\u9fff]/.test(name) && !/[\u3040-\u30ff]/.test(name))
  return { primary: title, fallback: alternate, matches }
}

export function exactTitleFirst(matches: Match[], query: string) {
  const key = titleKey(query)
  const exact = (m: Match) => Number(titleKey(m.name) === key)
  return [...matches].sort((a, b) => exact(b) - exact(a))
}

// A manually selected near match may be a sequel, remake, or a different dub.
// Only follow an unambiguous title already returned by the user's active search.
export function matchingSources(show: Show, results: SourceResults, first?: Pick) {
  const names = new Set(sourceNames(show).map(titleKey).filter(Boolean))
  const pending: SourceResults = new Map()
  if (show.id > 0 && (!first || (first.channel.rule && !first.relay &&
      names.has(titleKey(first.channel.match.name)) && selectionKey(first, show)))) {
    const ordered = [...results].sort(([a], [b]) => sourcePriority(a) - sourcePriority(b))
    for (const [rule, result] of ordered)
      if (!rule.disabled && rule.name !== first?.channel.origin) pending.set(rule, result)
  }
  return {
    pending,
    async take(signal: AbortSignal) {
      let stop!: () => void
      let grace: ReturnType<typeof setTimeout> | undefined
      let best: { rule: Rule; match: Match } | undefined
      const interrupted = new Promise<void>(resolve => { stop = resolve })
      signal.addEventListener('abort', stop, { once: true })
      try {
        while (pending.size && !signal.aborted) {
          // Give direct streams a short head start over a faster catalog-only hit.
          const priority = best ? sourcePriority(best.rule) : Infinity
          const better = [...pending].filter(([rule]) => sourcePriority(rule) < priority)
          if (!better.length) break
          if (best && !grace) grace = setTimeout(stop, 350)
          const result = await Promise.race([interrupted, ...better.map(([, value]) => value)])
          if (!result || signal.aborted) break
          const hits = result.matches.filter(m => names.has(titleKey(m.name)))
          if (hits.length === 1) best = { rule: result.rule, match: hits[0] }
          else pending.delete(result.rule)
        }
        if (best && !signal.aborted) {
          pending.delete(best.rule)
          return best
        }
      } finally {
        clearTimeout(grace)
        signal.removeEventListener('abort', stop)
      }
    },
  }
}

export function alternateSources(show: Show, first: Pick, results: SourceResults) {
  return matchingSources(show, results, first)
}

// Resolve the requested episode by label, even on reversed lists or after a special.
export function firstEpisode(channel: Channel, show: Show, index: number, relay: boolean) {
  for (const [road, line] of channel.roads.entries()) {
    const episode = show.eps === 1 && index === 0
      ? line.episodes.findIndex((_, i) => !!sourceKey(line, i, show))
      : uniqueEpisode(line, '#' + (index + 1), show)
    if (episode >= 0) return { channel, road, episode, relay }
  }
}

// Match only explicit, numbered extras. A list position or an ordinary episode
// number cannot identify a particular opening, trailer or special.
export function extraEpisode(channel: Channel, kind: number, number: number, relay: boolean) {
  if (!Number.isSafeInteger(number) || number <= 0) return
  const prefixes = [[], ['sp', '特别篇', '特別篇'], ['op', 'ncop'], ['ed', 'nced'], ['pv', '预告', '預告'], ['mad']]
  for (const [road, line] of channel.roads.entries()) {
    const hits = line.episodes.flatMap(({ label }, i) => {
      const match = /^([a-z]+|特别篇|特別篇|预告|預告)\s*(\d+)$/.exec(label.normalize('NFKC').trim().toLowerCase())
      return match && prefixes[kind]?.includes(match[1]) && Number(match[2]) === number ? [i] : []
    })
    if (hits.length === 1) return { channel, road, episode: hits[0], relay }
  }
}

function sourceKey(road: Road, index: number, show: Show) {
  const key = episodeKey(road.episodes[index].label)
  if (show.eps === 1) {
    if (road.episodes.length === 1 &&
        /^(?:#1|正片|电影|完整版|剧场版|全集|(?:hd|bd|蓝光)?高清|(?:hd|bd)(?:中字)?|4k|(?:480|720|1080|2160)p)$/.test(key))
      return 'movie'
    const language = /^(?:hd|bd)?(国语|日语|粤语)$/.exec(key)
    return language?.[1]
  }
  if (/^#[1-9]\d*$/.test(key)) return key
  const season = key.match(/^(?:s(\d+)e\d+|第([\d一二三四五六七八九十]+)季第?\d+[集话話]?)$/i)
  if (season) {
    const expected = titleKey(show.title).match(seasonSuffix)
    if (expected && chineseNumber(season[1] || season[2]) !== chineseNumber(expected[1] || expected[2]))
      return
  }
  const label = road.episodes[index].label.trim()
  if (season || /^第[\d一二三四五六七八九十百千]+[集话話]\s+/.test(label)) {
    const target = episodeTarget(label, index)
    if (target) return '#' + target.number
  }
}

function selectionKey(first: Pick, show: Show) {
  const road = first.channel.roads[first.road]
  if (!road?.episodes[first.episode]) return
  const key = sourceKey(road, first.episode, show)
  if (key && uniqueEpisode(road, key, show) === first.episode) return key
}

// The initially chosen source can itself be in reverse order or contain extras.
export function adjacentEpisode(first: Pick, show: Show | undefined, delta: number) {
  const road = first.channel.roads[first.road]
  if (!road?.episodes[first.episode]) return
  let episode = first.episode + delta
  if (first.channel.rule && show && show.id > 0) {
    const key = sourceKey(road, first.episode, show)
    if (key?.startsWith('#')) {
      episode = uniqueEpisode(road, '#' + (Number(key.slice(1)) + delta), show)
    } else if (show.eps === 1) return
  }
  if (road.episodes[episode]) return { ...first, episode, time: undefined }
}

export function alternateChoices(first: Pick, channel: Channel, show: Show) {
  const key = selectionKey(first, show)
  if (!key || !channel.rule || first.relay) return []
  return channel.roads.flatMap((line, road) => {
    const episode = uniqueEpisode(line, key, show)
    return episode < 0 ? [] : [{ ...first, channel, road, episode }]
  })
}

// A single generic movie stream doesn't tell us which language it carries.
// Offer it for explicit selection instead of changing a chosen dub silently.
export function unlabelledMovie(first: Pick, channel: Channel, show: Show) {
  if (show.eps !== 1 || first.relay || !channel.rule) return
  const key = selectionKey(first, show)
  if (!key || key === 'movie') return
  const road = channel.roads.findIndex(line => uniqueEpisode(line, 'movie', show) === 0)
  if (road >= 0) return { ...first, channel, road, episode: 0 }
}

export function roadChoices(first: Pick, preferredRoad = first.road) {
  const result = [first]
  const { channel, road, episode } = first
  const { roads } = channel
  const item = roads[road]?.episodes[episode]
  if (!channel.rule || !item || roads.length < 2) return result
  const key = episodeKey(item.label)
  if (!key || uniqueEpisode(roads[road], key) !== episode) return result
  const seen = new Set([addressKey(item.direct || item.url)])
  for (let offset = 1; offset < roads.length; offset++) {
    const index = (road + offset) % roads.length
    const position = uniqueEpisode(roads[index], key)
    if (position < 0) continue
    const other = roads[index].episodes[position]
    const address = addressKey(other.direct || other.url)
    if (seen.has(address)) continue
    seen.add(address)
    result.push({ ...first, road: index, episode: position })
  }
  // Keep a working line for the next episode, when it also has that episode.
  const preferred = result.findIndex((choice) => choice.road === preferredRoad)
  if (preferred > 0) result.unshift(...result.splice(preferred, 1))
  return result
}

// Each attempt owns its deadline. An aborted request may still settle later.
export function deadline(signal: AbortSignal, expire: () => void, milliseconds = 15_000) {
  const timer = setTimeout(expire, milliseconds)
  function cancel() {
    clearTimeout(timer)
    signal.removeEventListener('abort', cancel)
  }
  signal.addEventListener('abort', cancel, { once: true })
  return cancel
}
