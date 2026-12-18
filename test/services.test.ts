import { strict as assert } from 'node:assert'
import test from 'node:test'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { Response as NetResponse } from 'undici'
import { privateAddress } from '../server/pairing.ts'
import { validHost, makeServer } from '../server/index.ts'
import { allowed, publicURL, webdav, type Outbound } from '../server/network.ts'
import { localProxy, bgmSync, ServiceError, cache, show } from '../server/metadata.ts'
import { createSession, relay } from '../server/media.ts'
import { control, descriptionURL, parseDevice } from '../server/cast.ts'
import type { PartyEvent } from '../src/data/party.ts'
import { parseEndpoint, syncplayPeer } from '../server/syncplay.ts'
import { blank } from '../src/data/sync.ts'

const publicLink = 'https://media.example.org/series.mp4'
test('only detail responses include the subject’s alternate titles', () => {
  const subject = { id: 12, name: '作品', infobox: [
    { key: '播放平台', value: [{ v: '平台' }] },
    { key: '别名', value: [{ v: '  第二种译名  ' }, null, { v: 12 }, { v: '' }] },
  ] }
  assert.deepEqual(show(subject, true).aliases, ['第二种译名'])
  assert.equal(show(subject).aliases, undefined)
  assert.equal(show({ ...subject, infobox: [{ key: '别名', value: '其他格式' }] }, true).aliases, undefined)
})
test('only loopback Host headers and public HTTP(S) source domains', async () => {
  assert.ok(validHost('127.0.0.1:4173') && validHost('localhost'))
  assert(!validHost('localhost.evil.org'))
  assert.equal(publicURL(publicLink).href, publicLink)
  for (const url of [
    'file:///test',
    'https://localhost/',
    'https://a.local/',
    'http://example.org:8080',
    'https://127.0.0.1/',
    'http://[::1]/',
    'http://internal:pw@site.example.org/',
  ])
    assert.throws(() => publicURL(url))
  for (const address of [
    '0.0.0.0',
    '127.0.0.1',
    '10.1.2.3',
    '192.168.0.5',
    '169.254.169.254',
    '::1',
    'fe80::1',
    '::ffff:192.168.1.1',
  ])
    assert.equal(await allowed(address), false)
})
test('the optional public catalog proxy is pinned to the local machine', () => {
  assert.equal(localProxy(), undefined)
  assert.equal(localProxy('http://127.0.0.1:7890'), 'http://127.0.0.1:7890/')
  for (const url of [
    'http://192.168.1.2:7890',
    'https://localhost:80',
    'http://localhost/path',
    'http://user@localhost:8000',
    'http://localhost.example.org',
  ])
    assert.throws(() => localProxy(url))
})
test('LAN binding requires a single private IPv4 address', () => {
  for (const value of [
    '127.0.0.1',
    '0.0.0.0',
    '::',
    '192.168.0.1:80',
    'example.org',
    '169.254.169.254',
    '8.8.8.8',
    '172.32.1.3',
  ])
    assert(!privateAddress(value))
  for (const value of ['10.255.3.1', '192.168.2.31', '172.20.10.2']) assert(privateAddress(value))
})
test('API rejects cross-site writes and requests missing the app header', async (t) => {
  const server = makeServer()
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => {
    server.closeAllConnections()
    server.close()
  })
  const addr = server.address()
  assert(addr && typeof addr !== 'string')
  const url = 'http://127.0.0.1:' + addr.port + '/api/capabilities'
  const opts = { method: 'POST', body: '{}', headers: { 'content-type': 'application/json' } }
  assert.equal((await fetch(url, opts)).status, 403)
  assert.equal(
    (
      await fetch(url, {
        ...opts,
        headers: { ...opts.headers, Origin: 'https://example.org', 'x-kazumi': 'web' },
      })
    ).status,
    403,
  )
  assert.equal((await fetch(url, { ...opts, headers: { ...opts.headers, 'x-kazumi': 'web' } })).status, 200)
  assert.equal((await fetch(new URL('/src/data/model.ts', url))).status, 404)
})
test('metadata cache deduplicates concurrent requests and evicts failures', async () => {
  let n = 0
  const trial = () => cache('sample', async () => ++n)
  assert.deepEqual(await Promise.all([trial(), trial()]), [1, 1])
  await assert.rejects(
    cache('bad', async () => {
      throw Error('fail')
    }),
  )
  assert.equal(await cache('bad', async () => 5), 5)
})
test('media session forwards only bound HTTP ranges and passes partial status through', async (t) => {
  const session = createSession({ url: publicLink, referer: 'https://video.example.org/series' })
  const received: Outbound[] = []
  const server = createServer(async (req, res) => {
    try {
      await relay(req, res, req.url!, async (url, opts = {}) => {
        assert.equal(url, publicLink)
        received.push(opts)
        return new NetResponse(new Uint8Array([1, 2, 3]), {
          status: 206,
          headers: {
            'content-length': '3',
            'accept-ranges': 'bytes',
            'content-type': 'video/mp4',
            'content-range': 'bytes 8-10/50',
          },
        })
      })
    } catch (e) {
      res.writeHead(e instanceof ServiceError ? e.status : 500)
      res.end()
    }
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => {
    server.closeAllConnections()
    server.close()
  })
  const addr = server.address()
  assert(addr && typeof addr !== 'string')
  const url = 'http://127.0.0.1:' + addr.port + session.url
  const response = await fetch(url, { headers: { range: 'bytes=8-10', authorization: 'Bearer TEST' } })
  assert.equal(response.status, 206)
  assert.equal(response.headers.get('content-range'), 'bytes 8-10/50')
  assert.deepEqual([...new Uint8Array(await response.arrayBuffer())], [1, 2, 3])
  assert.deepEqual(received[0].headers, {
    range: 'bytes=8-10',
    referer: 'https://video.example.org/series',
  })
  assert.equal((await fetch(url.replace('0.mp4', '10.mp4'))).status, 410)
})
test('DLNA accepts only descriptions and controls on the announcing private device', async () => {
  const addr = '192.168.22.123'
  const response =
    'HTTP/1.1 200 OK\r\nST: urn:schemas-upnp-org:device:MediaRenderer:1\r\nLOCATION: http://' +
    addr +
    ':1400/device.xml\r\n\r\n'
  const location = descriptionURL(response, addr)!
  assert.equal(location, 'http://' + addr + ':1400/device.xml')
  assert.equal(descriptionURL(response, '192.168.1.2'), undefined)
  const xml =
    '<root><friendlyName>客厅 &amp; TV</friendlyName><service><serviceType>urn:schemas-upnp-org:service:AVTransport:1</serviceType><controlURL>/remote</controlURL></service></root>'
  assert.equal(parseDevice(xml.replace('/remote', 'http://127.0.0.1/remote'), location), undefined)
  const target = parseDevice(xml, location)!
  assert.equal(target.name, '客厅 & TV')
  const calls: string[] = []
  const mock = async (url: Parameters<typeof fetch>[0], init?: RequestInit) => {
    assert.equal(url, 'http://' + addr + ':1400/remote')
    assert.equal(init?.redirect, 'error')
    calls.push(String(init?.body))
    return new Response(null, { status: 200 })
  }
  await control(target, { op: 'start', url: publicLink + '?a=1&b=2' }, mock)
  await control(target, { op: 'seek', time: 125 }, mock)
  await control(target, { op: 'pause' }, mock)
  await control(target, { op: 'stop' }, mock)
  assert.match(calls[0], /SetAVTransportURI.*a=1&amp;b=2/)
  assert.match(calls[1], /<u:Play/)
  assert.match(calls[2], /00:02:05/)
  assert.match(calls[3], /<u:Pause/)
  assert.match(calls[4], /<u:Stop/)
})
test('WebDAV never stores data under the original app filename, checks revision conflicts', async () => {
  const settings = { url: 'https://dav.example.org/path', name: 'demo', password: 'test' }
  const seen: Outbound[] = []
  const send = async (url: string, opts: Outbound = {}) => {
    assert.equal(url, 'https://dav.example.org/path/kazumi-web-v1.json')
    assert.ok(opts.noRedirect)
    seen.push(opts)
    return new NetResponse(JSON.stringify(blank), { headers: { etag: 'v2' } })
  }
  await webdav({ ...settings, op: 'snapshot' }, async (url, options) => {
    assert.equal(url, 'https://dav.example.org/path/kazumiSync/history/snapshot.json')
    assert(!options?.method && !options?.body)
    return new NetResponse('{"schemaVersion":1,"histories":[]}')
  })
  await assert.rejects(webdav({ ...settings, op: 'write', data: blank }, send), /版本标识/)
  await assert.rejects(webdav({ ...settings, url: 'http://dav.example.org', op: 'read' }, send), /HTTPS/)
  assert.deepEqual(await webdav({ ...settings, op: 'read' }, send), { data: blank, etag: 'v2' })
  await webdav({ ...settings, op: 'write', data: blank, etag: 'v2' }, send)
  assert.equal(seen[1].headers?.['if-match'], 'v2')
  await webdav({ ...settings, op: 'write', data: blank, newFile: true }, send)
  assert.equal(seen[2].headers?.['if-none-match'], '*')
  await assert.rejects(
    webdav(
      { ...settings, op: 'write', data: blank, etag: 'v1' },
      async () => new NetResponse('', { status: 412 }),
    ),
    /刚刚发生/,
  )
})
test('Bangumi import and deliberate writes use separate requests and send no notes or favorites', async () => {
  const calls: RequestInit[] = []
  const send = async (url: string, opts: RequestInit = {}) => {
    calls.push(opts)
    if (url.endsWith('/me')) return { username: 'u', nickname: 'Test' }
    if (opts.method === 'POST') return {}
    return {
      total: 1,
      data: [
        {
          subject: { id: 311, name: '千と千尋の神隠し', name_cn: '千与千寻' },
          type: 2,
          rate: 8,
          updated_at: '2025-01-01T00:00:00Z',
        },
      ],
    }
  }
  const result = await bgmSync({ token: 'test' }, send)
  assert.equal(result.items[0].show.title, '千与千寻')
  assert.equal(result.items[0].type, 2)
  assert.ok(calls.every((c) => !c.method))
  await bgmSync({ token: 'test', id: 311, operation: 'push', type: 3, rate: 9, note: 'private' }, send)
  assert.deepEqual(JSON.parse(String(calls[2].body)), { type: 3, rate: 9 })
  await assert.rejects(bgmSync({ token: 'test', operation: 'push', id: 1, type: 0 }, send))
})
test('Syncplay endpoints require a public DNS name and an unprivileged TCP port', () => {
  assert.deepEqual(parseEndpoint('syncplay.pl:8996'), { host: 'syncplay.pl', port: 8996 })
  for (const s of [
    '127.0.0.1:8996',
    'server.local:8996',
    'example.org:80',
    'test.com:88888',
    'x:1@host.com:8996',
  ])
    assert.throws(() => parseEndpoint(s))
})
test('Syncplay handshake and state, chat, room membership and episode changes without public connections', () => {
  const position = { episode: 0, duration: 30, time: 2, paused: true, rate: 1 }
  const packets: unknown[] = []
  const events: PartyEvent[] = []
  const session = syncplayPeer(
    { kind: 'join', room: 'room', name: '甲', position },
    (event) => events.push(event),
    (p) => packets.push(p),
  )
  session.chat('pre-join')
  assert.deepEqual(packets, [])
  session.hello()
  assert.match(JSON.stringify(packets[0]), /"version":"1.7.0"/)
  assert.throws(() => session.receive({ Hello: { username: '甲', room: { name: 'other' } } }), /房间/)
  session.receive({ Hello: { username: '甲', room: { name: 'room' } } })
  assert.deepEqual(events[0], { kind: 'joined', room: 'room', name: '甲' })
  assert.deepEqual(packets[2], { Set: { file: { name: 'Kazumi EP 1', duration: 30, size: 0 } } })
  session.receive({ List: { room: { 甲: {}, 乙: {} }, other: { 丙: {} } } })
  assert.deepEqual(events.at(-1), { kind: 'members', names: ['甲', '乙'] })
  session.receive({ Chat: { username: '乙', message: '开始' } })
  assert.deepEqual(events.at(-1), { kind: 'chat', name: '乙', text: '开始' })
  session.chat('OK')
  assert.deepEqual(packets.at(-1), { Chat: 'OK' })
  session.receive({ Set: { user: { 乙: { file: { name: 'Kazumi EP 3' } } } } })
  session.receive({ State: { playstate: { position: 9, paused: true, setBy: '乙' } } })
  assert.deepEqual(events.at(-1), {
    kind: 'state',
    name: '乙',
    position: { ...position, episode: 2, time: 9 },
  })
  assert.equal(position.episode, 0)
  session.update({ ...position, episode: 3, time: 12 })
  assert.deepEqual(packets.at(-2), { Set: { file: { name: 'Kazumi EP 4', duration: 30, size: 0 } } })
  const count = events.length
  session.receive({ State: { playstate: { position: 7, paused: true } } })
  assert.equal(events.length, count)
  session.receive({ State: { ignoringOnTheFly: { client: 1 }, playstate: { position: 12, paused: true } } })
  assert.deepEqual(events.at(-1), {
    kind: 'state',
    name: '',
    position: { ...position, episode: 3, time: 12 },
  })
  session.receive({ Set: { user: { 乙: { event: { left: true } } } } })
  assert.deepEqual(events.at(-1), { kind: 'members', names: ['甲'] })
})
test('native WebDAV listings and device reads never use a returned URL or allow writes', async () => {
  const settings = { url: 'https://dav.example.org/path', name: 'demo', password: 'test' }
  const names = [
    'history/changes/',
    'history/changes/device-01.jsonl',
    'danmakuShield/',
    'danmakuShield/' + 'a'.repeat(32) + '.json',
  ]
  const send = async (url: string, opts: Outbound = {}) => {
    assert.equal(url, 'https://dav.example.org/path/kazumiSync/' + names.shift())
    assert(opts.noRedirect)
    if (url.endsWith('/')) {
      assert.equal(opts.method, 'PROPFIND')
      assert.equal(opts.headers?.depth, '1')
      assert(!opts.body?.includes('test'))
      return new NetResponse('<D:multistatus xmlns:D="DAV:"/>', { status: 207 })
    }
    assert(!opts.body && !opts.method)
    return new NetResponse('data')
  }
  for (const op of ['changes', 'shield']) {
    await webdav({ ...settings, op }, send)
    const file = op === 'changes' ? 'device-01.jsonl' : 'a'.repeat(32) + '.json'
    assert.deepEqual(await webdav({ ...settings, op, file }, send), { text: 'data' })
    for (const name of [
      '../' + file,
      'https://other.example.org/' + file,
      'data%2f' + file,
      file + '?a=1',
      'a.hive',
    ]) {
      await assert.rejects(webdav({ ...settings, op, file: name }, send), /文件名无效/)
    }
  }
  assert.equal(names.length, 0)
  assert.deepEqual(
    await webdav({ ...settings, op: 'changes' }, async () => new NetResponse('', { status: 404 })),
    { missing: true },
  )
  await assert.rejects(
    webdav(
      { ...settings, op: 'changes', file: 'old.jsonl' },
      async () => new NetResponse('', { status: 404 }),
    ),
    /读取失败/,
  )
})
