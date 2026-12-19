import { createDeepSeek } from '@ai-sdk/deepseek'
import { createOpenAICompatible } from '@ai-sdk/openai-compatible'
import { generateText, tool, type LanguageModel } from 'ai'
import { z } from 'zod'
import { limited, outgoing } from '../network.ts'
import { endpoint, type AIConfig } from '../ask-keys.ts'

// Use the same checked DNS lookup as other user-defined services. Never redirect credentials.
export function chatModel(config: AIConfig, send = outgoing) {
  const { baseURL, model, key: apiKey } = config
  if (!baseURL || endpoint(baseURL) !== baseURL) throw Error('无效 API 地址')
  const fetch: typeof globalThis.fetch = async (url, init) => {
    if (String(url) !== baseURL + '/chat/completions' || typeof init?.body !== 'string')
      throw Error('无效的模型请求')
    const res = await send(String(url), {
      method: 'POST', body: init.body, signal: init.signal ?? undefined, noRedirect: true,
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + apiKey },
    })
    const body = await limited(res, 1024 * 1024)
    return new Response(body, { status: res.status, headers: { 'content-type': 'application/json' } })
  }
  const options = { baseURL, apiKey, fetch }
  return new URL(baseURL).hostname === 'api.deepseek.com'
    ? createDeepSeek(options).chat(model)
    : createOpenAICompatible({ ...options, name: 'custom' }).chatModel(model)
}

export async function testConnection(model: LanguageModel, abortSignal: AbortSignal) {
  const result = await generateText({
    model, abortSignal, maxRetries: 0, maxOutputTokens: 128,
    providerOptions: { deepseek: { thinking: { type: 'disabled' } } },
    prompt: 'Call the ping tool once to test the connection.',
    tools: { ping: tool({ inputSchema: z.object({}) }) },
    toolChoice: { type: 'tool', toolName: 'ping' },
  })
  return result.toolCalls.some(call => call.toolName === 'ping' && !call.invalid)
}
