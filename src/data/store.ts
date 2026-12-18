import { account, connect, firstProfile } from './account.ts'
import { useSyncExternalStore } from 'react'
import { type RecordItem, type Show, type Watch, smallShow, watchKey } from './model.ts'
import { cloud, defaults, type Prefs } from './prefs.ts'
import { blank, decodeSnapshot, merge, type Snapshot } from './sync.ts'
import { validateRule, type Rule } from '../rules/engine.ts'

if (cloud && !firstProfile) throw Error('尚未确认登录账号')
const scope = firstProfile ? ':' + firstProfile.scope : ''
const keys = {
  prefs: 'kazumi:prefs' + scope,
  rules: 'kazumi:rules' + scope,
  library: 'kazumi:library' + scope + (firstProfile ? ':' + firstProfile.generation : ''),
  recent: 'kazumi:search' + scope,
} as const
const listeners = new Set<() => void>()
const refresh = () => listeners.forEach((fn) => fn())
const subscribe = (fn: () => void) => {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}
let timer: number
let alertText = ''
export function notify(message: string) {
  alertText = message
  refresh()
  window.clearTimeout(timer)
  timer = window.setTimeout(() => {
    alertText = ''
    refresh()
  }, 3800)
}
const blocked = new Set<string>()
function read<T>(key: string, initial: T, validate?: (data: T) => T): T {
  try {
    const raw = localStorage.getItem(key)
    if (raw === null) return initial
    const parsed = JSON.parse(raw)
    const result = validate ? validate(parsed) : parsed
    blocked.delete(key)
    return result
  } catch {
    blocked.add(key)
    alertText = '无法读取 ' + key + '，已暂停写入以保护原数据'
    return initial
  }
}
function validatePrefs(value: Prefs) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('偏好格式无效')
  for (const [k, v] of Object.entries(value)) {
    if (Object.hasOwn(defaults, k) && typeof v !== typeof defaults[k as keyof Prefs])
      throw Error('偏好类型无效')
  }
  if (
    value.shortcuts !== undefined &&
    (!value.shortcuts ||
      typeof value.shortcuts !== 'object' ||
      Array.isArray(value.shortcuts) ||
      Object.values(value.shortcuts).some((v) => typeof v !== 'string'))
  )
    throw Error('键位格式无效')
  if (
    value.danmakuSources !== undefined &&
    (!Array.isArray(value.danmakuSources) || value.danmakuSources.some((v) => typeof v !== 'string'))
  )
    throw Error('弹幕源无效')
  // Migrate the old catch-all choice once, including users who disabled it.
  if (cloud && !value.danmakuSourcesVersion && value.danmakuSources?.includes('其他'))
    value = { ...value, danmakuSources: [...new Set([...value.danmakuSources, 'Animeko', '爱奇艺'])] }
  return { ...defaults, ...value, shortcuts: { ...defaults.shortcuts, ...value.shortcuts } }
}
const prefsFromStorage = () => read(keys.prefs, defaults, validatePrefs)
const rulesFromStorage = () => read<Rule[]>(keys.rules, [], (v) => v.map(validateRule))
const recentFromStorage = () =>
  read<string[]>(keys.recent, [], (v) => {
    if (!Array.isArray(v) || v.some((x) => typeof x !== 'string')) throw Error('搜索历史无效')
    return v
  })
