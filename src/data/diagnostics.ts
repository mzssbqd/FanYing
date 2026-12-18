import { useSyncExternalStore } from 'react'
import { getPrefs } from './store.ts'

// Keep only operation and status codes. Never pass a URL, request data, local
// filenames, a raw exception or the user's search terms to the log.
type Record = { at: number; operation: string; result: string; ms: number; failed: boolean }
let entries: Record[] = []
const listeners = new Set<() => void>()
function publish(rows: Record[]) {
  entries = rows
  listeners.forEach((f) => f())
}
export const clearLog = () => publish([])
export function logEvent(operation: string, result: string, failed = false, start?: number) {
  const { logLevel, privateMode } = getPrefs()
  if (privateMode || logLevel === 'off' || (logLevel === 'error' && !failed)) return
  const ms = start === undefined ? 0 : Math.round(performance.now() - start)
  publish([{ at: Date.now(), operation, result, failed, ms }, ...entries.slice(0, 119)])
}
const subscribe = (fn: () => void) => {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}
export const useLog = () => useSyncExternalStore(subscribe, () => entries)
