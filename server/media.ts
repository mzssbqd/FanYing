import { randomBytes } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { pipeline } from 'node:stream/promises'
import { outgoing, limited, publicURL } from './network.ts'
import { type Params, ServiceError } from './metadata.ts'

interface Session {
  urls: string[]
  index: Map<string, number>
  headers: Record<string, string>
  at: number
  filter: boolean
}
const sessions = new Map<string, Session>()
function path(token: string, n: number, url: string) {
  return (
    '/media/' +
    token +
    '/' +
    n +
    (/\b(m3u8|mp4|ts|m4s|aac)(?:$|[?#])/i.exec(url)?.[1]?.replace(/^/, '.') ?? '')
  )
}
export function createSession(p: Params) {
  const url = publicURL(String(p.url)).href
  const token = randomBytes(24).toString('base64url')
  const headers: Record<string, string> = {}
  if (p.ua) headers['user-agent'] = String(p.ua).slice(0, 500)
  if (p.referer) headers.referer = publicURL(String(p.referer)).href
  if (sessions.size >= 32) sessions.delete(sessions.keys().next().value!)
  sessions.set(token, {
    urls: [url],
    index: new Map([[url, 0]]),
    headers,
    at: Date.now(),
    filter: p.filter === true,
  })
  return { url: path(token, 0, url) }
}
export function rewriteList(text: string, base: string, child: (url: string) => string, filter = false) {
  if (!text.trimStart().startsWith('#EXTM3U')) throw new ServiceError('播放列表格式无效')
  const resolve = (p: string) => child(publicURL(new URL(p, base).href).href)
  let ad = false
  return text
    .split(/\r?\n/)
    .flatMap((line) => {
      const s = line.trim()
      if (filter) {
        if (/^#EXT-X-CUE-OUT(?:$|:)/.test(s)) ad = true
        if (/^#EXT-X-CUE-IN/.test(s)) {
          ad = false
          return []
        }
        if (ad) return []
      }
      if (!s) return [line]
      if (s.startsWith('#')) return [line.replace(/URI="([^"]+)"/g, (_, p) => 'URI="' + resolve(p) + '"')]
      return [resolve(s)]
    })
    .join('\n')
}
export async function relay(req: IncomingMessage, out: ServerResponse, pathName: string, send = outgoing) {
  const match = pathName.match(/^\/media\/([\w-]+)\/(\d+)(?:\.\w+)?$/)
  const s = match ? sessions.get(match[1]) : undefined
  if (!match || !s || !s.urls[+match[2]] || s.at + 3 * 3600000 < Date.now())
    throw new ServiceError('中转地址已过期，请重新解析', 410)
  s.at = Date.now()
  const stop = new AbortController()
  out.once('close', () => stop.abort())
  const url = s.urls[+match[2]]
  const headers = { ...s.headers }
  if (req.headers.range && /^bytes=\d*-\d*$/.test(req.headers.range) && !url.includes('.m3u8'))
    headers.range = req.headers.range
  const r = await send(url, { method: req.method, headers, signal: stop.signal })
  if (!r.ok) {
    await r.body?.cancel()
    throw new ServiceError('视频源返回 ' + r.status, 502)
  }
  const type = r.headers.get('content-type')?.split(';')[0] || ''
  out.setHeader('Cache-Control', 'private, no-store')
  if (/mpegurl/i.test(type) || /\.m3u8(?:$|\?)/i.test(r.url)) {
    out.setHeader('content-type', 'application/vnd.apple.mpegurl')
    if (req.method === 'HEAD') return out.end()
    return out.end(
      rewriteList(
        await limited(r),
        r.url,
        (child) => {
          if (!s.index.has(child)) {
            if (s.urls.length > 24000) throw new ServiceError('视频分片过多')
            s.index.set(child, s.urls.push(child) - 1)
          }
          return path(match[1], s.index.get(child)!, child)
        },
        s.filter,
      ),
    )
  }
  out.statusCode = r.status
  for (const key of ['accept-ranges', 'content-range', 'content-length']) {
    const value = r.headers.get(key)
    if (value && !r.headers.has('content-encoding')) out.setHeader(key, value)
  }
  out.setHeader('content-type', /^(video|audio)\//.test(type) ? type : 'application/octet-stream')
  if (!r.body) return out.end()
  await pipeline(r.body, out)
}
