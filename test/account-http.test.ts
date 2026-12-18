import { strict as assert } from 'node:assert'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer, request, type IncomingMessage } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { text } from 'node:stream/consumers'
import test, { type TestContext } from 'node:test'
import { loginServer } from '../server/login.ts'
import { profileScope, profileStore } from '../server/profiles.ts'
import { blank } from '../src/data/sync.ts'

const origin = 'https://player.example.org'
const first = 'fixture-one'
const second = 'fixture-two'
const password = 'mock-only'
const basic = (user: string) => 'Basic ' + Buffer.from(user + ':' + password).toString('base64')
const read = { op: 'read' }
const data = (at: number) => ({ ...blank, shield: { text: '测试' + at, at } })
const forged = {
  'x-forwarded-user': first,
  'x-kazumi-verified': '1',
  'x-kazumi-user': first,
  'x-kazumi-principal': first,
}
type Headers = Record<string, string>

async function fixture(t: TestContext, rename = '') {
  const dir = mkdtempSync(join(tmpdir(), 'kz-'))
  const verifier = join(dir, 'v.sock')
  const socketPath = join(dir, 'l.sock')
  const allowed = new Set([basic(first), basic(second)])
  const auth = createServer((req, res) => {
    const ok = req.url === '/verify' && allowed.has(req.headers.authorization ?? '')
    res.writeHead(ok ? 204 : 401).end()
  })
  const app = loginServer(origin, verifier, join(dir, 'profiles'), rename)
  t.after(async () => {
    for (const server of [app, auth]) {
      server.closeAllConnections()
      await new Promise<void>((resolve) => server.close(() => resolve()))
    }
    rmSync(dir, { recursive: true, force: true })
  })
  await once(auth.listen(verifier), 'listening')
  await once(app.listen(socketPath), 'listening')

  async function post(path: string, headers: Headers, body: string) {
    const req = request({
      socketPath, path, method: 'POST',
      headers: {
        host: new URL(origin).host, 'x-forwarded-proto': 'https', origin,
        'content-type': 'application/x-www-form-urlencoded', ...headers,
      },
    })
    const response = once(req, 'response')
    req.end(body)
    const [res] = (await response) as [IncomingMessage]
    const content = await text(res)
    assert.match(res.headers['cache-control'] ?? '', /no-store/)
    assert.equal(res.headers['www-authenticate'], undefined)
    return { status: res.statusCode, headers: res.headers, content }
  }
  async function login(username: string, previous?: string) {
    const form = new URLSearchParams({ username, password })
    const res = await post('/login', previous ? { cookie: previous } : {}, form.toString())
    assert.equal(res.status, 303)
    assert.equal(res.headers.location, '/')
    const cookie = res.headers['set-cookie']?.[0].split(';')[0]
    assert.ok(cookie)
    return cookie
  }
  async function profile(cookie: string, body: unknown, status = 200, headers: Headers = {}) {
    const res = await post('/api/profile', {
      ...(cookie && { cookie }), 'x-kazumi': 'web', 'content-type': 'application/json', ...headers,
    }, JSON.stringify(body))
    assert.equal(res.status, status)
    if (status !== 200) {
      if (res.content) assert.deepEqual(Object.keys(JSON.parse(res.content)), ['error'])
      return
    }
    return JSON.parse(res.content)
  }
  return { post, login, profile, store: profileStore(join(dir, 'profiles')) }
}

test('renaming a login preserves its private scope, library and recovery points and retires the old name', async t => {
  const { post, login, profile, store } = await fixture(t, first + ':' + second)
  const scope = profileScope(first)
  await store(first, { op: 'write', scope, revision: 0, data: data(30) })
  await store(first, { op: 'backup', scope, revision: 1 })
  const session = await login(second)
  const current = await profile(session, read)
  assert.equal(current.username, second)
  assert.equal(current.scope, scope)
  assert.deepEqual(current.data, data(30))
  assert.equal(current.backups.length, 1)
  assert.deepEqual(await profile(session, { op: 'identity' }), { scope })
  await profile(session, { op: 'read', scope: profileScope(second) }, 403)
  const retired = await post('/login', {}, new URLSearchParams({ username: first, password }).toString())
  assert.equal(retired.headers.location, '/login?error=invalid')
  assert.equal(retired.headers['set-cookie'], undefined)
})

