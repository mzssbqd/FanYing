import { strict as assert } from 'node:assert'
import { once } from 'node:events'
import { mkdtempSync, rmdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { request } from 'node:http'
import test from 'node:test'
import { makeServer } from '../server/index.ts'
import { publicCatalog, siteOrigin } from '../server/hosting.ts'
import { Response as NetResponse } from 'undici'
import { outgoing, publicAddresses } from '../server/network.ts'
import { ruleURL } from '../src/rules/repository.ts'
import { bgmSync, metadata } from '../server/metadata.ts'

const origin = 'https://player.example.org'

test('self-hosting requires a bare public HTTPS origin', () => {
  assert.equal(siteOrigin(origin), origin)
  for (const bad of [
    undefined,
    '',
    'http://player.example.org',
    origin + '/a',
    origin + '?q=1',
    'https://127.0.0.1',
    'https://example.org:9000',
  ])
    assert.throws(() => siteOrigin(bad))
  assert.throws(() => makeServer({ origin: '' }))
})

test('TLS ingress and API origin checks do not expose local device features', async (t) => {
  const app = makeServer({ origin })
  app.listen(0, '127.0.0.1')
  await once(app, 'listening')
  t.after(() => {
    app.closeAllConnections()
    app.close()
  })
  const addr = app.address()
  assert(addr && typeof addr !== 'string')
  const headers = {
    host: new URL(origin).host,
    origin,
    'content-type': 'application/json',
    'x-kazumi': 'web',
    'x-forwarded-proto': 'https',
    'sec-fetch-site': 'same-origin',
  }
  const post = (action: string, patch: Record<string, string> = {}) =>
    new Promise<number>((resolve, reject) => {
      const req = request(
        {
          hostname: '127.0.0.1',
          port: addr.port,
          method: 'POST',
          path: '/api/' + action,
          headers: { ...headers, ...patch },
        },
        (res) => {
          res.resume()
          resolve(res.statusCode!)
        },
      )
      req.on('error', reject)
      req.end('{}')
    })
  assert.equal(await post('capabilities'), 200)
  for (const altered of [
    { origin: '' },
    { host: 'other.example.org' },
    { origin: 'https://other.example.org' },
    { 'x-kazumi': '' },
    { 'x-forwarded-proto': 'http' },
    { 'sec-fetch-site': 'cross-site' },
  ] as Record<string, string>[])
    assert.equal(await post('capabilities', altered), 403)
  for (const action of ['cast', 'resolve', 'proxy-test']) assert.equal(await post(action), 404)
  assert.equal(await post('stream'), 400)
})

test('cloud catalog uses only public metadata mirrors and never sends private sync credentials', async (t) => {
  const previous = process.env.KAZUMI_CATALOG
  delete process.env.KAZUMI_CATALOG
  t.after(() => {
    if (previous === undefined) delete process.env.KAZUMI_CATALOG
    else process.env.KAZUMI_CATALOG = previous
  })
  const calls: string[] = []
  t.mock.method(globalThis, 'fetch', async (url: string, opts: RequestInit) => {
    calls.push(url)
    assert.equal(new Headers(opts.headers).has('authorization'), false)
    return Response.json({})
  })
  await publicCatalog('https://api.bgm.tv/v0/subjects/311')
  await publicCatalog('https://next.bgm.tv/p1/calendar')
  assert.deepEqual(calls, ['https://api.bgmapi.com/v0/subjects/311', 'https://api.kazumi.fyi/p1/calendar'])
  assert.throws(() =>
    publicCatalog('https://api.bgm.tv/v0/me', { headers: { Authorization: 'Bearer fixture' } }),
  )
  process.env.KAZUMI_CATALOG = 'official'
  await publicCatalog('https://next.bgm.tv/p1/subjects/311/comments')
  await publicCatalog('https://api.bgm.tv/v0/subjects/311')
  assert.deepEqual(calls.slice(-2), [
    'https://next.bgm.tv/p1/subjects/311/comments',
    'https://api.bgm.tv/v0/subjects/311',
  ])
  const privateCalls: string[] = []
  await bgmSync({ operation: 'push', token: 'fixture', id: 311, type: 2 }, async (url, opts) => {
    assert.equal(new Headers(opts?.headers).get('authorization'), 'Bearer fixture')
    privateCalls.push(url)
    return {}
  })
  assert.deepEqual(privateCalls, ['https://api.bgm.tv/v0/users/-/collections/311'])
})

test('cloud rule requests stay inside the public repository and use server validation', async () => {
  const root = 'https://raw.githubusercontent.com/Predidit/KazumiRules/main/'
  assert.equal(ruleURL('catalog', {}), root + 'index.json')
  assert.equal(ruleURL('plugin', { name: 'AGE' }), root + 'AGE.json')
  assert.equal(ruleURL('document', { name: 'AGE' }), undefined)
  const urls: string[] = []
  const load = async (url: string) => {
    urls.push(url)
    return []
  }
  await metadata('catalog', {}, {}, load)
  await metadata('plugin', { name: 'AGE', mirror: true }, {}, load)
  for (const name of [undefined, 17, '', '../AGE', 'foo?x=y', 'https://other.example/a', 'foo%2Fbar']) {
    assert.equal(ruleURL('plugin', { name }), undefined)
    await assert.rejects(metadata('plugin', { name }, {}, load), /规则名无效/)
  }
  assert.deepEqual(urls, [
    root + 'index.json',
    'https://raw.gitcode.com/gh_mirrors/ka/KazumiRules/raw/main/AGE.json',
  ])
})

test('source connections retain all public DNS candidates and reject mixed private results', async () => {
  const records = [
    { address: '1.1.1.1', family: 4 },
    { address: '8.8.8.8', family: 4 },
  ]
  assert.deepEqual(await publicAddresses(records), records)
  await assert.rejects(publicAddresses([]), /非公网/)
  for (const ip of ['127.0.0.1', '10.0.0.1', '169.254.169.254', '::1', '::ffff:192.168.1.1']) {
    await assert.rejects(
      publicAddresses([...records, { address: ip, family: ip.includes(':') ? 6 : 4 }]),
      /非公网/,
    )
  }
})

test('a dropped public GET retries once without replaying errors, writes or private requests', async () => {
  const url = 'https://media.example.org/one.m3u8'
  const error = new TypeError('fetch failed', { cause: { code: 'UND_ERR_SOCKET' } })
  let tries = 0
  const reset = async () => {
    tries++
    throw error
  }
  const res = await outgoing(url, {}, async () => {
    if (!tries) return reset()
    tries++
    return new NetResponse('ok')
  })
  assert.equal(await res.text(), 'ok')
  assert.equal(tries, 2)
  tries = 0
  await assert.rejects(outgoing(url, {}, reset), error)
  assert.equal(tries, 2)
  for (const options of [
    { method: 'POST', body: 'data' },
    { noRedirect: true },
    { headers: { authorization: 'fixture' } },
    { signal: AbortSignal.abort() },
  ]) {
    tries = 0
    await assert.rejects(outgoing(url, options, reset), error)
    assert.equal(tries, 1)
  }
  tries = 0
  const denied = await outgoing(url, {}, async () => {
    tries++
    return new NetResponse(null, { status: 403 })
  })
  assert.equal(denied.status, 403)
  assert.equal(tries, 1)
})

test('private Unix ingress still requires the HTTPS proxy and the original host', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'kz-'))
  const socketPath = join(dir, 'k.sock')
  const app = makeServer({ origin })
  app.listen(socketPath)
  await once(app, 'listening')
  t.after(async () => {
    app.closeAllConnections()
    await new Promise<void>((resolve) => app.close(() => resolve()))
    rmdirSync(dir)
  })
  assert.equal(app.address(), socketPath)
  const post = (patch: Record<string, string> = {}) =>
    new Promise<number>((resolve, reject) => {
      const req = request(
        {
          socketPath,
          path: '/api/capabilities',
          method: 'POST',
          headers: {
            host: new URL(origin).host,
            origin,
            'content-type': 'application/json',
            'x-kazumi': 'web',
            'x-forwarded-proto': 'https',
            ...patch,
          },
        },
        (res) => {
          res.resume()
          resolve(res.statusCode!)
        },
      )
      req.on('error', reject)
      req.end('{}')
    })
  assert.equal(await post(), 200)
  assert.equal(await post({ host: 'other.example.org' }), 403)
  assert.equal(await post({ 'x-forwarded-proto': 'http' }), 403)
  assert.equal(await post({ origin: 'https://other.example.org' }), 403)
})
