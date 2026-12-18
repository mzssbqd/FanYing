import { strict as assert } from 'node:assert'
import test from 'node:test'
import worker from '../server/worker.ts'
import { bundledCover, shelf } from '../src/data/model.ts'

const origin = 'https://room.example.org'
function post(action: string, data: unknown = {}, headers: Record<string, string> = {}) {
  return worker.fetch(
    new Request(origin + '/api/' + action, {
      method: 'POST',
      headers: { origin, 'x-kazumi': 'web', 'content-type': 'application/json', ...headers },
      body: JSON.stringify(data),
    }),
    {},
  )
}

test('Sites exposes only the hosted player capabilities and requires same-origin app requests', async () => {
  const res = await post('capabilities')
  assert.equal(res.status, 200)
  assert.match(res.headers.get('cache-control')!, /no-store/)
  assert.deepEqual(await res.json(), { proxy: false, danmaku: false })
  const forbidden: Record<string, string>[] = [
    { origin: 'https://other.example.org' },
    { 'x-kazumi': '' },
    { 'sec-fetch-site': 'cross-site' },
  ]
  for (const headers of forbidden) {
    assert.equal((await post('capabilities', {}, headers)).status, 403)
  }
  assert.equal((await worker.fetch(new Request(origin + '/api/capabilities'), {})).status, 403)
  assert.equal((await post('capabilities', null)).status, 400)
  assert.equal((await post('trace', {}, { 'content-type': 'text/plain' })).status, 400)
  assert.equal((await post('search', { q: 'x'.repeat(384 * 1024) })).status, 413)
  for (const action of ['stream', 'resolve', 'cast', 'proxy-test']) {
    assert.equal((await post(action)).status, 404)
  }
})

test('Sites fetches public HTTPS documents without passing on Site session headers', async (t) => {
  const calls: string[] = []
  t.mock.method(globalThis, 'fetch', async (dest: URL, options: RequestInit) => {
    calls.push(dest.href)
    const headers = new Headers(options.headers)
    assert.equal(headers.has('cookie'), false)
    assert.equal(headers.has('authorization'), false)
    assert.equal(headers.has('x-kazumi'), false)
    assert.equal(headers.get('accept'), 'text/html')
    assert.equal(options.redirect, 'manual')
    return new Response('<title>电影</title>', { headers: { 'content-type': 'text/html' } })
  })
  for (const url of [origin, 'http://media.example.org', 'https://localhost', 'https://127.0.0.1']) {
    assert.equal((await post('document', { url })).status, 400)
  }
  const url = 'https://media.example.org/title'
  const r = await post(
    'document',
    { url, headers: { accept: 'text/html', Cookie: 'bad' } },
    { cookie: 'session', authorization: 'not for upstream' },
  )
  assert.equal(r.status, 200)
  assert.equal((await r.json()).content, '<title>电影</title>')
  assert.deepEqual(calls, [url])
})

test('Worker metadata transport handles redirects without following them', async (t) => {
  const request = t.mock.method(globalThis, 'fetch', async (_url: string, options: RequestInit) => {
    assert.equal(options.redirect, 'manual')
    return Response.redirect('https://other.example.org/', 301)
  })
  const response = await post('detail', { id: 311 })
  assert.equal(response.status, 502)
  assert.match((await response.json()).error, /301/)
  assert.equal(request.mock.callCount(), 1)
})

test('demo covers use remote images without shipping local artwork', () => {
  for (const show of shelf) {
    assert.equal(bundledCover(show.id), undefined)
    assert.ok(show.cover.startsWith('https://lain.bgm.tv/'))
  }
  assert.equal(bundledCover(0), undefined)
})
