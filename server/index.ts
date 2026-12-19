import { createServer as secureServer, type ServerOptions } from 'node:https'
import { lanConfig, type Pairing } from './pairing.ts'
import { resolvePage } from './resolver.ts'
import { cast } from './cast.ts'
import { attachRooms } from './rooms.ts'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { extname, isAbsolute, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ProxyAgent } from 'undici'
import { bgmSync, cache, metadata, remote, localProxy, ServiceError, type Params } from './metadata.ts'
import { documentRequest, webdav, outgoing } from './network.ts'
import { publicDanmaku, publicSources } from './danmaku.ts'
import { createSession, relay } from './media.ts'
import { siteOrigin, checkSiteRequest, publicCatalog } from './hosting.ts'
import { dailyCatalog } from './daily.ts'
import { dayMs, dayNumber } from '../src/data/daily.ts'
import { gateAsk, enabled } from './ask-api.ts'

const daily = dailyCatalog()
const artKeys = { TMDB_READ_TOKEN: process.env.TMDB_READ_TOKEN, FANART_API_KEY: process.env.FANART_API_KEY }
const localAsk = gateAsk()
const proxy = localProxy(process.env.KAZUMI_HTTP_PROXY)
const dispatcher = proxy ? new ProxyAgent(proxy) : undefined
const danmaku = { DANDANAPI_APPID: process.env.DANDANAPI_APPID, DANDANAPI_KEY: process.env.DANDANAPI_KEY }
const signedDanmaku = !!(danmaku.DANDANAPI_APPID && danmaku.DANDANAPI_KEY)
function withProxy(url: string, options?: RequestInit) {
  if (!dispatcher) throw new ServiceError('尚未配置本机资料代理，请关闭设置中的代理或配置后重启', 503)
  const init = { ...options, dispatcher }
  return remote(url, init)
}

