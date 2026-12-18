import { hosted } from '../data/prefs.ts'
import {
  apiMatches,
  apiRoads,
  absolute,
  episodeUrl,
  isMedia,
  hlsURL,
  linkedMedia,
  prepare,
  sourcePriority,
  type Rule,
  type Lookup,
  type Match,
} from './engine.ts'
import type { Road } from '../data/model.ts'
import { request } from '../data/request.ts'

export type DocumentResult = { url: string; content: string; media?: boolean; mime: string }
// Detached template nodes never execute site scripts or load their images.
function tree(html: string) {
  const doc = document.implementation.createHTMLDocument()
  const tpl = doc.createElement('template')
  tpl.innerHTML = html
  doc.body.replaceChildren(tpl.content)
  return doc
}
function select(node: Node, path: string) {
  const expr = node.nodeType === 9 ? path : path.replace(/(^|\|\s*)\/\//g, '$1.//')
  const doc = node.ownerDocument || (node as Document)
  const result = doc.evaluate(expr, node, null, XPathResult.ORDERED_NODE_SNAPSHOT_TYPE, null)
  return Array.from({ length: result.snapshotLength }, (_, i) => result.snapshotItem(i)!)
}
const link = (e?: Node) =>
  e?.nodeType === 2 ? e.nodeValue : (e as Element | undefined)?.getAttribute?.('href')
function challenge(doc: Document, r: Rule, raw: string) {
  const c = r.antiCrawlerConfig
  if (!c?.enabled) return
  const val = c.captchaDetectValue || c.captchaImage || c.captchaButton
  if (c.captchaDetectType === 3 && val) throw Error('此规则需要正则验证，请在来源网站打开')
  if (val && (c.captchaDetectType === 2 ? raw.includes(val) : select(doc, val).length))
    throw Error('来源需要人工验证，请从来源网站完成验证或换源')
}
export function xpathMatches(r: Rule, body: string) {
  const doc = tree(body)
  challenge(doc, r, body)
  return select(doc, r.searchList!).flatMap((n) => {
    const name = select(n, r.searchName!)[0]?.textContent?.trim()
    const src = link(select(n, r.searchResult!)[0])?.trim()
    return name && src ? [{ name, src }] : []
  })
}
export function xpathRoads(r: Rule, body: string) {
  const doc = tree(body)
  challenge(doc, r, body)
  return select(doc, r.chapterRoads!).flatMap((n, i) => {
    const episodes = select(n, r.chapterResult!).flatMap((el, j) => {
      const raw = link(el)?.trim()
      if (!raw || /^(javascript|data):|^#/i.test(raw)) return []
      return [{ label: el.textContent?.trim() || '第' + (j + 1) + '集', url: episodeUrl(raw, r.baseURL) }]
    })
    return episodes.length ? [{ name: '线路 ' + (i + 1), episodes }] : []
  })
}
export async function queryRule(r: Rule, step: 'search' | 'chapter', value: string, signal?: AbortSignal) {
  const lookup = prepare(r, step, value)
  const headers = {
    ...(r.userAgent && { 'user-agent': r.userAgent }),
    ...(r.referer && { referer: r.referer }),
    ...lookup.headers,
  }
  const res = await request<DocumentResult>('document', { ...lookup, headers }, signal)
  const text = res.content
  if (res.media) throw Error('来源返回了媒体文件，预期为页面或 JSON')
  const matches: Match[] =
    step === 'search'
      ? r.searchMode === 'api'
        ? apiMatches(r, JSON.parse(text))
        : xpathMatches(r, text)
      : []
  const roads: Road[] =
    step === 'chapter'
      ? r.chapterMode === 'api'
        ? apiRoads(r, JSON.parse(text), value)
        : xpathRoads(r, text)
      : []
  return { matches, roads, length: text.length }
}
export async function runSearch(
  rules: Rule[],
  query: { primary: string; fallback?: string; matches: (m: Match) => boolean },
  ready: (r: Rule, m: Match[], error?: string) => void,
  signal: AbortSignal,
) {
  const queue = rules.filter((r) => !r.disabled).sort((a, b) => sourcePriority(a) - sourcePriority(b))
  const worker = async () => {
    while (queue.length && !signal.aborted) {
      const r = queue.shift()!
      try {
        const limit = typeof AbortSignal.any === 'function'
          ? AbortSignal.any([signal, AbortSignal.timeout(6500)])
          : signal
        const { matches } = await queryRule(r, 'search', query.primary, limit)
        if (signal.aborted) return
        if (query.fallback && !matches.some(query.matches)) {
          const more = await queryRule(r, 'search', query.fallback, limit)
          const seen = new Set(matches.map(m => m.src))
          matches.push(...more.matches.filter(m => !seen.has(m.src)))
        }
        if (!signal.aborted) ready(r, matches)
      } catch (e) {
        if (!signal.aborted) ready(r, [], (e as Error).message)
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(6, queue.length) }, worker))
}
export function staticMedia(doc: DocumentResult) {
  const playlist = /mpegurl/i.test(doc.mime) || doc.content.trimStart().startsWith('#EXTM3U')
  if (doc.media || playlist) return { url: doc.url, hls: playlist }
  const html = tree(doc.content)
  const element = html.querySelector('video[src],video source[src],source[type^="video/"][src]')
  const media = element?.getAttribute('src')
  if (media)
    return { url: absolute(media, doc.url), hls: /mpegurl/i.test(element?.getAttribute('type') || '') }
  const meta = html
    .querySelector('meta[property="og:video:url"],meta[property="og:video"]')
    ?.getAttribute('content')
  if (meta && isMedia(meta)) return { url: absolute(meta, doc.url) }
  for (const script of Array.from(html.scripts)) {
    const val = script.textContent?.replaceAll('\\/', '/').replaceAll('\\u0026', '&')
    const m = val?.match(
      /["']?(?:file|src|url|videoUrl|source)["']?\s*[:=]\s*["']([^"'\s]+?\.(?:mp4|m3u8|webm)(?:[?#][^"']*)?)["']/i,
    )
    if (m && isMedia(m[1]) && !/^https%3a/i.test(m[1])) return { url: absolute(m[1], doc.url) }
    const encoded = val?.match(/["']?url["']?\s*[:=]\s*["'](https%3a[^"'\s]+)["']/i)
    const linked = encoded && linkedMedia(encoded[1])
    if (linked) return { url: linked }
  }
  const frame = html.querySelector('iframe[src]')?.getAttribute('src')
  if (frame && !/^(?:javascript|data|about):/i.test(frame)) return { frame: absolute(frame, doc.url) }
  return {}
}
export async function resolveMedia(page: string, r?: Rule, signal?: AbortSignal, web = false) {
  const url = absolute(page)
  if (isMedia(url)) return { url, hls: hlsURL(url) }
  const headers: Lookup['headers'] = {}
  if (r?.userAgent) headers['user-agent'] = r.userAgent
  if (r?.referer) headers.referer = r.referer
  let current = url
  for (let i = 0; i < 3; i++) {
    const res = await request<DocumentResult>('document', { url: current, headers }, signal)
    const data = staticMedia(res)
    if (data.url) return { url: data.url, hls: !!data.hls || hlsURL(data.url) }
    if (!data.frame || current === data.frame) break
    const frame = new URL(data.frame)
    if (hosted && frame.port)
      throw Error('该线路使用独立网页播放器（端口 ' + frame.port + '）。请打开来源页或换源。')
    current = data.frame
  }
  if (web)
    return request<{ url: string; hls: boolean }>(
      'resolve',
      { url, ua: r?.userAgent, referer: r?.referer },
      signal,
    )
  throw Error(
    hosted
      ? '已读取播放页，但没找到视频直链。播放器可能需要在来源页加载。'
      : '没有找到直接播放地址。可启用动态解析，或换一个视频源。',
  )
}
