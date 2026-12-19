import { films, index, type Show } from './model.ts'
import type { Snapshot } from './sync.ts'
import backgrounds from './backgrounds.json' with { type: 'json' }

export const dayMs = 86400000
export const dayNumber = (now = Date.now()) => Math.floor((now + 8 * 3600000) / dayMs)
export const sections = ['当季焦点', '近期佳作', '经典必看', '猜你喜欢', '遗珠推荐']
export type Feature = { show: Show; image: string; section?: string; focus?: number; duration?: number }
export type Rotation = { day: number; ids: number[] }
export const mazeRoot = 'https://static.tvmaze.com/uploads/images/original_untouched/'
export const stills: Record<number, string> = backgrounds
export const originals: Feature[] = films.map(f => ({
  show: { ...index.get(f.id)!, title: f.title, summary: f.line },
  image: index.get(f.id)!.cover, focus: f.focus, duration: f.duration,
}))

export function eligible(lib: Snapshot, id: number) {
  const item = lib.items[id]
  return !item?.watched && item?.status !== '看过' && item?.status !== '抛弃'
}

export function lineup(day: number, fresh: Feature[], lib: Snapshot, privacy: boolean,
  recent: Rotation[], failed: Set<number>) {
  const pool = new Map<number, Feature>()
  for (const [key, path] of Object.entries(stills)) {
    const show = index.get(+key)
    if (show) pool.set(show.id, { show, image: mazeRoot + path })
  }
  for (const f of [...originals, ...fresh]) pool.set(f.show.id, f)
  const preferences = new Map<string, number>()
  function like(s: Show, weight: number) {
    for (const t of s.tags) preferences.set(t, (preferences.get(t) || 0) + weight)
  }
  if (!privacy) {
    for (const r of Object.values(lib.items)) {
      if (r.favorite || ['在看', '想看'].includes(r.status)) like(r.show, r.favorite ? 3 : 1)
    }
    const seen = new Set<number>()
    for (const w of Object.values(lib.history)) if (!w.deleted && !seen.has(w.show.id)) {
      like(w.show, 1)
      seen.add(w.show.id)
    }
  }
  const selected = recent.find(r => r.day === day)?.ids
  const lastWeek = new Set(recent.filter(r => r.day < day && r.day >= day - 7).flatMap(r => r.ids))
  const today = new Date(day * dayMs)
  const quarter = Date.UTC(today.getUTCFullYear(), 3 * Math.floor(today.getUTCMonth() / 3), 1)
  const candidates = [...pool.values()].filter(({ show }) => !failed.has(show.id) && eligible(lib, show.id))
  // Keep a stable order within a Beijing day, including when only reserve images are available.
  const interest = (s: Show) => s.tags.reduce((sum, tag) => sum + (preferences.get(tag) || 0), 0)
  const tie = (id: number) => (Math.imul(id ^ Math.imul(day, 0x9e3779b1), 0x85ebca6b) >>> 0) / 2 ** 32
  const result: Feature[] = []
  for (const [slot, name] of sections.entries()) {
    const score = ({ show: s, section }: Feature) => {
      if (selected?.[slot] === s.id) return 1000
      if (selected?.includes(s.id)) return -1000
      const premiered = Date.parse(s.date)
      const age = day - premiered / dayMs
      const rating = s.score || 0
      const affinity = interest(s)
      const match = [premiered >= quarter && age >= 0, age >= 0 && age <= 731 && rating >= 7,
        age > 731 && rating >= 8, affinity > 0, rating >= 7 && !!s.votes && s.votes < 5000][slot]
      return (lastWeek.has(s.id) ? -100 : 0) + (section === name && slot !== 3 ? 10 : match ? 5 : 0) +
        (slot === 3 ? Math.min(9, affinity) : 0) + tie(s.id + slot)
    }
    if (!candidates.length) break
    candidates.sort((a, b) => score(b) - score(a))
    const choice = candidates.shift()!
    const section = slot === 3 && interest(choice.show) ? name :
      choice.section === sections[3] ? undefined : choice.section
    result.push({ ...choice, section })
  }
  return result
}
