// Read-only adapter for lib/modules/history/history_sync.dart. Work entirely in
// native keys until the snapshot and every device's journal have been replayed.
export interface NativeHistory {
  bangumiItem: {
    id: number
    name: string
    nameCn: string
    images?: Record<string, string>
    airDate: string
    tags?: { name: string }[]
    ratingScore: number
  }
  lastWatchEpisode: number
  lastWatchTime: number
  lastWatchEpisodeName?: string
  lastSrc: string
  adapterName: string
  entryKind?: string
  progresses: Record<string, { episode: number; road: number; progressMs: number; updatedAtMs: number }>
}
type Base = {
  schemaVersion: number
  histories: NativeHistory[]
  itemVersions?: Record<string, string>
  progressVersions?: Record<string, Record<string, string>>
  deletedVersions?: Record<string, string>
  clearVersion?: string
}
type Event = Pick<
  NativeHistory,
  'bangumiItem' | 'adapterName' | 'entryKind' | 'lastWatchEpisodeName' | 'lastSrc'
> & {
  op: 'clearAll' | 'deleteHistory' | 'upsertWatchState' | 'upsertProgress'
  eventId: string
  updatedAt: number
  entityKey: string
  episode: number
  road: number
  progressMs: number
  carriesWatchState?: boolean
}
const natural = (n: number) => Number.isSafeInteger(n) && n >= 0
const version = (at: number, id: string) => String(at).padStart(16, '0') + '|' + id
function key(row: Pick<NativeHistory, 'bangumiItem' | 'adapterName' | 'entryKind'>) {
  if (!Number.isSafeInteger(row?.bangumiItem?.id) || typeof row.adapterName !== 'string')
    throw Error('原版历史缺少作品或视频源')
  return row.adapterName + row.bangumiItem.id + (row.entryKind === 'offline' ? '::offline' : '::online')
}
function scoped(k: string) {
  return /::(?:online|offline)$/.test(k) ? k : k + '::online'
}
function newer(versions: Map<string, string>, k: string, v: string) {
  if (typeof v !== 'string' || !/^\d{16}\|.+$/.test(v)) throw Error('原版历史版本标识无效')
  if ((versions.get(k) || '') > v) return false
  versions.set(k, v)
  return true
}

export function replayHistory(snapshot: unknown, logs: string[]) {
  const base = (snapshot === undefined ? { schemaVersion: 1, histories: [] } : snapshot) as Base
  if (base?.schemaVersion !== 1 || !Array.isArray(base.histories)) throw Error('无法识别原版历史快照')
  const rows = new Map<string, NativeHistory>()
  const seen = new Map<string, string>(),
    deleted = new Map<string, string>()
  const progress = new Map<string, Map<string, string>>()
  const clear = base.clearVersion || ''
  if (clear && !/^\d{16}\|.+$/.test(clear)) throw Error('原版历史清除标识无效')
  for (const entry of base.histories) {
    rows.set(key(entry), { ...entry, progresses: { ...entry.progresses } })
  }
  for (const [k, v] of Object.entries(base.itemVersions || {})) newer(seen, scoped(k), v)
  for (const [k, v] of Object.entries(base.deletedVersions || {})) newer(deleted, scoped(k), v)
  for (const [old, table] of Object.entries(base.progressVersions || {})) {
    const k = scoped(old)
    const slots = progress.get(k) || new Map<string, string>()
    for (const [n, v] of Object.entries(table)) newer(slots, n, v)
    progress.set(k, slots)
  }
  // The version includes the event ID as a tie breaker, independent of file order.
  const events = new Map<string, Event>()
  for (const text of logs)
    for (const line of text.split(/\r?\n/)) {
      if (!line.trim()) continue
      let e: Event
      try {
        e = JSON.parse(line)
      } catch {
        throw Error('历史增量文件有损坏的 JSON 行，请核对后重新导入')
      }
      if (!natural(e?.updatedAt) || !e.eventId || typeof e.eventId !== 'string')
        throw Error('原版历史事件无效')
      const v = version(e.updatedAt, e.eventId)
      if (v > clear) events.set(v, e)
    }
  for (const v of [...events.keys()].sort()) {
    const e = events.get(v)!
    if (e.op === 'clearAll') {
      rows.clear()
      seen.clear()
      progress.clear()
      deleted.clear()
      continue
    }
    if (e.op === 'deleteHistory') {
      if (!e.entityKey || typeof e.entityKey !== 'string') throw Error('原版历史删除记录无效')
      const k = scoped(e.entityKey)
      if (v >= (seen.get(k) || '') && newer(deleted, k, v)) {
        seen.delete(k)
        rows.delete(k)
        progress.delete(k)
      }
      continue
    }
    if (!['upsertProgress', 'upsertWatchState'].includes(e.op) || !natural(e.episode) || !e.episode)
      throw Error('原版历史事件类型或集号无效')
    const k = key(e)
    if (v <= (deleted.get(k) || '')) continue
    const row: NativeHistory = rows.get(k) || {
      bangumiItem: e.bangumiItem,
      adapterName: e.adapterName,
      entryKind: e.entryKind,
      lastWatchEpisode: e.episode,
      lastWatchTime: e.updatedAt,
      lastSrc: e.lastSrc || '',
      lastWatchEpisodeName: e.lastWatchEpisodeName,
      progresses: {},
    }
    if (e.op === 'upsertProgress') {
      if (!natural(e.road) || !natural(e.progressMs)) throw Error('原版分集进度无效')
      const slots = progress.get(k) || new Map<string, string>()
      if (newer(slots, String(e.episode), v)) {
        row.progresses[e.episode] = {
          episode: e.episode,
          road: e.road,
          progressMs: e.progressMs,
          updatedAtMs: e.updatedAt,
        }
        progress.set(k, slots)
      }
    }
    const legacy =
      !e.eventId.startsWith('local-state:') &&
      (e.carriesWatchState || e.lastSrc != null || e.lastWatchEpisodeName != null)
    if ((e.op === 'upsertWatchState' || legacy) && newer(seen, k, v)) {
      row.bangumiItem = e.bangumiItem
      row.lastWatchEpisode = e.episode
      row.lastWatchTime = e.updatedAt
      if (e.lastSrc) row.lastSrc = e.lastSrc
      if (e.lastWatchEpisodeName) row.lastWatchEpisodeName = e.lastWatchEpisodeName
    }
    rows.set(k, row)
    deleted.delete(k)
  }
  // Native deletions apply only to native rows, never to independent web history.
  return { schemaVersion: 1, histories: [...rows.values()] }
}

export function deviceFiles(xml: string, kind: 'changes' | 'shield') {
  if (/<!DOCTYPE/i.test(xml)) throw Error('不支持包含文档类型声明的目录')
  const doc = new DOMParser().parseFromString(xml, 'application/xml')
  if (doc.documentElement.localName !== 'multistatus' || doc.querySelector('parsererror'))
    throw Error('WebDAV 未返回有效目录')
  const names = new Set<string>()
  const pattern = kind === 'changes' ? /^[\w-]{1,96}\.jsonl$/i : /^[0-9a-f]{32}\.json$/i
  for (const row of doc.getElementsByTagNameNS('*', 'response')) {
    const path = row.getElementsByTagNameNS('*', 'href')[0]?.textContent?.trim()
    if (!path) continue
    const file = decodeURIComponent(path.split('/').at(-1) || '')
    if (pattern.test(file)) names.add(file)
  }
  if (names.size > 64) throw Error('原版设备文件过多，请分批导入本地文件')
  return [...names]
}
