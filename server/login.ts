import { createHash, randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createServer, get, type IncomingMessage, type ServerResponse } from 'node:http'
import { isAbsolute, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { profileRequest } from './profile-api.ts'
import { profileStore } from './profiles.ts'
import { fromSiteProxy } from './ingress.ts'
import { gateAsk } from './ask-api.ts'

const cookie = '__Host-kazumi'
const flags = '; Path=/; Secure; HttpOnly; SameSite=Lax'
const lifetime = 12 * 60 * 60 * 1000
const template = readFileSync(new URL('login.html', import.meta.url), 'utf8')
const picture = readFileSync(new URL('coast.webp', import.meta.url))
function inlineHash(tag: 'script' | 'style') {
  const source = template.split('<' + tag + '>')[1].split('</' + tag + '>')[0]
  return "'sha256-" + createHash('sha256').update(source.replaceAll('\r\n', '\n')).digest('base64') + "'"
}
const csp =
  "default-src 'none'; img-src 'self' data:; style-src " +
  inlineHash('style') +
  '; script-src ' +
  inlineHash('script') +
  "; form-action 'self'; frame-ancestors 'none'; base-uri 'none'"

// Caddy keeps the account list and hash. Only its private verifier can return 204.
function verify(socketPath: string, authorization: string) {
  return new Promise<boolean>((resolve, reject) => {
    get(
      { socketPath, path: '/verify', headers: { authorization }, signal: AbortSignal.timeout(5000) },
      (reply) => {
        reply.resume()
        if (reply.statusCode === 204) resolve(true)
        else if (reply.statusCode === 401) resolve(false)
        else reject(new Error('登录验证暂不可用'))
      },
    ).on('error', reject)
  })
}

async function formCredentials(req: IncomingMessage) {
  if (req.headers['content-type']?.split(';')[0].trim() !== 'application/x-www-form-urlencoded') return 415
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length
    if (size > 8192) {
      req.resume()
      return 413
    }
    chunks.push(chunk)
  }
  const form = new URLSearchParams(Buffer.concat(chunks).toString())
  const user = form.get('username')
  const password = form.get('password')
  if (!user || !password || user.includes(':') || form.size !== 2 || /[\0\r\n]/.test(user + password))
    return 400
  return { user, authorization: 'Basic ' + Buffer.from(user + ':' + password).toString('base64') }
}

