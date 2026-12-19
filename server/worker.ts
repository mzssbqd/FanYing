import { dailyCatalog } from './daily.ts'
import { bgmSync, metadata, remote, ServiceError, type DanmakuConfig, type Params } from './metadata.ts'
import { documentRequest, fetchPublic, webdav, type Outbound } from './requests.ts'

const daily = dailyCatalog()
declare const KAZUMI_SHELL: string
type Environment = DanmakuConfig & { TMDB_READ_TOKEN?: string; FANART_API_KEY?: string; ASSETS?: { fetch(request: Request): Promise<Response> } }

function json(value: unknown, status = 200) {
  return Response.json(value, {
    status,
    headers: { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' },
  })
}

async function readBytes(request: Request, limit: number) {
  if (Number(request.headers.get('content-length')) > limit) throw new ServiceError('数据过大', 413)
  const reader = request.body?.getReader()
  if (!reader) throw new ServiceError('缺少请求内容')
  let size = 0
  const parts: Uint8Array<ArrayBuffer>[] = []
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > limit) {
      await reader.cancel()
      throw new ServiceError('数据过大', 413)
    }
    parts.push(value as Uint8Array<ArrayBuffer>)
  }
  return new Blob(parts)
}

async function api(request: Request, url: URL, env: Environment) {
  const origin = request.headers.get('origin')
  if (
    request.method !== 'POST' ||
    request.headers.get('x-kazumi') !== 'web' ||
    (origin && origin !== url.origin) ||
    request.headers.get('sec-fetch-site') === 'cross-site'
  )
    throw new ServiceError('仅接受本站请求', 403)

  const action = url.pathname.slice(5)
  const type = request.headers.get('content-type')?.split(';')[0].trim()
  if (action === 'trace') {
    if (!type || !/^image\/(png|jpeg|webp)$/.test(type))
      throw new ServiceError('请选择 PNG、JPEG 或 WebP 文件')
    const data = await readBytes(request, 8 * 1024 * 1024)
    return remote('https://api.trace.moe/search?anilistInfo=2', {
      method: 'POST',
      headers: { 'content-type': type },
      body: await data.arrayBuffer(),
    })
  }
  if (type !== 'application/json') throw new ServiceError('需要 JSON')
  const body = await readBytes(request, action === 'webdav' ? 8 * 1024 * 1024 : 384 * 1024)
  let p: Params
  try {
    p = JSON.parse(await body.text())
    if (!p || typeof p !== 'object' || Array.isArray(p)) throw Error()
  } catch {
    throw new ServiceError('请求格式有误')
  }

  // The transport receives only rule or WebDAV headers, never the incoming Site session.
  const send = (address: string, options: Outbound) =>
    fetchPublic(address, options, (dest, init) => {
      if (dest.protocol !== 'https:' || dest.hostname === url.hostname)
        throw new ServiceError('线上版请使用外部 HTTPS 来源')
      return fetch(dest, init)
    })

  switch (action) {
    case 'daily':
      return daily(env, remote)
    case 'capabilities':
      return { proxy: false, danmaku: !!(env.DANDANAPI_APPID && env.DANDANAPI_KEY) }
    case 'document':
      return documentRequest(p, send)
    case 'webdav':
      return webdav(p, send)
    case 'bgm-sync':
      return bgmSync(p)
    default:
      return metadata(action, p, env)
  }
}

export default {
  async fetch(request: Request, env: Environment) {
    const url = new URL(request.url)
    if (!url.pathname.startsWith('/api/')) {
      if (!['GET', 'HEAD'].includes(request.method)) return new Response(null, { status: 405 })
      if (url.pathname === '/' || url.pathname === '/index.html') {
        return new Response(request.method === 'HEAD' ? null : KAZUMI_SHELL, {
          headers: {
            'Content-Type': 'text/html; charset=utf-8',
            'Referrer-Policy': 'no-referrer',
            'X-Content-Type-Options': 'nosniff',
            'Cache-Control': 'private, no-cache',
          },
        })
      }
      return env.ASSETS?.fetch(request) ?? new Response('找不到资源', { status: 404 })
    }
    try {
      return json(await api(request, url, env))
    } catch (e) {
      if (e instanceof ServiceError) return json({ error: e.message }, e.status)
      const timeout = e instanceof Error && ['AbortError', 'TimeoutError'].includes(e.name)
      return json(
        { error: timeout ? '连接超时，请稍后重试' : '暂时无法读取来源，请稍后重试或更换来源' },
        502,
      )
    }
  },
}
