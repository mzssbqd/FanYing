import { useState, useEffect, type Dispatch, type SetStateAction } from 'react'
// Filter state belongs to one browser history entry. Never put search terms or
// scroll positions in persistent storage just to handle the Back button.
type View = { values: Map<string, unknown>; top: number; rails: Map<string, number> }
const entries = new Map<string, View>()
let current: View
function view() {
  const id = typeof history.state?.kazumi === 'string' ? history.state.kazumi : crypto.randomUUID()
  if (!entries.has(id)) {
    if (entries.size >= 80) entries.delete(entries.keys().next().value!)
    entries.set(id, { values: new Map(), top: 0, rails: new Map() })
  }
  if (!history.state?.kazumi)
    history.replaceState({ ...history.state, kazumi: id, fromSite: !!current }, '', location.href)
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
export function transition() {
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
