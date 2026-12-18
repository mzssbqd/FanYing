import type { NativeHistory } from './native.ts'
import type { RecordItem, Watch, Show } from './model.ts'
import { statuses, smallShow, shelf, watchKey } from './model.ts'
export interface Snapshot {
  schema: 1
  items: Record<number, RecordItem>
  history: Record<string, Watch>
  cleared: number
  shield?: { text: string; at: number }
}
export const blank: Snapshot = { schema: 1, items: {}, history: {}, cleared: 0 }
const validTime = (t: unknown) => typeof t === 'number' && Number.isFinite(t) && t >= 0 && t <= 8.64e15
function checkShow(s: Show) {
  if (
    !s ||
    !Number.isSafeInteger(s.id) ||
    typeof s.title !== 'string' ||
    typeof s.cover !== 'string' ||
    !Number.isSafeInteger(s.eps) ||
    s.eps < 0 ||
    (s.score !== undefined && (!validTime(s.score) || s.score > 10)) ||
    (s.rank !== undefined && !validTime(s.rank)) ||
    !Array.isArray(s.tags) ||
    s.tags.some((t) => typeof t !== 'string') ||
    typeof s.original !== 'string' ||
    typeof s.date !== 'string' ||
    typeof s.kind !== 'string' ||
    (s.cover && !/^https:\/\/(?:lain|cdn)\.bgm\.tv\//.test(s.cover))
  )
    throw Error('作品信息无效')
}
export function decodeSnapshot(data: Snapshot) {
  const dictionary = (v: unknown) => v && typeof v === 'object' && !Array.isArray(v)
  if (
    !data ||
    data.schema !== 1 ||
    !dictionary(data.items) ||
    !dictionary(data.history) ||
    !validTime(data.cleared)
  )
    throw Error('请使用 Kazumi Web 的备份')
  for (const [id, v] of Object.entries(data.items)) {
    checkShow(v.show)
    if (
      String(v.show.id) !== id ||
      !validTime(v.at) ||
      !statuses.includes(v.status) ||
      typeof v.watched !== 'boolean' ||
      typeof v.favorite !== 'boolean' ||
      (v.note !== undefined && typeof v.note !== 'string') ||
      (v.rating !== undefined && (!validTime(v.rating) || v.rating > 10 || !Number.isInteger(v.rating)))
    )
      throw Error('清单数据无效')
  }
  for (const [key, h] of Object.entries(data.history)) {
    checkShow(h.show)
    const e = h.entry
    if (
      e?.special &&
      (!Number.isSafeInteger(e.special.kind) ||
        e.special.kind < 1 ||
        e.special.kind > 6 ||
        !Number.isSafeInteger(e.special.index) ||
        e.special.index < 0 ||
        (e.special.id !== undefined && !Number.isSafeInteger(e.special.id)))
    )
      throw Error('特别篇数据无效')
    if (
      !e ||
      ![e.label, e.source, e.rule, e.title].every((v) => typeof v === 'string') ||
      !Number.isSafeInteger(e.road) ||
      e.road < 0 ||
      !Number.isSafeInteger(e.episode) ||
      e.episode < 0 ||
      typeof h.complete !== 'boolean' ||
      (h.deleted !== undefined && typeof h.deleted !== 'boolean') ||
      ![h.at, h.seconds, h.duration].every(validTime) ||
      key !== watchKey(h.show.id, e)
    )
      throw Error('历史记录无效')
  }
  if (data.shield && (!validTime(data.shield.at) || typeof data.shield.text !== 'string'))
    throw Error('屏蔽词数据无效')
  return data
}
// A deletion is a versioned record. Older backups must not resurrect removed history.
export function merge(a: Snapshot, b: Snapshot): Snapshot {
  const out = {
    ...a,
    items: { ...a.items },
    history: { ...a.history },
    cleared: Math.max(a.cleared, b.cleared),
  }
  for (const item of Object.values(b.items)) {
    if ((out.items[item.show.id]?.at ?? -1) < item.at) out.items[item.show.id] = item
  }
  for (const [key, item] of Object.entries(b.history))
    if ((out.history[key]?.at ?? -1) < item.at) out.history[key] = item
  for (const [key, item] of Object.entries(out.history)) if (item.at <= out.cleared) delete out.history[key]
  if (b.shield && (!a.shield || b.shield.at > a.shield.at)) out.shield = b.shield
  return out
}
export function fromSelections(value: unknown, previous: Snapshot) {
  const rows = (value as { selections?: unknown })?.selections
  if (!Array.isArray(rows)) throw Error('清单需要 selections 数组')
  const items = { ...previous.items }
  for (const row of rows) {
    const show = shelf.find((s) => s.key === row?.id)
    if (!show || typeof row.watched !== 'boolean' || typeof row.favorite !== 'boolean')
      throw Error('无法识别清单中的作品或标记')
    items[show.id] = {
      ...(items[show.id] ?? { show: smallShow(show), status: '未收藏' }),
      watched: row.watched,
      favorite: row.favorite,
      at: Date.now(),
    }
  }
  return { ...previous, items }
}
export function toSelections(s: Snapshot) {
  return {
    selections: shelf
      .filter((show) => s.items[show.id])
      .map((show) => {
        const { watched, favorite, at } = s.items[show.id]
        return { id: show.key, title: show.title, watched, favorite, updatedAt: new Date(at).toISOString() }
      }),
  }
}

export type Areas = { history: boolean; items: boolean; shield: boolean }
export const allAreas: Areas = { history: true, items: true, shield: true }
export function combine(local: Snapshot, other: Snapshot, areas: Areas) {
  const merged = merge(local, other)
  return {
    ...local,
    ...(areas.items && { items: merged.items }),
    ...(areas.history && { history: merged.history, cleared: merged.cleared }),
    ...(areas.shield && merged.shield && { shield: merged.shield }),
  }
}

export function backupFromFile(value: unknown, local: Snapshot = blank, privateServer = false): Snapshot {
  if (!value || typeof value !== 'object') throw Error('无效的备份文件')
  if ('selections' in value) {
    const selected = fromSelections(value, blank)
    for (const [id, row] of Object.entries(selected.items)) {
      const previous = local.items[+id]
      if (previous)
        selected.items[+id] = { ...previous, watched: row.watched, favorite: row.favorite, at: row.at }
    }
    return selected
  }
  if ('schema' in value) return decodeSnapshot(value as Snapshot)
  if ('version' in value && value.version === 1 && 'entries' in value && Array.isArray(value.entries)) {
    const entries = value.entries
    if (
      entries.some(
        (e) =>
          typeof e?.rule !== 'string' ||
          !e.rule ||
          e.rule.length > 64 ||
          /[\r\n]/.test(e.rule) ||
          !validTime(e.updatedAt) ||
          typeof e.deleted !== 'boolean' ||
          (e.deviceId !== undefined && typeof e.deviceId !== 'string'),
      )
    )
      throw Error('屏蔽词备份无效')
    const words = new Set(local.shield?.text.split('\n').filter(Boolean) ?? [])
    let at = local.shield?.at || 0
    // Native shield lists retain tombstones. Resolve device ties per word before
    // merging with the independent web filter list.
    const latest = new Map<string, (typeof entries)[number]>()
    for (const entry of entries) {
      const prev = latest.get(entry.rule)
      if (
        !prev ||
        entry.updatedAt > prev.updatedAt ||
        (entry.updatedAt === prev.updatedAt &&
          ((entry.deviceId ?? '') > (prev.deviceId ?? '') ||
            (entry.deviceId === prev.deviceId && entry.deleted)))
      )
        latest.set(entry.rule, entry)
    }
    for (const entry of latest.values()) {
      if (entry.deleted) {
        if (entry.updatedAt >= (local.shield?.at || 0)) words.delete(entry.rule)
      } else words.add(entry.rule)
      at = Math.max(at, entry.updatedAt)
    }
    return { ...blank, shield: { text: [...words].join('\n'), at: Math.max(Date.now(), at) } }
  }
  // Native Kazumi history/snapshot.json uses one-based episode numbers and milliseconds.
  if (!(
    'schemaVersion' in value &&
    value.schemaVersion === 1 &&
    'histories' in value &&
    Array.isArray(value.histories)
  ))
    throw Error('无法识别备份格式')
  const history: Snapshot['history'] = {}
  for (const row of value.histories as NativeHistory[]) {
    const b = row.bangumiItem
    const url = b.images?.common || b.images?.large || ''
    const show: Show = {
      id: b.id,
      title: b.nameCn || b.name,
      original: b.name || '',
      date: b.airDate || '',
      kind: '',
      eps: 0,
      score: b.ratingScore,
      cover: /^https:\/\/(?:lain|cdn)\.bgm\.tv\//.test(url) ? url : '',
      tags: (b.tags || []).map((t) => t.name),
    }
    const episodes = Object.values(row.progresses || {})
    if (!episodes.some((p) => p.episode === row.lastWatchEpisode))
      episodes.push({
        episode: row.lastWatchEpisode,
        road: 0,
        progressMs: 0,
        updatedAtMs: row.lastWatchTime,
      })
    for (const p of episodes) {
      const last = p.episode === row.lastWatchEpisode
      const entry = {
        rule: row.adapterName,
        // Native offline file names must never become online adapter paths on re-export.
        source: privateServer && row.entryKind === 'offline' ? '' : row.lastSrc || '',
        title: show.title,
        road: p.road,
        episode: p.episode - 1,
        label: (last && row.lastWatchEpisodeName) || '第 ' + p.episode + ' 集',
      }
      history[watchKey(show.id, entry)] = {
        show,
        entry,
        seconds: p.progressMs / 1000,
        duration: 0,
        complete: false,
        at: last
          ? Math.max(row.lastWatchTime, p.updatedAtMs || 0)
          : p.updatedAtMs || Math.max(1, row.lastWatchTime - 1),
      }
    }
  }
  return decodeSnapshot({ ...blank, history })
}
export type BgmItem = { show: Show; at: number; type: number; rate: number }
export function fromBangumi(rows: BgmItem[], local: Snapshot, priority: 'local' | 'remote' | 'latest') {
  const items = { ...local.items }
  for (const row of rows) {
    const { show, at, rate, type } = row
    if (!Number.isInteger(type) || type < 1 || type > 5 || !validTime(at)) throw Error('Bangumi 记录不完整')
    const item = items[show.id]
    if (
      item?.status &&
      item.status !== '未收藏' &&
      (priority === 'local' || (priority === 'latest' && item.at > at))
    )
      continue
    items[show.id] = {
      ...item,
      show: smallShow(show),
      at: Math.max(item?.at || 0, at),
      status: statuses[type],
      favorite: item?.favorite || false,
      watched: item?.watched || type === 2,
      rating: rate || item?.rating,
    }
  }
  return decodeSnapshot({ ...local, items })
}
