import { strict as assert } from 'node:assert'
import { once } from 'node:events'
import { mkdtempSync, rmdirSync } from 'node:fs'
import { createServer, request, type IncomingMessage } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { text } from 'node:stream/consumers'
import test, { type TestContext } from 'node:test'
import { loginServer } from '../server/login.ts'

const origin = 'https://player.example.org'
const account = { username: 'fixture', password: ' 测试&+:= ' }
const form = new URLSearchParams(account).toString()
const basic = 'Basic ' + Buffer.from(account.username + ':' + account.password).toString('base64')
const invalid = 'Basic ' + Buffer.from('fixture:wrong').toString('base64')

async function fixture(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'kz-'))
  const verifier = join(dir, 'verify.sock')
  const socketPath = join(dir, 'login.sock')
  let attempts = 0
  const auth = createServer((req, res) => {
    attempts++
    if (req.headers.authorization === basic) res.writeHead(204)
    else res.writeHead(401, { 'WWW-Authenticate': 'Basic realm="mock"' })
    res.end()
  })
  const app = loginServer(origin, verifier)
  t.after(async () => {
    for (const server of [app, auth]) {
      server.closeAllConnections()
      await new Promise<void>((resolve) => server.close(() => resolve()))
    }
    rmdirSync(dir)
  })
  await once(auth.listen(verifier), 'listening')
  await once(app.listen(socketPath), 'listening')

  const send = async (path: string, headers: Record<string, string> = {}, body?: string) => {
    const req = request({
      socketPath,
      path,
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        host: new URL(origin).host,
        'x-forwarded-proto': 'https',
        ...(body !== undefined && { origin, 'content-type': 'application/x-www-form-urlencoded' }),
        ...headers,
      },
    })
    const response = once(req, 'response')
    req.end(body)
    const [res] = (await response) as [IncomingMessage]
    const content = await text(res)
    assert.equal(res.headers['www-authenticate'], undefined)
    return { status: res.statusCode, headers: res.headers, content }
  }
  const check = (uri: string, method = 'GET', headers: Record<string, string> = {}) =>
    send('/check', { 'x-forwarded-uri': uri, 'x-forwarded-method': method, ...headers })
  return { send, check, auth, attempts: () => attempts }
}

test('only browser navigation to the app redirects to the standalone login page', async (t) => {
  const { send, check, attempts } = await fixture(t)
  const page = await send('/login')
  assert.equal(page.status, 200)
  assert.match(page.headers['cache-control'] || '', /no-store/)
  assert.match(page.content, /autocomplete="username"/)
  assert.match(page.content, /autocomplete="current-password"/)
  assert.doesNotMatch(page.content, /注册|<dialog/i)
  const html = { accept: 'text/html' }
  for (const path of ['/', '/index.html']) {
    const res = await check(path, 'GET', html)
    assert.equal(res.status, 303)
    assert.equal(res.headers.location, '/login')
  }
  for (const path of ['/version.json', '/assets/index.js', '/sw.js', '/media/clip.ts', '/api/trace']) {
    const res = await check(path, 'GET', html)
    assert.equal(res.status, 401, path)
    assert.equal(res.headers.location, undefined)
  }
  assert.equal((await check('/', 'HEAD', html)).status, 401)
  const forged = await check('/api/capabilities', 'POST', {
    cookie: '__Host-kazumi=forged',
    'x-kazumi-verified': '1',
    'x-forwarded-user': 'fixture',
  })
  assert.equal(forged.status, 401)
  assert.equal(attempts(), 0)
})

test('the private verifier accepts existing Basic clients and fails closed on errors', async (t) => {
  const { send, check, auth } = await fixture(t)
  const ok = await check('/media/clip.ts', 'GET', { authorization: basic })
  assert.equal(ok.status, 204)
  assert.equal(ok.headers['set-cookie'], undefined)
  assert.equal((await check('/version.json', 'GET', { authorization: invalid })).status, 401)
  const denied = await send('/login', {}, form + 'wrong')
  assert.equal(denied.status, 303)
  assert.equal(denied.headers.location, '/login?error=invalid')
  assert.equal(denied.headers['set-cookie'], undefined)
  auth.removeAllListeners('request')
  auth.on('request', (_, res) => res.writeHead(500).end())
  const unavailable = await send('/login', {}, form)
  assert.equal(unavailable.status, 503)
  assert.equal(unavailable.headers['set-cookie'], undefined)
})