let prefs = prefsFromStorage()
let rules = rulesFromStorage()
let library = read(keys.library, blank, decodeSnapshot)
if (firstProfile && !blocked.has(keys.library)) {
  library = merge(firstProfile.data, library)
  prefs = { ...prefs, muteWords: library.shield?.text || '' }
  if (!write(keys.library, library)) blocked.add(keys.library)
}
let recent = recentFromStorage()
export const getPrefs = () => prefs
export const getLibrary = () => library
export const getRules = () => rules
export const usePrefs = () => useSyncExternalStore(subscribe, getPrefs)
export const useLibrary = () => useSyncExternalStore(subscribe, getLibrary)
export const useLibraryBlocked = () => useSyncExternalStore(subscribe, () => blocked.has(keys.library))
export const useToast = () => useSyncExternalStore(subscribe, () => alertText)
export const useRules = () => useSyncExternalStore(subscribe, getRules)
export const useRecent = () => useSyncExternalStore(subscribe, () => recent)
function write(key: string, value: unknown) {
  if (blocked.has(key)) {
    notify('本地记录异常，未覆盖已有数据')
    return false
  }
  try {
    localStorage.setItem(key, JSON.stringify(value))
    return true
  } catch {
    notify('未能保存，请检查浏览器存储空间和权限')
    return false
  }
}
export function updatePrefs(patch: Partial<Prefs>) {
  const next = { ...prefs, ...patch }
  if (!write(keys.prefs, next)) return false
  prefs = next
  if (patch.muteWords !== undefined) save({ ...library, shield: { text: next.muteWords, at: Date.now() } })
  refresh()
  return true
}
export function saveRules(value: Rule[]) {
  if (!write(keys.rules, value)) return false
  rules = value
  refresh()
  return true
}
export function setRecent(value: string[]) {
  if (write(keys.recent, value)) {
    recent = value
    refresh()
  }
}
export function remember(q: string) {
  const key = q.trim()
  if (!prefs.privateMode && key) setRecent([key, ...recent.filter((k) => k !== key)].slice(0, 12))
}
function persist(value: Snapshot) {
  if (!write(keys.library, value)) return false
  library = value
  if (value.shield && value.shield.text !== prefs.muteWords) {
    const next = { ...prefs, muteWords: value.shield.text }
    if (write(keys.prefs, next)) prefs = next
  }
  refresh()
  return true
}
export function save(value: Snapshot) {
  if (!persist(value)) return false
  account?.changed()
  return true
}
let onStatusChange: ((v: RecordItem) => void) | undefined
export function onFollowChange(send?: (v: RecordItem) => void) {
  onStatusChange = send
}
export function mark(show: Show, patch: Partial<Omit<RecordItem, 'show' | 'at'>>) {
  const v: RecordItem = {
    ...(library.items[show.id] ?? { favorite: false, watched: false, status: '未收藏' }),
    ...patch,
    at: Date.now(),
    show: smallShow(show),
  }
  const statusChanged = v.status !== (library.items[show.id]?.status || '未收藏')
  if (!save({ ...library, items: { ...library.items, [show.id]: v } })) return false
  if (statusChanged && show.id > 0) onStatusChange?.(v)
  return true
}
export function progress(watch: Watch) {
  if (prefs.privateMode) return
  const key = watchKey(watch.show.id, watch.entry)
  const history = { ...library.history, [key]: { ...watch, show: smallShow(watch.show) } }
  return save({ ...library, history })
}
export function removeHistory(id?: number) {
  if (id === undefined) return save({ ...library, cleared: Date.now(), history: {} })
  const history = { ...library.history }
  for (const [k, v] of Object.entries(history))
    if (v.show.id === id) history[k] = { ...v, deleted: true, at: Date.now() }
  return save({ ...library, history })
}
export function watches(lib: Snapshot, group = true) {
  const rows = Object.values(lib.history)
    .filter((v) => !v.deleted)
    .sort((a, b) => b.at - a.at)
  return group ? rows.filter((w, i) => rows.findIndex((v) => v.show.id === w.show.id) === i) : rows
}
window.addEventListener('storage', (e) => {
  if (e.key === keys.library) {
    library = merge(library, read(keys.library, blank, decodeSnapshot))
    if (cloud && !blocked.has(keys.library)) account?.changed()
  }
  if (e.key === keys.prefs) prefs = prefsFromStorage()
  if (e.key === keys.rules) rules = rulesFromStorage()
  if (e.key === keys.recent) recent = recentFromStorage()
  if (cloud) prefs = { ...prefs, muteWords: library.shield?.text || '' }
  refresh()
})
if (cloud && !blocked.has(keys.library)) connect(getLibrary, persist)
