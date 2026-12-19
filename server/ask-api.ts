import { request, type IncomingMessage, type ServerResponse } from 'node:http'
import { askKeys, configuration, publicSettings } from './ask-keys.ts'
import { resolve } from 'node:path'

export const socketPath = resolve(process.env.KAZUMI_AI_DIR || '.local/ai', 'ask.sock')
export const enabled = process.env.KAZUMI_AI === '1'

export type Turn = { question: string; reply: string; items: { id: number; title: string }[] }
function validTurn(turn: Turn) {
  return typeof turn?.question === 'string' && turn.question.length <= 240 &&
    typeof turn.reply === 'string' && turn.reply.length <= 500 &&
    Array.isArray(turn.items) && turn.items.length <= 5 && Object.keys(turn).length === 3 &&
    turn.items.every(item => Number.isSafeInteger(item?.id) && item.id > 0 && item.id <= 9999999999 &&
      typeof item.title === 'string' && item.title.length <= 128 && Object.keys(item).length === 2)
}

async function readBody(req: IncomingMessage) {
  const parts: Buffer[] = []
  let size = 0
  for await (const part of req.iterator({ destroyOnReturn: false })) {
    if ((size += part.length) > 24576) {
      req.resume()
      return
    }
    parts.push(part)
  }
  try {
    return JSON.parse(Buffer.concat(parts).toString())
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error
  }
}

function questionFrom(data: any) {
  if (typeof data?.question !== 'string' || Object.keys(data).some(k => k !== 'question' && k !== 'history')) return
  const question = data.question.trim()
  if (!question || question.length > 240) return
  if (data.history === undefined) return { question }
  if (Array.isArray(data.history) && data.history.length <= 3 && data.history.every(validTurn))
    return { question, history: data.history as Turn[] }
}

export async function readQuestion(req: IncomingMessage) {
  return questionFrom(await readBody(req))
}

export function gateAsk(profileDir?: string) {
  const keys = enabled && askKeys(profileDir)
  const buckets = new Map<string, { count: number; until: number }>()
  return async (req: IncomingMessage, res: ServerResponse, origin: string, user?: string) => {
    res.setHeader('Cache-Control', 'private, no-store')
    res.setHeader('Content-Type', 'application/json; charset=utf-8')
    function fail(status: number, error: string) {
      res.statusCode = status
      res.end(JSON.stringify({ error }))
    }
    if (!keys) return fail(404, 'AI 检索未启用')
    if (!user) return fail(401, '请先登录')
    if (req.method !== 'POST' || req.headers.origin !== origin || req.headers['x-kazumi'] !== 'web' ||
        req.headers['content-type']?.split(';')[0].trim() !== 'application/json')
      return fail(403, '仅接受本站请求')
    const data = await readBody(req)
    const single = data?.op && Object.keys(data).length === 1
    if (single && data.op === 'delete') {
      keys.set(user)
      return res.end(JSON.stringify(publicSettings()))
    }
    const saved = keys.get(user)
    if (single && data.op === 'status') return res.end(JSON.stringify(publicSettings(saved)))
    const testing = data?.op === 'test'
    const body = testing ? {} : questionFrom(data)
    let config = saved
    if (testing || data?.op === 'save') {
      const next = configuration(data, saved)
      if (typeof next === 'string') return fail(400, next)
      if (!testing) {
        keys.set(user, next)
        return res.end(JSON.stringify(publicSettings(next)))
      }
      config = next
    }
    if (!body) return fail(400, '请输入 1 至 240 个字的问题')
    if (!config) return fail(409, '请先填写 AI 设置')
    const now = Date.now()
    for (const [name, b] of buckets) if (b.until <= now) buckets.delete(name)
    const bucket = buckets.get(user) ?? { count: 0, until: now + 60_000 }
    buckets.set(user, bucket)
    if (++bucket.count > 8) return fail(429, '检索过于频繁，请稍后再试')

    // Only this request's credential crosses the private socket. Keep it out of prompts and history.
    const upstream = request({
      socketPath, method: 'POST', path: testing ? '/test' : '/ask',
      headers: {
        authorization: 'Bearer ' + config.key,
        'x-ai-base': config.baseURL,
        'x-ai-model': encodeURIComponent(config.model),
      },
      signal: AbortSignal.timeout(15500),
    }, reply => {
      res.statusCode = reply.statusCode || 502
      reply.on('error', () => res.destroy())
      reply.pipe(res)
    })
    res.on('close', () => upstream.destroy())
    upstream.on('error', () => {
      if (!res.destroyed && !res.headersSent) fail(503, 'AI 检索暂时不可用，请试试普通搜索')
    })
    upstream.end(JSON.stringify(body))
  }
}
