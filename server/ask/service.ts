import { createServer } from 'node:http'
import { mkdirSync, statSync, unlinkSync } from 'node:fs'
import { dirname } from 'node:path'
import { APICallError } from 'ai'
import { chatModel, testConnection } from './provider.ts'
import { readQuestion, socketPath } from '../ask-api.ts'
import { answer } from './answer.ts'

process.umask(0o077)
mkdirSync(dirname(socketPath), { recursive: true, mode: 0o700 })
if (statSync(socketPath, { throwIfNoEntry: false })?.isSocket()) unlinkSync(socketPath)

let active = 0
createServer(async (req, res) => {
  const fail = (status: number, error: string) => {
    res.statusCode = status
    res.end(JSON.stringify({ error }))
  }
  const testing = req.url === '/test'
  if (req.method !== 'POST' || (!testing && req.url !== '/ask')) return fail(404, '无效请求')
  const controller = new AbortController()
  res.on('close', () => controller.abort())
  const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(14000)])
  const start = Date.now()
  active++
  try {
    if (active > 3) return fail(429, '检索服务繁忙，请稍后再试')
    const key = req.headers.authorization?.match(/^Bearer ([!-~]{1,2048})$/)?.[1]
    if (!key) return fail(403, '缺少 API Key')
    const baseURL = req.headers['x-ai-base']
    const name = req.headers['x-ai-model']
    if (typeof baseURL !== 'string' || typeof name !== 'string') return fail(400, 'AI 配置不完整')
    const model = chatModel({ baseURL, model: decodeURIComponent(name), key })
    if (testing) {
      req.resume()
      if (!await testConnection(model, signal)) return fail(422, '已连接，但模型没有按要求调用工具，请更换支持工具调用的模型')
      return res.end(JSON.stringify({ elapsed: Date.now() - start }))
    }
    const body = await readQuestion(req)
    if (!body) return fail(400, '无效问题')
    const result = await answer(body.question, signal, model, body.history)
    console.info('ask', result.status, Date.now() - start, result.usage)
    res.end(JSON.stringify(result))
  } catch (error) {
    if (controller.signal.aborted) return
    console.warn('ask', Date.now() - start, signal.aborted ? 'timeout' : error instanceof Error ? error.name : 'error')
    if (APICallError.isInstance(error)) {
      if (error.statusCode === 401 || error.statusCode === 403) return fail(422, '认证失败，请检查 API Key 和模型权限')
      if (error.statusCode === 402) return fail(402, '模型服务余额不足，请检查账户')
      if (error.statusCode === 429) return fail(429, '模型请求过于频繁，请稍后再试')
      if (error.statusCode === 404) return fail(422, '未找到接口或模型，请检查 API 地址和模型名称')
      if (error.statusCode === 400 || error.statusCode === 422) return fail(422, '请核对模型名称，并确认模型支持工具调用')
    }
    if (testing) return fail(signal.aborted ? 504 : 502, signal.aborted ? '连接超时，请重试' : '连接失败，请检查 API 地址、网络及接口兼容性')
    fail(signal.aborted ? 504 : 502, signal.aborted ? 'AI 检索超时，请重试或使用普通搜索' : '无法核实检索结果，请重试或使用普通搜索')
  } finally {
    active--
  }
}).listen(socketPath, () => console.info('AI 检索服务已就绪'))
