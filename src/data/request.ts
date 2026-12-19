import { ruleURL } from '../rules/repository.ts'
import { cloud, hosted } from './prefs.ts'
import { getPrefs } from './store.ts'
import { logEvent } from './diagnostics.ts'
import { useEffect, useState, useSyncExternalStore } from 'react'

const network = (fn: () => void) => {
  window.addEventListener('online', fn)
  window.addEventListener('offline', fn)
  return () => {
    window.removeEventListener('online', fn)
    window.removeEventListener('offline', fn)
  }
}
export const useOnline = () => useSyncExternalStore(network, () => navigator.onLine)
export function message(e: unknown) {
  return e instanceof Error ? e.message : String(e)
}
export async function request<T>(action: string, payload: unknown = {}, signal?: AbortSignal): Promise<T> {
  const start = performance.now()
  let status = 0
  const rules = cloud && !(payload as { mirror?: boolean } | null)?.mirror && ruleURL(action, payload)
  try {
    const res = rules
      ? await fetch(rules, {
          credentials: 'omit',
          referrerPolicy: 'no-referrer',
          redirect: 'error',
          signal:
            signal && typeof AbortSignal.any === 'function'
              ? AbortSignal.any([AbortSignal.timeout(14000), signal])
              : (signal ?? AbortSignal.timeout(14000)),
        })
      : await fetch('/api/' + action, {
          method: 'POST',
          ...(((cloud && action === 'webdav') || action === 'ask') && {
            redirect: 'error' as const, mode: 'same-origin' as const, cache: 'no-store' as const,
          }),
          // With no-referrer WebKit otherwise sends Origin: null for same-origin POSTs.
          ...(action === 'ask' && { referrerPolicy: 'same-origin' as const }),
          headers: {
            'content-type': 'application/json',
            'X-Kazumi': 'web',
            ...(!hosted && getPrefs().catalogProxy && { 'X-Kazumi-Proxy': '1' }),
          },
          body: JSON.stringify(payload),
          signal,
        })
    status = res.status
    if (!res.ok) {
      if (rules) throw Error('规则仓库返回 HTTP ' + status + '，可在设置中切换镜像')
      const msg = await res.text()
      throw Error(
        msg.startsWith('{')
          ? (JSON.parse(msg).error ?? '请求失败 ' + res.status)
          : '服务暂时不可用 (' + res.status + ')',
      )
    }
    const result = await res.json()
    logEvent(action, 'HTTP ' + status, false, start)
    return result
  } catch (e) {
    if (!signal?.aborted)
      logEvent(
        action,
        status ? (status < 300 ? '响应格式错误' : 'HTTP ' + status) : '网络不可用',
        true,
        start,
      )
    if (!status && !signal?.aborted)
      throw Error(
        navigator.onLine
          ? rules
            ? '无法连接规则仓库，可在设置中切换镜像'
            : hosted
              ? '暂时无法连接站点，请稍后重试'
              : '无法连接本机服务，请检查服务是否运行'
          : '设备已离线，可在离线缓存中继续观看',
        { cause: e },
      )
    throw e
  }
}
export function useData<T>(action: string, payload: unknown = {}, enabled = true, timeoutMs = 0) {
  const key = JSON.stringify(payload)
  const [refresh, setRefresh] = useState(0)
  const [state, set] = useState<{ key?: string; data?: T; error?: string }>({})
  useEffect(() => {
    if (!enabled) return
    const ac = new AbortController()
    set({})
    const timer = timeoutMs ? window.setTimeout(() => {
      ac.abort()
      set({ key, error: '读取资料超时，请检查网络后重试' })
    }, timeoutMs) : undefined
    request<T>(action, JSON.parse(key), ac.signal).then(
      (data) => {
        if (!ac.signal.aborted) set({ key, data })
      },
      (err) => {
        if (!ac.signal.aborted) set({ key, error: message(err) })
      },
    ).finally(() => window.clearTimeout(timer))
    return () => {
      window.clearTimeout(timer)
      ac.abort()
    }
  }, [action, key, enabled, refresh, timeoutMs])
  const result = state.key === key && enabled ? state : {}
  return { ...result, loading: enabled && state.key !== key, retry: () => setRefresh((v) => v + 1) }
}
export function saveFile(content: Blob | string, name: string, type = 'application/json') {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(typeof content === 'string' ? new Blob([content], { type }) : content)
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 30000)
}
