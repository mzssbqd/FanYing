import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { publicURL } from './requests.ts'

const defaults = { baseURL: 'https://api.deepseek.com', model: 'deepseek-flash' }
export type AIConfig = typeof defaults & { key: string }

export function endpoint(value: string) {
  if (!value || value.length > 1024 || /[?#\\]/.test(value)) return
  try {
    const url = publicURL(value.trim())
    if (url.protocol !== 'https:') return
    return url.href.replace(/\/+$/, '').replace(/\/chat\/completions$/, '').replace(/\/+$/, '')
  } catch {
    return
  }
}

export function configuration(data: Record<string, unknown>, saved?: AIConfig): AIConfig | string {
  if (Object.keys(data).some(k => !['op', 'baseURL', 'model', 'key'].includes(k))) return '配置字段无效'
  // Support the original DeepSeek-only settings form during a rolling update.
  const legacy = data.op === 'save' && data.baseURL === undefined && data.model === undefined
  const baseURL = legacy ? defaults.baseURL : typeof data.baseURL === 'string' && endpoint(data.baseURL)
  if (!baseURL) return '请填写公网 HTTPS API 地址，使用标准端口，不含账号、查询参数或片段'
  const model = legacy ? defaults.model : typeof data.model === 'string' && data.model.trim()
  if (!model || model.length > 160 || /[\x00-\x1f\x7f]/.test(model)) return '请填写有效的模型名称'
  if (data.key !== undefined && typeof data.key !== 'string') return '请填写有效的 API Key'
  const input = data.key?.trim()
  if (!input && saved && saved.baseURL !== baseURL) return 'API 地址已更改，请重新填写 API Key'
  const key = input || saved?.key
  if (!key || !/^[!-~]{1,2048}$/.test(key) || (legacy && !/^sk-[a-zA-Z0-9_-]{16,200}$/.test(key)))
    return '请填写有效的 API Key'
  return { baseURL, model, key }
}

export function publicSettings(config?: AIConfig) {
  const { baseURL, model } = config ?? defaults
  return { configured: !!config, baseURL, model }
}

// Only the login service can open these files. Keep secrets out of profile snapshots and backups.
export function askKeys(profileDir?: string) {
  if (!profileDir) {
    // Loopback development server, limited to the life of the process.
    const keys = new Map<string, AIConfig>()
    return {
      get: (user: string) => keys.get(user),
      set(user: string, value?: AIConfig) {
        if (value) keys.set(user, value)
        else keys.delete(user)
      },
    }
  }
  const secret = process.env.KAZUMI_AI_SECRET
  if (!secret || !/^[a-f0-9]{64}$/i.test(secret)) throw Error('请配置独立的 KAZUMI_AI_SECRET')
  const master = Buffer.from(secret, 'hex')
  const dir = join(profileDir, 'ai-keys')
  const path = (user: string) => join(dir, createHash('sha256').update(user).digest('hex'))
  return {
    get(user: string) {
      const file = path(user)
      if (!existsSync(file)) return
      const data = readFileSync(file)
      const cipher = createDecipheriv('aes-256-gcm', master, data.subarray(0, 12))
      cipher.setAAD(Buffer.from(user))
      cipher.setAuthTag(data.subarray(12, 28))
      const raw = Buffer.concat([cipher.update(data.subarray(28)), cipher.final()]).toString()
      // Existing files contain only a DeepSeek key. Upgrade on the next save.
      return raw.startsWith('sk-') ? { ...defaults, key: raw } : JSON.parse(raw) as AIConfig
    },
    set(user: string, value?: AIConfig) {
      const file = path(user)
      if (!value) return rmSync(file, { force: true })
      mkdirSync(dir, { recursive: true, mode: 0o700 })
      const iv = randomBytes(12)
      const cipher = createCipheriv('aes-256-gcm', master, iv)
      cipher.setAAD(Buffer.from(user))
      const data = Buffer.concat([cipher.update(JSON.stringify(value)), cipher.final()])
      const temp = file + '.' + iv.toString('hex')
      writeFileSync(temp, Buffer.concat([iv, cipher.getAuthTag(), data]), { mode: 0o600, flag: 'wx' })
      try {
        renameSync(temp, file)
      } finally {
        rmSync(temp, { force: true })
      }
    },
  }
}
