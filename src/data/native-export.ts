import type { Watch } from './model.ts'
import type { Snapshot } from './sync.ts'

// Native exports are additive, independent device files. The browser has neither
// the original device identity nor its deletion clocks, so never emit deletes.
export function nativeExport(data: Snapshot, kind: 'changes' | 'shield', id: string = crypto.randomUUID()) {
  if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id)) throw Error('无效的导出设备标识')
  if (kind === 'shield') {
    const deviceId = id.replaceAll('-', '')
    const words = (data.shield?.text ?? '')
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean)
    const rules = new Set(words.filter((rule) => rule.length <= 64 && !rule.includes('\r')))
    if (!rules.size) throw Error('没有符合原版格式的屏蔽词')
    // Match the original repository's import policy for missing per-rule clocks.
    const entries = [...rules].sort().map((rule) => ({ rule, updatedAt: 0, deviceId, deleted: false }))
    return {
      file: deviceId + '.json',
      text: JSON.stringify({ version: 1, entries }),
      count: entries.length,
      skipped: words.length - entries.length,
    }
  }

  // Native online history keeps a single lastSrc per adapter/show, then one
  // progress slot per episode. Do not attach another source's progress to it.
  const active = Object.values(data.history)
    .filter((w) => !w.deleted && w.at > data.cleared)
    .sort((a, b) => b.at - a.at)
  const sources = new Map<string, string>()
  const slots = new Set<string>()
  const lines: string[] = []
  for (const watch of active) {
    const { show, entry, at, seconds } = watch
    if (!canExport(watch)) continue
    const entityKey = entry.rule + show.id + '::online'
    const episode = entry.episode + 1
    const slot = entityKey + ':' + episode
    if (slots.has(slot) || (sources.has(entityKey) && sources.get(entityKey) !== entry.source)) continue
    sources.set(entityKey, entry.source)
    slots.add(slot)
    const base = {
      deviceId: id,
      updatedAt: at,
      entityKey,
      entryKind: 'online',
      adapterName: entry.rule,
      episode,
      bangumiItem: {
        id: show.id,
        type: 2, // Bangumi animation subjects
        name: show.original,
        nameCn: show.title,
        airDate: show.date,
        ratingScore: show.score,
        rank: show.rank,
        images: show.cover && !/[?#]/.test(show.cover) ? { common: show.cover } : {},
        tags: show.tags.map((name) => ({ name })),
      },
    }
    const seq = lines.length + 1
    lines.push(
      JSON.stringify({
        ...base,
        eventId: id + ':' + seq,
        seq,
        op: 'upsertProgress',
        road: entry.road,
        progressMs: Math.round(seconds * 1000),
      }),
      JSON.stringify({
        ...base,
        eventId: id + ':' + (seq + 1),
        seq: seq + 1,
        op: 'upsertWatchState',
        lastSrc: entry.source,
        lastWatchEpisodeName: entry.label,
        carriesWatchState: true,
      }),
    )
  }
  if (!slots.size) throw Error('没有符合原版格式的在线正片进度')
  return { file: id + '.jsonl', text: lines.join('\n') + '\n', count: slots.size, skipped: active.length - slots.size }
}

function canExport({ show, entry, at, seconds }: Watch) {
  if (
    show.id <= 0 || entry.special || !entry.rule.trim() ||
    !Number.isSafeInteger(at) || !Number.isSafeInteger(entry.episode + 1) ||
    !Number.isSafeInteger(Math.round(seconds * 1000))
  ) return false
  // Keep opaque source IDs and ordinary paths. Never publish local handles,
  // authentication parameters, fragments or embedded URL credentials.
  const src = entry.source
  if (!src.trim() || /[?#\\\s@]/.test(src) || src.startsWith('//')) return false
  return !/^[a-z][a-z0-9+.-]*:/i.test(src) || /^https?:\/\/[^/]+/i.test(src)
}
