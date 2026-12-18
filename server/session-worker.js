// Runs before the shared worker. In the private build the gateway must see every
// same-origin request, even after a tab logs out or a browser goes offline.
self.addEventListener('install', (event) => {
  event.stopImmediatePropagation()
  event.waitUntil(self.skipWaiting())
})
self.addEventListener('fetch', (event) => {
  const req = event.request
  const url = new URL(req.url)
  if (url.origin !== self.location.origin) return
  event.stopImmediatePropagation()
  const file = /^\/offline\/([0-9a-f-]+)\/\d+\.[a-z0-9]+$/.exec(url.pathname)
  if (!file || !['GET', 'HEAD'].includes(req.method)) return
  // Local recordings use the shared byte-range reader, never the media proxy.
  event.respondWith(
    (async () => {
      const access = await fetch('/api/profile', {
        method: 'POST', cache: 'no-store', redirect: 'error',
        headers: { 'Content-Type': 'application/json', 'X-Kazumi': 'web' },
        body: JSON.stringify({ op: 'identity' }),
      })
      if (!access.ok) return new Response(null, { status: access.status })
      const { scope } = await access.json()
      if (!/^[a-f0-9]{64}$/.test(scope) || !file[1].startsWith(scope + '-'))
        return new Response(null, { status: 403 })
      return offline(req, file[1], url)
    })().catch(() => new Response(null, { status: 503 })),
  )
})