const root = resolve(import.meta.dirname, '../dist')
const types: Record<string, string> = {
  '.txt': 'text/plain; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.mp4': 'video/mp4',
  '.m3u8': 'application/vnd.apple.mpegurl',
  '.ts': 'video/mp2t',
  '.vtt': 'text/vtt',
}
async function staticFile(req: IncomingMessage, out: ServerResponse, path: string) {
  const file = resolve(root, '.' + (path === '/' ? '/index.html' : path))
  if (!file.startsWith(root + sep)) throw new ServiceError('地址无效', 404)
  let selected = file
  if (path.startsWith('/assets/') && /\.(js|css)$/.test(file)) {
    out.setHeader('Vary', 'Accept-Encoding')
    const gzip = req.headers['accept-encoding']
      ?.split(',')
      .some((e) => /^\s*gzip\s*(?:;\s*q=([\d.]+))?$/i.test(e) && !/;\s*q=0(?:\.0*)?\s*$/i.test(e))
    if (gzip && (await stat(file + '.gz').catch(() => null))?.isFile()) {
      selected = file + '.gz'
      out.setHeader('Content-Encoding', 'gzip')
    }
  }
  const s = await stat(selected).catch(() => null)
  if (!s?.isFile()) throw new ServiceError('找不到资源', 404)
  out.setHeader('content-type', types[extname(file)] || 'application/octet-stream')
  out.setHeader(
    'cache-control',
    path.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
  )
  const etag = '"' + s.size + '-' + Math.trunc(s.mtimeMs) + '"'
  out.setHeader('ETag', etag)
  if (req.headers['if-none-match'] === etag) {
    out.statusCode = 304
    return out.end()
  }
  out.setHeader('content-length', s.size)
  if (req.method === 'HEAD') return out.end()
  createReadStream(selected)
    .on('error', (err) => out.destroy(err))
    .pipe(out)
}
async function bytes(req: IncomingMessage, limit: number) {
  const buf: Buffer[] = []
  let total = 0
  for await (const chunk of req) {
    if ((total += chunk.length) > limit) throw new ServiceError('数据过大', 413)
    buf.push(chunk)
  }
  return Buffer.concat(buf)
}
async function api(req: IncomingMessage, action: string, cloud: boolean, paired: boolean) {
  if (cloud && ['cast', 'resolve', 'proxy-test'].includes(action))
    throw new ServiceError('云端未启用此接口', 404)
  if (action === 'trace') {
    const type = req.headers['content-type'] || ''
    if (!/^image\/(png|jpeg|webp)$/.test(type)) throw new ServiceError('请选择 PNG、JPEG 或 WebP 文件')
    const body = await bytes(req, 8 * 1024 * 1024)
    return remote('https://api.trace.moe/search?anilistInfo=2', {
      method: 'POST',
      headers: { 'content-type': type },
      body: new Uint8Array(body),
    })
  }
  if (!req.headers['content-type']?.startsWith('application/json')) throw new ServiceError('需要 JSON')
  const raw = await bytes(req, action === 'webdav' ? 8 * 1024 * 1024 : 384 * 1024)
  let p: Params
  try {
    p = JSON.parse(raw.toString())
    if (!p || typeof p !== 'object' || Array.isArray(p)) throw Error()
  } catch {
    throw new ServiceError('请求格式有误')
  }
  const useProxy = !cloud && req.headers['x-kazumi-proxy'] === '1'
  if (cloud && action === 'danmaku' && (!signedDanmaku || p.aggregate || (p.source && p.source !== 'DanDanPlay')))
    return publicDanmaku(p)
  switch (action) {
    case 'daily':
      return daily(artKeys, cloud ? publicCatalog : useProxy ? withProxy : remote)
    case 'profile':
      throw new ServiceError('资料仅通过登录服务访问', 403)
    case 'document':
      return documentRequest(p, outgoing)
    case 'resolve':
      return resolvePage(p)
    case 'cast':
      return cast(p)
    case 'stream':
      return createSession(p)
    case 'webdav':
      return webdav(p, outgoing, cloud)
    case 'bgm-sync':
      return bgmSync(p)
    case 'proxy-test': {
      await metadata('detail', { id: 311 }, danmaku, withProxy)
      return { ok: true }
    }
    case 'capabilities':
      return {
        ai: enabled && !paired,
        proxy: !cloud && !!dispatcher,
        danmaku: cloud || signedDanmaku,
        danmakuProviders: cloud ? [...publicSources, ...(signedDanmaku ? ['DanDanPlay'] : [])] : undefined,
        danmakuSource: signedDanmaku ? 'DanDanPlay' : cloud ? 'Bilibili' : undefined,
      }
    default:
      const source = cloud ? 'cloud:' : useProxy ? 'proxy:' : ''
      return cache(source + action + JSON.stringify(p), () =>
        metadata(action, p, danmaku, cloud ? publicCatalog : useProxy ? withProxy : remote),
      )
  }
}
export function validHost(host?: string) {
  return !!host && /^(localhost|127\.0\.0\.1)(:\d{1,5})?$/.test(host)
}
function respond(res: ServerResponse, body: unknown, status = 200) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
  res.end(JSON.stringify(body))
}
async function handle(
  req: IncomingMessage,
  res: ServerResponse,
  pairing?: Pairing,
  origin?: string,
  unix = false,
) {
  if (origin) checkSiteRequest(req, origin, unix)
  else if (!pairing && !validHost(req.headers.host)) throw new ServiceError('仅允许本机访问', 403)
  const path = decodeURIComponent(new URL(req.url!, 'http://localhost').pathname)
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('Referrer-Policy', 'no-referrer')
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data: https:; connect-src 'self' ws://127.0.0.1:* ws://localhost:* " +
      (pairing ? pairing.origin.replace('https:', 'wss:') : '') +
      " https: http: blob:; media-src 'self' blob: https: http:; worker-src 'self' blob:; object-src 'none'; frame-ancestors 'none'; base-uri 'none'",
  )
  if (pairing && (await pairing.gate(req, res, path))) return
  if (path.startsWith('/api/')) {
    const expected = origin ?? pairing?.origin ?? 'http://' + req.headers.host
    if (
      req.method !== 'POST' ||
      req.headers['x-kazumi'] !== 'web' ||
      ((origin || req.headers.origin) && req.headers.origin !== expected)
    )
      throw new ServiceError('仅接受本站请求', 403)
    if (path === '/api/ask') {
      if (origin || pairing) throw new ServiceError('请通过登录服务检索', 403)
      return localAsk(req, res, expected, 'local')
    }
    return respond(res, await api(req, path.slice(5), !!origin, !!pairing))
  }
  if (!['GET', 'HEAD'].includes(req.method || '')) throw new ServiceError('不支持的操作', 405)
  if (path.startsWith('/media/')) return relay(req, res, path)
  return staticFile(req, res, path)
}
export function makeServer(config?: { tls: ServerOptions; pairing: Pairing } | { origin: string }) {
  const origin = config && 'origin' in config ? siteOrigin(config.origin) : undefined
  const lan = config && 'tls' in config ? config : undefined
  const server = lan ? secureServer(lan.tls) : createServer()
  server.on('request', (req: IncomingMessage, res: ServerResponse) => {
    handle(req, res, lan?.pairing, origin, !!origin && typeof server.address() === 'string').catch((e) => {
      if (res.destroyed) return
      if (res.headersSent) return res.destroy()
      if (e instanceof ServiceError) respond(res, { error: e.message }, e.status)
      else {
        const timeout = e.name === 'TimeoutError' || e.name === 'AbortError'
        console.error(
          '请求失败',
          req.url?.startsWith('/media/')
            ? '/media/'
            : req.url?.split('?')[0].split('/').slice(0, 3).join('/'),
          e.name,
          e.cause?.code || '',
        )
        respond(
          res,
          { error: timeout ? '连接超时，请稍后重试' : '无法读取来源，请检查网络或更换来源' },
          502,
        )
      }
    })
  })
  if (!origin)
    attachRooms(server, (req) =>
      lan
        ? lan.pairing.paired(req) && req.headers.origin === lan.pairing.origin
        : validHost(req.headers.host) && req.headers.origin === 'http://' + req.headers.host,
    )
  if (origin && process.env.KAZUMI_PUBLIC_ORIGIN) {
    let timer: NodeJS.Timeout
    const prepare = () => {
      const day = dayNumber()
      daily(artKeys, publicCatalog, day).catch(() => console.warn('每日精选 · 使用备用片单'))
      timer = setTimeout(prepare, (day + 1) * dayMs - 8 * 3600000 - Date.now() + 100).unref()
    }
    server.once('listening', prepare)
    server.once('close', () => clearTimeout(timer))
  }
  return server
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (process.argv.includes('--watch')) {
    const { build } = await import('vite')
    // Keep the last complete shell and all posters available while rebuilding.
    const watcher = await build({ build: { watch: {}, emptyOutDir: false } })
    await new Promise<void>((ok, fail) => {
      if ('on' in watcher)
        watcher.on('event', (event) => {
          if (event.code === 'END') ok()
          if (event.code === 'ERROR') fail(event.error)
        })
    })
  }
  const port = Number(process.env.PORT || 4173)
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error('端口无效')
  if (process.argv.includes('--cloud')) {
    const origin = process.env.KAZUMI_PUBLIC_ORIGIN || ''
    const app = makeServer({ origin })
    const path = process.env.KAZUMI_SOCKET
    const ready = () => console.log('番映 · ' + origin)
    if (path) {
      if (!isAbsolute(path)) throw Error('KAZUMI_SOCKET 必须是绝对路径')
      process.umask(0o077)
      app.listen(path, ready)
    } else app.listen(port, '127.0.0.1', ready)
  } else if (process.argv.includes('--lan')) {
    const config = lanConfig(port)
    makeServer(config).listen(port, config.host, () => {
      console.log('番映 · ' + config.pairing.origin + '/')
      console.log(
        '本机配对码 · ' +
          config.pairing.code.match(/.{4}/g)?.join(' ') +
          ' · 仅在受信任的私人设备上输入，关闭服务后失效',
      )
    })
  } else
    makeServer().listen(port, '127.0.0.1', () => console.log('番映 · http://127.0.0.1:' + port + '/'))
}
