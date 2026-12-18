// Vite injects the hashed application bundle list. Do not cache API responses,
// relay sessions, user-provided URLs or device information.
const shell = 'kazumi-shell-' + build.hash
const mediaPrefix = 'kazumi-media-'
const posters = 'kazumi-posters-v1'
let trim = Promise.resolve()
async function cover(req) {
  let cache
  try {
    cache = await caches.open(posters)
    const hit = await cache.match(req)
    if (hit) return hit
  } catch {
    return fetch(req)
  }
  const response = await fetch(req)
  if (
    response.ok &&
    response.type !== 'opaque' &&
    /^image\//i.test(response.headers.get('content-type') || '')
  ) {
    try {
      await cache.put(req, response.clone())
      trim = trim
        .then(async () => {
          const keys = await cache.keys()
          for (const key of keys.slice(0, Math.max(0, keys.length - 180))) await cache.delete(key)
        })
        .catch((error) => console.warn('海报缓存整理失败', error.name))
      await trim
    } catch (error) {
      // Quota failures must not break a valid online image.
      console.warn('海报缓存暂不可用', error.name)
    }
  }
  return response
}
const localFiles = new Set(build.files.map((file) => new URL(file, self.location.origin).pathname))
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(shell)
      .then((cache) =>
        cache.addAll(
          build.files.map(
            (file) => new Request(file, { cache: file.startsWith('assets/') ? 'force-cache' : 'no-cache' }),
          ),
        ),
      ),
  )
})
self.addEventListener('message', (event) => {
  if (event.data === 'activate') self.skipWaiting()
  if (event.data === 'version') event.ports[0]?.postMessage(build.hash)
})
self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      for (const name of await caches.keys())
        if (name.startsWith('kazumi-shell-') && name !== shell) await caches.delete(name)
      await self.clients.claim()
    })(),
  )
})
self.addEventListener('fetch', (event) => {
  const req = event.request
  const url = new URL(req.url)
  // Cover switches to a regular no-cors image in private mode or on opt-out.
  if (
    req.destination === 'image' &&
    req.method === 'GET' &&
    req.mode === 'cors' &&
    ((url.origin === self.location.origin && /^\/covers\/a\d{3}\.(?:webp|jpg)$/.test(url.pathname)) ||
      /^https:\/\/(?:lain|cdn)\.bgm\.tv\/(?:r\/\d+\/)?pic\/cover\//.test(url.href))
  ) {
    event.respondWith(cover(req))
    return
  }
  if (url.origin !== self.location.origin || !['GET', 'HEAD'].includes(req.method)) return
  const file = /^\/offline\/([0-9a-f-]+)\/(\d+\.[a-z0-9]+)$/.exec(url.pathname)
  if (file) {
    event.respondWith(offline(req, file[1], url).catch(() => new Response('读取缓存失败', { status: 500 })))
  } else if (req.method === 'GET' && (localFiles.has(url.pathname) || url.pathname === '/index.html')) {
    const path = url.pathname === '/index.html' ? '/' : url.pathname
    // A fresh navigation can pick up an update or a new LAN pairing challenge.
    // When the service isn't reachable the complete cached app still opens.
    const cached = async () => await (await caches.open(shell)).match(path)
    if (path === '/') event.respondWith(fetch(req).catch(async () => (await cached()) || Response.error()))
    else event.respondWith(cached().then((hit) => hit || fetch(req)))
  }
})
function parseRange(header, length) {
  const m = /^bytes=(\d*)-(\d*)$/.exec(header || '')
  if (!m || (!m[1] && !m[2])) return
  const start = m[1] ? Number(m[1]) : Math.max(0, length - Number(m[2]))
  const end = m[1] && m[2] ? Math.min(length - 1, Number(m[2])) : length - 1
  if (start <= end && start >= 0) return { start, end }
}
async function offline(req, id, url) {
  const key = mediaPrefix + id
  if (!(await caches.has(key))) return new Response(null, { status: 404 })
  const cache = await caches.open(key)
  const item = await cache.match(url.href)
  if (!item) return new Response(null, { status: 404 })
  const size = Number(item.headers.get('X-Bytes'))
  const block = Number(item.headers.get('X-Block-Size'))
  const headers = new Headers({
    'Content-Type': item.headers.get('Content-Type'),
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'no-store',
  })
  const partial = req.headers.has('range')
  const range = partial ? parseRange(req.headers.get('range'), size) : { start: 0, end: size - 1 }
  if (!range) return new Response(null, { status: 416, headers: { 'Content-Range': 'bytes */' + size } })
  if (partial) headers.set('Content-Range', 'bytes ' + range.start + '-' + range.end + '/' + size)
  headers.set('Content-Length', String(range.end - range.start + 1))
  // Range requests can span many chunks. Only materialise one chunk at a time.
  let cursor = range.start
  const body =
    req.method === 'HEAD'
      ? null
      : new ReadableStream({
          async pull(controller) {
            if (cursor > range.end) {
              controller.close()
              return
            }
            const n = block ? Math.floor(cursor / block) : 0
            const response = block ? await cache.match(url.href + '?chunk=' + n) : item
            if (!response) throw Error('缓存分片缺失')
            const part = new Uint8Array(await response.arrayBuffer())
            const bytes = part.subarray(cursor - n * block, range.end + 1 - n * block)
            if (!bytes.length) throw Error('缓存长度错误')
            cursor += bytes.length
            controller.enqueue(bytes)
          },
        })
  return new Response(body, { status: partial ? 206 : 200, headers })
}
