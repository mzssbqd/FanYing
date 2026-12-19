import { useState, useEffect, type Dispatch, type SetStateAction } from 'react'
// Filter state belongs to one browser history entry. Never put search terms or
// scroll positions in persistent storage just to handle the Back button.
type View = { page: string; values: Map<string, unknown>; top: number; rails: Map<string, number> }
const entries = new Map<string, View>()
let current: View
function view() {
  const id = typeof history.state?.kazumi === 'string' ? history.state.kazumi : crypto.randomUUID()
  if (!entries.has(id)) {
    if (entries.size >= 80) entries.delete(entries.keys().next().value!)
    entries.set(id, { page: location.hash.slice(2).split(/[/?]/)[0], values: new Map(), top: 0, rails: new Map() })
  }
  if (!history.state?.kazumi)
    history.replaceState({ ...history.state, kazumi: id, fromSite: !!current, previousPage: current?.page }, '', location.href)
  return entries.get(id)!
}
export function initNavigation(home: string) {
  if (!location.hash) history.replaceState({ fromSite: false }, '', '#/' + home)
  history.scrollRestoration = 'manual'
  current = view()
}
export function useView<T>(name: string, initial: T): [T, Dispatch<SetStateAction<T>>] {
  const entry = current
  const [value, set] = useState<T>(() => (entry.values.has(name) ? (entry.values.get(name) as T) : initial))
  useEffect(() => {
    entry.values.set(name, value)
  }, [name, value, entry])
  return [value, set]
}
// Settings tabs share one Back destination, even after a reload.
export function switchSettingsTab(event: MouseEvent) {
  if (event.defaultPrevented || event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
  const link = event.target instanceof Element && event.target.closest('a')
  if (!link || !/^#\/settings(?:\?|$)/.test(link.getAttribute('href') || '')) return
  event.preventDefault()
  if (location.hash === link.hash) return
  const oldURL = location.href
  history.replaceState(history.state, '', link.hash)
  window.dispatchEvent(new HashChangeEvent('hashchange', { oldURL, newURL: location.href }))
}

export function transition() {
  if (entries.get(history.state?.kazumi) === current) {
    // Replacing a settings tab starts at the top without evicting other history entries.
    current.top = 0
    return
  }
  current.top = scrollY
  document
    .querySelectorAll<HTMLElement>('[data-rail]')
    .forEach((el) => current.rails.set(el.dataset.rail!, el.scrollLeft))
  current = view()
}
export function restore() {
  const target = current
  const top = target.top
  const frame = requestAnimationFrame(() => {
    scrollTo({ top, behavior: 'instant' })
    document
      .querySelectorAll<HTMLElement>('[data-rail]')
      .forEach((el) => (el.scrollLeft = target.rails.get(el.dataset.rail!) || 0))
  })
  if (top === 0 && !target.rails.size) return () => cancelAnimationFrame(frame)
  const observer = new ResizeObserver(() => {
    if (top && target === current) scrollTo({ top, behavior: 'instant' })
    document.querySelectorAll<HTMLElement>('[data-rail]').forEach((el) => {
      const x = target.rails.get(el.dataset.rail!)
      if (x) el.scrollLeft = x
    })
  })
  const clean = () => {
    observer.disconnect()
    for (const event of ['pointerdown', 'wheel', 'keydown', 'touchstart'])
      window.removeEventListener(event, clean)
  }
  observer.observe(document.body)
  for (const event of ['pointerdown', 'wheel', 'keydown', 'touchstart'])
    window.addEventListener(event, clean, { passive: true })
  const timer = setTimeout(clean, 4000)
  return () => {
    cancelAnimationFrame(frame)
    clearTimeout(timer)
    clean()
  }
}