test('login refuses invalid ingress, cross-site requests and malformed forms before verification', async (t) => {
  const { send, attempts } = await fixture(t)
  for (const headers of [
    { host: 'other.example.org' },
    { 'x-forwarded-proto': 'http' },
    { origin: '' },
    { origin: 'https://other.example.org' },
    { 'sec-fetch-site': 'cross-site' },
  ] as Record<string, string>[])
    assert.equal((await send('/login', headers, form)).status, 403)
  const wrongType = await send('/login', { 'content-type': 'text/plain' }, form)
  assert.ok(wrongType.status === 400 || wrongType.status === 415)
  const malformed = await send('/login', {}, 'username=fixture')
  assert.equal(malformed.status, 400)
  assert.equal(malformed.headers['set-cookie'], undefined)
  assert.equal(attempts(), 0)
})

test('only the current session is revoked on same-origin logout and expired sessions cannot replay', async (t) => {
  const { send, check, attempts } = await fixture(t)
  async function login() {
    const res = await send('/login', {}, form)
    assert.equal(res.status, 303)
    assert.equal(res.headers.location, '/')
    assert.match(res.headers['cache-control'] || '', /no-store/)
    const value = res.headers['set-cookie']?.[0] || ''
    assert.match(value, /^__Host-kazumi=[^;]+;/)
    for (const attr of ['Secure', 'HttpOnly', 'SameSite=Lax', 'Path=/'])
      assert.ok(value.split(/;\s*/).includes(attr), attr)
    assert.doesNotMatch(value, /Domain=|Expires=|Max-Age=|fixture/i)
    return { cookie: value.split(';')[0] }
  }
  const first = await login()
  const second = await login()
  assert.notEqual(first.cookie, second.cookie)
  const verify = (headers: typeof first) => check('/api/capabilities', 'POST', headers)
  const foreign = await send('/logout', { ...first, origin: 'https://other.example.org' }, '')
  assert.equal(foreign.status, 403)
  assert.equal((await verify(first)).status, 204)
  const logout = await send('/logout', first, '')
  assert.equal(logout.status, 303)
  assert.equal(logout.headers.location, '/login')
  assert.match(logout.headers['set-cookie']?.[0] || '', /^__Host-kazumi=.*Max-Age=0/i)
  assert.equal((await verify(first)).status, 401)
  assert.equal((await verify(second)).status, 204)
  const future = Date.now() + 12 * 60 * 60 * 1000 + 1
  t.mock.method(Date, 'now', () => future)
  assert.equal((await verify(second)).status, 401)
  assert.equal(attempts(), 2)
})

test('browser HTTP auth cache cannot sign a user straight back in after logout', async (t) => {
  const { send, check, attempts } = await fixture(t)
  const browser = { authorization: basic, 'sec-fetch-site': 'same-origin', 'sec-fetch-mode': 'cors' }
  const login = await send('/login', {}, form)
  const cookie = login.headers['set-cookie']![0].split(';')[0]
  assert.equal((await check('/version.json', 'GET', { ...browser, cookie })).status, 204)
  assert.equal((await send('/logout', { cookie }, '')).status, 303)
  assert.equal((await check('/version.json', 'GET', browser)).status, 401)
  assert.equal(attempts(), 1)
})

test('duplicate fields and oversized forms are rejected, and retries are limited per client', async (t) => {
  const { send, attempts } = await fixture(t)
  for (const bad of [form + '&password=extra', 'username=a%3Ab&password=b', 'username=a&password=']) {
    assert.equal((await send('/login', {}, bad)).status, 400)
  }
  assert.equal((await send('/login', {}, form + 'x'.repeat(8192))).status, 413)
  for (let i = 0; i < 10; i++) {
    const result = await send('/login', {}, form + 'bad')
    assert.equal(result.status, 303)
    assert.equal(result.content, '')
  }
  const limited = await send('/login', {}, form)
  assert.equal(limited.status, 429)
  assert.ok(Number(limited.headers['retry-after']) > 0)
  assert.equal(limited.headers['set-cookie'], undefined)
  assert.equal(attempts(), 10)
  assert.equal((await send('/login', { 'x-kazumi-client': '192.0.2.1' }, form)).status, 303)
})

test('a new login replaces an existing session, GET cannot log out, and external returns are ignored', async (t) => {
  const { send, check } = await fixture(t)
  const login = await send('/login?next=https://other.example.org/', {}, form)
  assert.equal(login.headers.location, '/')
  const cookie = login.headers['set-cookie']![0].split(';')[0]
  assert.equal((await send('/logout', { cookie })).status, 405)
  assert.equal((await check('/media/test', 'GET', { cookie })).status, 204)
  const next = await send('/login', { cookie }, form)
  assert.notEqual(next.headers['set-cookie']![0].split(';')[0], cookie)
  assert.equal((await check('/media/test', 'GET', { cookie })).status, 401)
})