test('independent sessions share only their verified account and can back up and restore across devices', async (t) => {
  const { login, profile } = await fixture(t)
  const desktop = await login(first)
  const phone = await login(first)
  assert.ok(desktop !== phone)
  const initial = await profile(desktop, read)
  const { scope } = initial
  assert.match(scope, /^[a-f0-9]{64}$/)
  assert.deepEqual(await profile(phone, { op: 'identity' }), { scope })
  assert.deepEqual(initial, { username: first, scope, revision: 0, generation: 0, data: blank, backups: [] })
  const write = { op: 'write', scope, revision: 0, data: data(1) }
  const saved = await profile(desktop, write)
  assert.deepEqual(await profile(phone, read), { ...initial, revision: 1, data: data(1) })
  await profile(phone, { ...write, data: data(2) }, 409)
  assert.deepEqual(await profile(desktop, read), saved)
  const point = await profile(phone, { op: 'backup', scope, revision: 1 })
  const backup = point.backups[0]
  assert.ok(backup > 0)
  await profile(phone, { ...write, revision: 2, data: data(2) })
  const restore = { op: 'restore', scope, revision: 3, backup }
  assert.deepEqual((await profile(desktop, read)).data, data(2))
  const restored = await profile(desktop, restore)
  assert.deepEqual(restored.data, data(1))
  assert.equal(restored.generation, 1)
  assert.deepEqual(await profile(phone, read), restored)
  await profile(phone, { ...write, revision: 3 }, 409)
})

test('account switch invalidates the old session and rejects stale scopes and foreign restore points', async (t) => {
  const { login, profile } = await fixture(t)
  const browser = await login(first)
  const phone = await login(first)
  const { scope } = await profile(browser, read)
  const write = { op: 'write', scope, revision: 0, data: data(1) }
  await profile(browser, write)
  const point = await profile(phone, { op: 'backup', scope, revision: 1 })
  const backup = point.backups[0]
  const other = await login(second, browser)
  await profile(browser, read, 401)
  const own = await profile(other, read)
  assert.notEqual(own.scope, scope)
  assert.deepEqual(own.data, blank)
  assert.deepEqual(own.backups, [])
  assert.deepEqual(await profile(other, read, 200, { ...forged, authorization: basic(first) }), own)
  for (const body of [
    { ...read, scope }, write, { op: 'backup', scope, revision: 2 },
    { op: 'preview', scope, revision: 2, backup }, { op: 'restore', scope, revision: 2, backup },
  ]) await profile(other, body, 403, forged)

  const restore = { op: 'restore', scope: own.scope, revision: 0, backup }
  await profile(other, restore, 404)
  await profile(other, { ...restore, op: 'preview' }, 404)
  for (const field of ['user', 'principal']) {
    for (const body of [read, { ...write, scope: own.scope }, restore])
      await profile(other, { ...body, [field]: first }, 400)
  }
  assert.deepEqual(await profile(other, read), own)
  const saved = await profile(other, { ...write, scope: own.scope, data: data(2) }, 200, forged)
  assert.deepEqual((await profile(other, read)).data, data(2))
  assert.equal(saved.scope, own.scope)
  assert.deepEqual(await profile(phone, read), point)
})

test('profile requires a current form session, same origin and a same-site JSON request', async (t) => {
  const { post, login, profile } = await fixture(t)
  await profile('', read, 401)
  await profile('', read, 401, { authorization: basic(first) })
  await profile('__Host-kazumi=forged', read, 401, forged)
  const device = await login(first)
  const phone = await login(first)
  const initial = await profile(device, read)
  const write = { op: 'write', scope: initial.scope, revision: 0, data: data(1) }
  for (const headers of [
    { origin: '' }, { origin: 'https://other.example.org' }, { 'sec-fetch-site': 'same-site' },
    { 'sec-fetch-site': 'cross-site' }, { 'x-kazumi': '' }, { 'x-forwarded-proto': 'http' },
  ] as Headers[]) await profile(device, write, 403, headers)
  await profile(device, write, 415, { 'content-type': 'text/plain' })
  const logout = await post('/logout', { cookie: device }, '')
  assert.equal(logout.status, 303)
  assert.equal(logout.headers.location, '/login')
  await profile(device, write, 401, { authorization: basic(first) })
  await profile(device, read, 401)
  assert.deepEqual(await profile(phone, read), initial)
})
