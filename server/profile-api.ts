import type { IncomingMessage, ServerResponse } from 'node:http'
import { ServiceError } from './metadata.ts'
import { profileScope, type profileStore } from './profiles.ts'

// Only the private login listener has the verified session. No account header,
// URL parameter or body field can choose which file is opened.
export async function profileRequest(
  req: IncomingMessage,
  res: ServerResponse,
  origin: string,
  verifiedUser: () => string | undefined,
  store?: ReturnType<typeof profileStore>,
  binding?: { previous: string; current: string },
) {
  const reply = (status: number, data: unknown) => {
    res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'private, no-store' })
    res.end(JSON.stringify(data))
  }
  try {
    if (!verifiedUser()) throw new ServiceError('请重新登录', 401)
    if (
      req.method !== 'POST' || req.headers.origin !== origin ||
      req.headers['x-kazumi'] !== 'web' || req.url !== '/api/profile' ||
      (req.headers['sec-fetch-site'] && req.headers['sec-fetch-site'] !== 'same-origin')
    ) throw new ServiceError('仅接受本站请求', 403)
    if (req.headers['content-type']?.split(';')[0].trim() !== 'application/json')
      throw new ServiceError('需要 JSON', 415)
    if (!store) throw new ServiceError('未配置资料存储', 503)
    const chunks: Buffer[] = []
    let size = 0
    for await (const chunk of req.iterator({ destroyOnReturn: false })) {
      size += chunk.length
      if (size > 8 * 1024 * 1024) {
        req.resume()
        throw new ServiceError('资料超过 8 MB', 413)
      }
      chunks.push(chunk)
    }
    const user = verifiedUser()
    if (!user) throw new ServiceError('请重新登录', 401)
    let body
    try {
      body = JSON.parse(Buffer.concat(chunks).toString())
    } catch {
      throw new ServiceError('请求格式有误')
    }
    const owner = binding?.current === user ? binding.previous : user
    if (body?.op === 'identity' && Object.keys(body).length === 1)
      return reply(200, { scope: profileScope(owner) })
    const result = await store(owner, body)
    if (!verifiedUser()) throw new ServiceError('请重新登录', 401)
    reply(200, result.unchanged ? result : { ...result, username: user })
  } catch (e) {
    if (e instanceof ServiceError) reply(e.status, { error: e.message })
    else reply(503, { error: '暂时无法访问服务器资料' })
  }
}