export function loginServer(origin: string, verifySocket: string, profileDir?: string, rename = '') {
  // Keep both the on-disk ID and browser storage scope stable across a login rename.
  // Only the administrator may configure this binding. Retire the former login.
  const [previous, current] = rename.split(':')
  if (rename && (!/^[^:\s]+:[^:\s]+$/.test(rename) || previous === current))
    throw Error('请将 KAZUMI_PROFILE_RENAME 设置为旧登录名:新登录名')
  const binding = rename ? { previous, current } : undefined
  const profiles = profileDir ? profileStore(profileDir) : undefined
  const ask = gateAsk(profileDir)
  const sessions = new Map<string, { expires: number; user: string }>()
  const attempts = new Map<string, { count: number; until: number }>()

  async function handle(req: IncomingMessage, res: ServerResponse) {
    const send = (code: number, body?: string | Buffer) => {
      res.statusCode = code
      res.end(body)
    }
    if (!fromSiteProxy(req, origin, true)) return send(403)
    const url = new URL(req.url!, origin)
    const redirect = (location: string) => {
      res.setHeader('Location', location)
      send(303)
    }
    const page = (status: number, message: string) => {
      res.setHeader('Content-Type', 'text/html; charset=utf-8')
      res.setHeader('Content-Security-Policy', csp)
      send(status, template.replace('<!--error-->', message))
    }
    if (url.pathname === '/login/coast.webp' && req.method === 'GET') {
      res.setHeader('Content-Type', 'image/webp')
      res.setHeader('Cache-Control', 'private, max-age=86400')
      return send(200, picture)
    }

    const token = req.headers.cookie
      ?.split(/;\s*/)
      .find((s) => s.startsWith(cookie + '='))
      ?.slice(cookie.length + 1)
    const current = token && createHash('sha256').update(token).digest('hex')
    const now = Date.now()
    const verifiedUser = () => {
      const session = current ? sessions.get(current) : undefined
      return session && session.expires > Date.now() ? session.user : undefined
    }
    if (url.pathname === '/api/ask') {
      const user = verifiedUser()
      return ask(req, res, origin, binding && user === binding.current ? binding.previous : user)
    }
    if (url.pathname === '/api/profile') return profileRequest(req, res, origin, verifiedUser, profiles, binding)
    const active = !!verifiedUser()
    const authenticate = async (authorization: string) => {
      const client = req.headers['x-kazumi-client']?.toString() || 'unknown'
      let bucket = attempts.get(client)
      if (!bucket || bucket.until <= now) {
        if (attempts.size >= 1024) attempts.delete(attempts.keys().next().value!)
        bucket = { count: 0, until: now + 60000 }
        attempts.set(client, bucket)
      }
      if (bucket.count >= 10) {
        res.setHeader('Retry-After', Math.ceil((bucket.until - now) / 1000))
        return 429
      }
      bucket.count++
      try {
        if (!(await verify(verifySocket, authorization))) return 401
        attempts.delete(client)
        return 204
      } catch {
        // Never pass on a verifier challenge, request headers or internal error details.
        return 503
      }
    }

    // Only the proxy's forward_auth subrequest reaches this path.
    if (url.pathname === '/check' && req.method === 'GET') {
      if (active) return send(204)
      // Browsers can silently replay HTTP auth cached before the switch to forms.
      // A browser must not be logged straight back in by that header after logout.
      const basic = req.headers.authorization
      if (basic && !req.headers['sec-fetch-site'] && req.headers['sec-fetch-mode'] !== 'navigate')
        return send(/^Basic /i.test(basic) ? await authenticate(basic) : 401)
      const path = req.headers['x-forwarded-uri']?.toString().split('?')[0]
      if (
        req.headers['x-forwarded-method'] === 'GET' &&
        (path === '/' || path === '/index.html') &&
        req.headers.accept?.includes('text/html')
      )
        return redirect('/login')
      return send(401)
    }
    if (url.pathname !== '/login' && url.pathname !== '/logout') return send(404)
    if (req.method === 'GET' && url.pathname === '/login') {
      if (active) return redirect('/')
      const failure = url.searchParams.get('error')
      if (failure === 'invalid') return page(200, '账号或密码有误，请重新输入。')
      if (failure === 'limit') return page(429, '尝试次数过多，请稍后再试。')
      if (failure === 'unavailable') return page(503, '登录服务暂不可用，请稍后重试。')
      return page(200, '')
    }
    if (req.method !== 'POST') return send(405)
    if (
      req.headers.origin !== origin ||
      (req.headers['sec-fetch-site'] && req.headers['sec-fetch-site'] !== 'same-origin')
    )
      return send(403)
    if (url.pathname === '/logout') {
      if (current) sessions.delete(current)
      res.setHeader('Set-Cookie', cookie + '=; Max-Age=0' + flags)
      res.setHeader('Clear-Site-Data', '"cache"')
      return redirect('/login')
    }
    const credentials = await formCredentials(req)
    if (typeof credentials === 'number') return send(credentials)
    if (credentials.user === binding?.previous) return redirect('/login?error=invalid')
    const status = await authenticate(credentials.authorization)
    if (status === 401) return redirect('/login?error=invalid')
    if (status !== 204) {
      if (req.headers['sec-fetch-mode'] !== 'navigate') return send(status)
      return redirect(status === 429 ? '/login?error=limit' : '/login?error=unavailable')
    }

    if (current) sessions.delete(current)
    for (const [id, { expires }] of sessions) if (expires <= now) sessions.delete(id)
    if (sessions.size >= 128) sessions.delete(sessions.keys().next().value!)
    const fresh = randomBytes(32).toString('base64url')
    sessions.set(createHash('sha256').update(fresh).digest('hex'), {
      user: credentials.user,
      expires: Date.now() + lifetime,
    })
    res.setHeader('Set-Cookie', cookie + '=' + fresh + flags)
    redirect('/')
  }

  return createServer((req, res) => {
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('Referrer-Policy', 'same-origin')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('X-Frame-Options', 'DENY')
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
    handle(req, res).catch(() => {
      if (res.destroyed) return
      if (res.headersSent) return res.destroy()
      res.writeHead(500)
      res.end()
    })
  })
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { siteOrigin } = await import('./hosting.ts')
  const origin = siteOrigin(process.env.KAZUMI_PUBLIC_ORIGIN)
  const dir = process.env.KAZUMI_RUN_DIR
  if (!dir || !isAbsolute(dir)) throw Error('KAZUMI_RUN_DIR 必须是私有目录的绝对路径')
  const { makeServer } = await import('./index.ts')
  process.umask(0o077)
  const profiles = process.env.KAZUMI_PROFILE_DIR
  if (!profiles || !isAbsolute(profiles)) throw Error('请配置独立的私有资料目录')
  loginServer(origin, join(dir, 'verify.sock'), profiles, process.env.KAZUMI_PROFILE_RENAME).listen(join(dir, 'login.sock'))
  makeServer({ origin }).listen(join(dir, 'web.sock'))
}
