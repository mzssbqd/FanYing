import { notify, getPrefs } from './store.ts'
let offline: Promise<ServiceWorkerRegistration> | undefined
export const available = () => window.isSecureContext && 'serviceWorker' in navigator && 'caches' in window
export function startOffline() {
  if (!available()) return
  offline = navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' })
  offline.then(
    (reg) => {
      if (getPrefs().autoUpdate) {
        const announce = () => {
          if (reg.active && reg.waiting && navigator.serviceWorker.controller)
            notify('网页有新版本，可在设置里刷新更新')
        }
        announce()
        reg.addEventListener('updatefound', () => reg.installing?.addEventListener('statechange', announce))
      }
    },
    (e) => notify('离线功能启动失败 · ' + e.message),
  )
}
export async function ensureOffline() {
  if (!available() || !offline) throw Error('离线缓存需要在 localhost 或 HTTPS 站点打开')
  await offline
  if (navigator.serviceWorker.controller) return
  await new Promise<void>((ok, fail) => {
    const timer = setTimeout(() => {
      done()
      fail(Error('网页缓存尚未就绪，请联网刷新后再试'))
    }, 18000)
    const ready = () => {
      done()
      ok()
    }
    function done() {
      clearTimeout(timer)
      navigator.serviceWorker.removeEventListener('controllerchange', ready)
    }
    navigator.serviceWorker.addEventListener('controllerchange', ready)
  })
}
export async function checkUpdate() {
  if (!offline) throw Error('当前浏览器无法使用离线更新')
  const reg = await offline
  await reg.update()
  if (reg.installing) {
    const sw = reg.installing
    await new Promise<void>((ok, fail) =>
      sw.addEventListener('statechange', () => {
        if (sw.state === 'installed' || sw.state === 'activated') ok()
        if (sw.state === 'redundant') fail(Error('下载新版本失败'))
      }),
    )
  }
  if (!reg.waiting) return false
  return true
}
export async function activateUpdate() {
  const reg = await offline
  if (!reg?.waiting) {
    location.reload()
    return
  }
  navigator.serviceWorker.addEventListener('controllerchange', () => location.reload(), { once: true })
  reg.waiting.postMessage('activate')
}
