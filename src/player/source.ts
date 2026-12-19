import { canRelay, hosted } from '../data/prefs.ts'
import { absolute, hlsURL, type Match, type Rule } from '../rules/engine.ts'
import { queryRule, resolveMedia } from '../rules/extract.ts'
import { type Entry, type Road, type Show, type Watch, watchKey } from '../data/model.ts'
import { request } from '../data/request.ts'
import { getLibrary, getPrefs } from '../data/store.ts'
import type { Saved } from './archive.ts'
import { episodeKey } from './episode.ts'
import { addressKey } from './failover.ts'

export type Channel = {
  rule?: Rule
  origin: string
  match: Match
  roads: Road[]
  files?: File[]
  hls?: boolean
  cached?: Saved[]
  page?: boolean
}
export type Pick = { channel: Channel; road: number; episode: number; relay: boolean; time?: number }
export type Media = {
  trackId?: string
  show: Show
  entry: Entry
  url: string
  direct?: string
  page?: string
  file?: File
  hls: boolean
  via: '中转' | '直连' | '本地文件' | '离线缓存'
  start: number
}
export const episodeAt = ({ channel, road, episode }: Pick) => channel.roads[road]?.episodes[episode]
// Give local media a repeatable key without saving a filesystem path, token or stream URL.
function fingerprint(name: string) {
  let key = 2166136261
  for (let i = 0; i < name.length; i++) key = Math.imul(key ^ name.charCodeAt(i), 16777619)
  return key >>> 0 || 1
}
export function standalone(channel: Channel): Show {
  return {
    id: -fingerprint(channel.rule ? channel.rule.name + '\n' + channel.match.src : channel.match.src),
    title: channel.match.name,
    original: '',
    cover: '',
    tags: [],
    date: '',
    kind: channel.origin,
    eps: channel.roads[0].episodes.length,
  }
}
export function fromFiles(files: File[]): Channel {
  if (!files.length) throw Error('请选择视频文件')
  const name = files[0].name.replace(/\.[^.]+$/, '')
  const key = 'file:' + fingerprint(files.map((v) => v.name + ':' + v.size).join('|'))
  return {
    origin: '本地文件',
    files,
    match: { name, src: key },
    roads: [{ name: '播放列表', episodes: files.map((f) => ({ label: f.name, url: '' })) }],
  }
}
export function fromLinks(text: string, mode: string): Channel {
  const urls = text
    .trim()
    .split(/\r?\n/)
    .filter((v) => v.trim() && !v.trim().startsWith('#'))
    .map((v) => absolute(v))
  if (!urls.length) throw Error('请输入视频地址')
  const first = new URL(urls[0])
  let name = first.hostname
  try {
    name = decodeURIComponent(first.pathname.split('/').at(-1) || name)
  } catch {
    name = first.hostname
  }
  return {
    origin: mode === 'page' ? '来源网页' : '播放地址',
    match: { name, src: 'link:' + fingerprint(urls.join('|')) },
    page: mode === 'page',
    hls: mode === 'hls',
    roads: [
      {
        name: '播放列表',
        episodes: urls.map((url, i) => ({
          label: urls.length > 1 ? '第 ' + (i + 1) + ' 集' : '正片',
          url,
        })),
      },
    ],
  }
}
export async function fromRule(rule: Rule, match: Match, signal: AbortSignal): Promise<Channel> {
  const { roads } = await queryRule(rule, 'chapter', match.src, signal)
  if (!roads.length) throw Error('未读到剧集，请换一个匹配结果或使用其他来源')
  return { rule, origin: rule.name, roads, match }
}
export function fromSaved(saved: Saved, all: Saved[]): Pick {
  const cached = all
    .filter(
      (item) =>
        item.show.id === saved.show.id &&
        item.entry.source === saved.entry.source &&
        item.entry.rule === saved.entry.rule &&
        item.entry.road === saved.entry.road,
    )
    .sort((a, b) => a.entry.episode - b.entry.episode)
  const channel = {
    origin: '离线缓存',
    cached,
    match: { name: saved.entry.title, src: saved.entry.source },
    roads: [{ name: '已缓存', episodes: cached.map((c) => ({ label: c.entry.label, url: c.url })) }],
  }
  return { channel, relay: false, road: 0, episode: cached.indexOf(saved) }
}
export function entryAt(selection: Pick): Entry {
  const { channel: c, road, episode } = selection
  const item = episodeAt(selection)
  if (!item) throw Error('当前线路中没有对应剧集，请手动选集')
  return (
    c.cached?.[episode].entry ?? {
      source: c.match.src,
      rule: c.origin,
      title: c.match.name,
      road,
      episode,
      label: item.label,
    }
  )
}
export function previousWatch(show: Show, entry: Entry, library = getLibrary()): Watch | undefined {
  const previous = library.history[watchKey(show.id, entry)]
  // A source can reorder its list without changing the storage key.
  if (previous && !previous.deleted && episodeKey(previous.entry.label) === episodeKey(entry.label))
    return previous
}
export function startTime(show: Show, pick: Pick) {
  if (pick.time !== undefined) return pick.time
  const prefs = getPrefs()
  const last = prefs.resume && !prefs.privateMode && previousWatch(show, entryAt(pick))
  return last && !last.complete ? last.seconds : prefs.intro
}
export async function prepareMedia(
  show: Show,
  pick: Pick,
  signal: AbortSignal,
  attempted?: Set<string>,
): Promise<Media> {
  const { episode, channel: c, relay } = pick
  const prefs = getPrefs()
  const base = { entry: entryAt(pick), show, start: startTime(show, pick) }
  const item = episodeAt(pick)
  if (c.cached)
    return {
      ...base,
      trackId: c.cached[episode].tracks ? c.cached[episode].id : undefined,
      url: item.url,
      via: '离线缓存',
      hls: c.cached[episode].hls,
    }
  if (c.files) {
    const file = c.files[episode]
    return { ...base, file, url: URL.createObjectURL(file), via: '本地文件', hls: false }
  }
  const page = c.page || c.rule ? item.url : undefined
  const resolved = page
    ? await resolveMedia(item.direct || page, c.rule, signal, !hosted && prefs.webResolver)
    : { url: absolute(item.url), hls: false }
  const direct = resolved.url
  const hls = !!c.hls || resolved.hls || hlsURL(direct)
  if (hosted && !direct.startsWith('https://')) throw Error('线上版请使用 HTTPS 视频地址')
  // Distinct player pages can resolve to the same stream, even through a relay.
  if (attempted) {
    signal.throwIfAborted()
    const key = addressKey(direct)
    if (attempted.has(key)) throw Error('该线路与已尝试的播放地址相同')
    attempted.add(key)
  }
  if (!relay || !canRelay) return { ...base, url: direct, page, direct, via: '直连', hls }
  const { url } = await request<{ url: string }>(
    'stream',
    { url: direct, ua: c.rule?.userAgent, referer: c.rule?.referer || page, filter: c.rule?.adBlocker },
    signal,
  )
  return { ...base, url, page, direct, via: '中转', hls: hls || hlsURL(url) }
}
