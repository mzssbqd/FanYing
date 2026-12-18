import { existsSync } from 'node:fs'
import { type Params, ServiceError } from './metadata.ts'
import { publicURL, limited, outgoing } from './network.ts'

type Resource = { url: string; type: string; text: string; status: number; origin?: string }
export type Loader = (
  url: string,
  headers: Record<string, string>,
  signal: AbortSignal,
) => Promise<Resource>
async function load(url: string, headers: Record<string, string>, signal: AbortSignal) {
  const res = await outgoing(url, { headers, signal })
  const type = res.headers.get('content-type') || ''
  const origin = res.headers.get('access-control-allow-origin') || undefined
  if (!/^(?:text\/|application\/(?:json|javascript|x-javascript|xml|xhtml\+xml))/i.test(type)) {
    await res.body?.cancel()
    return { url: res.url, type, text: '', status: res.status, origin }
  }
  return { url: res.url, type, text: await limited(res, 2 * 1024 * 1024), status: res.status, origin }
}
let running = 0
// Only opt-in playback pages use a fresh browser process. Playwright intercepts
// every HTTP request, so the same DNS, redirect and size checks apply to frames.
export async function resolvePage(p: Params, loader: Loader = load) {
  const url = publicURL(String(p.url)).href
  const referer = p.referer ? publicURL(String(p.referer)).href : undefined
  const ua = typeof p.ua === 'string' ? p.ua.slice(0, 500) : undefined
  if (running >= 2) throw new ServiceError('有其他页面正在解析，请稍后再试')
  running++
  const ac = new AbortController()
  const alarm = setTimeout(() => ac.abort(), 19000)
  try {
    const { chromium } = await import('playwright')
    const browser = await chromium
      .launch({
        ...(existsSync(chromium.executablePath()) || process.env.PLAYWRIGHT_BROWSERS_PATH
          ? {}
          : { channel: 'chrome' }),
        headless: true,
        chromiumSandbox: true,
        timeout: 10000,
        args: ['--disable-extensions', '--force-webrtc-ip-handling-policy=disable_non_proxied_udp'],
      })
      .catch(() => {
        throw new ServiceError('未能启动独立 Chromium，请安装 Chrome 或 Playwright Chromium')
      })
    try {
      const context = await browser.newContext({
        serviceWorkers: 'block',
        acceptDownloads: false,
        permissions: [],
        userAgent: ua,
        locale: 'zh-CN',
      })
      await context.routeWebSocket('**/*', (s) => s.close())
      const page = await context.newPage()
      context.on('page', (p) => {
        if (p !== page) void p.close()
      })
      page.on('dialog', (d) => void d.dismiss())
      let resolved = '',
        hls = false,
        requests = 0,
        bytes = 0
      const media = /\.(?:m3u8|mp4|webm|m4v|mov)(?:[?#]|$)/i
      await context.route('**/*', async (route) => {
        const req = route.request()
        if (
          resolved ||
          ac.signal.aborted ||
          ++requests > 68 ||
          req.method() !== 'GET' ||
          !['document', 'script', 'xhr', 'fetch', 'media'].includes(req.resourceType())
        )
          return route.abort()
        try {
          const link = publicURL(req.url()).href
          if (media.test(link) && ['media', 'xhr', 'fetch', 'document'].includes(req.resourceType())) {
            resolved = link
            await route.abort()
            return
          }
          const headers: Record<string, string> = {}
          if (ua) headers['user-agent'] = ua
          if (referer && url === link) headers.referer = referer
          const resource = await loader(link, headers, ac.signal)
          if (
            resource.status >= 200 &&
            resource.status < 300 &&
            (/(video\/|mpegurl)/i.test(resource.type) || resource.text.startsWith('#EXTM3U'))
          ) {
            hls = /mpegurl/i.test(resource.type) || resource.text.startsWith('#EXTM3U')
            resolved = publicURL(resource.url).href
            await route.abort()
            return
          }
          bytes += Buffer.byteLength(resource.text)
          if (bytes > 9 * 1024 * 1024 || !resource.text || resource.status < 200 || resource.status >= 300)
            throw Error('无法读取动态资源')
          const responseHeaders: Record<string, string> = {
            'content-type': resource.type,
            'content-security-policy':
              "object-src 'none'; worker-src 'none'; frame-src https: http:; base-uri 'self'; form-action 'none'",
            'referrer-policy': 'no-referrer',
          }
          if (resource.origin) responseHeaders['access-control-allow-origin'] = resource.origin
          await route.fulfill({ status: resource.status, headers: responseHeaders, body: resource.text })
        } catch {
          // A request can also finish because the page has already closed.
          if (!page.isClosed()) await route.abort('blockedbyclient')
        }
      })
      try {
        await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 10000 })
        while (!resolved && !ac.signal.aborted) {
          for (const frame of page.frames()) {
            if (frame.isDetached()) continue
            const src = await frame
              .locator('video[src],video source[src]')
              .first()
              .evaluate((el: HTMLMediaElement | HTMLSourceElement) => el.src, undefined, { timeout: 180 })
              .catch(() => null)
            if (src && /^https?:\/\//.test(src)) {
              resolved = publicURL(src).href
              break
            }
          }
          if (!resolved) await page.waitForTimeout(180)
        }
      } catch {
        if (!resolved) throw new ServiceError('动态页面无法加载，请检查来源或换源')
      }
      if (!resolved) throw new ServiceError('未找到公开的媒体地址，请到来源页面观看或换源')
      return { url: resolved, hls: hls || /\.m3u8(?:[?#]|$)/i.test(resolved) }
    } finally {
      await browser.close()
    }
  } finally {
    clearTimeout(alarm)
    ac.abort()
    running--
  }
}
