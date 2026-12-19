import { index, normalize, type Show } from '../../src/data/model.ts'
import type { Turn } from '../ask-api.ts'
import { publicCatalog } from '../hosting.ts'
import { metadata } from '../metadata.ts'
import { seriesFor, type Series } from './series.ts'
import { matches, project, recommend, retrieve, type Candidate, type Query } from './retrieve.ts'

type Episode = { ep?: number; sort: number; airdate?: string }
type Schedule = { latest?: string; next?: string }
type Context = { rows: Candidate[]; offline: boolean; subject?: string; schedule?: Schedule; ambiguous?: boolean; series?: Series; missingSeason?: number }
export function today() {
  return new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10)
}
export function scheduleOf(episodes: Episode[], day: string): Schedule {
  const dates = episodes.filter(e => e.airdate && /^\d{4}-\d{2}-\d{2}$/.test(e.airdate) &&
    Number.isFinite(e.ep ?? e.sort)).sort((a, b) => a.airdate!.localeCompare(b.airdate!))
  const label = (e?: Episode) => e ? '第 ' + (e.ep ?? e.sort) + ' 集 · ' + e.airdate : undefined
  return {
    latest: label(dates.findLast(e => e.airdate! <= day)),
    next: label(dates.find(e => e.airdate! > day)),
  }
}
function row(s: Show, n: number): Candidate {
  const show = project(s)
  return { show, source: show, evidence: 'E' + n }
}

export async function contextFor(query: Query, history: Turn[], signal: AbortSignal, load = publicCatalog, overview = false): Promise<Context> {
  const empty = { rows: [], offline: false }
  if (query.intent === 'chat') return empty
  const search = !query.intent || query.intent === 'search'
  const previous = history.findLast(turn => turn.items.length)?.items ?? []
  const reference = previous.find(item => item.id === query.subjectId) ??
    (query.title ? previous.find(item => normalize(item.title) === normalize(query.title!)) :
      previous.length === 1 ? previous[0] : undefined)
  const seen = new Set(history.flatMap(turn => turn.items.map(item => item.id)))
  if (search && !overview && !query.title && !query.season) return retrieve(query, signal, load, seen)
  const anchor = query.intent === 'similar'
    ? { title: query.title, season: query.season, tags: [], clues: [], related: [] } : query
  if (!reference && !query.title && previous.length > 1) return { ...empty, ambiguous: true }
  const fetchPublic: typeof load = (url, init) => load(url, {
    ...init, signal: AbortSignal.any([signal, AbortSignal.timeout(2500)]),
  })
  const detail = async (id: number) => {
    const s = await metadata('detail', { id }, {}, fetchPublic) as Show
    if (s.id !== id || !s.title) throw Error('unexpected subject')
    return s
  }
  let current: Context = empty
  try {
    // Rebuild facts from the catalogue, never from a title, URL or date supplied by chat history.
    const prior = reference && !query.title ? index.get(reference.id) ?? await detail(reference.id) : undefined
    const title = query.title || prior?.title
    const series = title && (overview || search || query.season || (query.intent === 'discuss' && query.title))
      ? await seriesFor(title, signal, load) : undefined
    if (series) {
      const targets = query.season ? series.main.filter(entry => entry.season === query.season)
        : [series.main.find(entry => entry.show.id === prior?.id) ?? series.main[0]]
      const rows = targets.filter(entry => matches(entry.show, anchor)).slice(0, 5)
        .map(({ show, season }, i) => ({ ...row(show, i + 1), season: season || undefined }))
      current = { rows, offline: series.partial, series }
      if (!targets.length) return { ...current, missingSeason: query.season }
      if (search || overview || query.intent === 'discuss') return current
    } else if (prior && !query.season) {
      current = { rows: [row(prior, 1)], offline: false }
    } else if (search) {
      return retrieve(query, signal, load)
    } else {
      current = await retrieve(anchor, signal, load)
    }
    const subject = current.rows[0]?.show
    if (!subject || query.intent === 'discuss') return current
    current = { ...current, subject: subject.title, rows: [current.rows[0]] }
    if (query.intent === 'similar') {
      seen.add(subject.id)
      const result = await recommend(query, signal, load, seen, subject)
      return { ...result, subject: subject.title, offline: current.offline || result.offline }
    } else if (query.intent === 'sequel') {
      current.rows = []
      const relations = await metadata('relations', { id: subject.id }, {}, fetchPublic) as (Show & { relation: string })[]
      const sequels = relations.filter(r => r.relation === '续集').slice(0, 3)
      const results = await Promise.allSettled(sequels.map(r => detail(r.id)))
      signal.throwIfAborted()
      for (const result of results) {
        if (result.status === 'rejected') { current.offline = true; continue }
        if (['TV', 'WEB'].includes(result.value.kind)) current.rows.push(row(result.value, current.rows.length + 1))
      }
    } else if (query.intent === 'airing') {
      const page = (offset: number) => metadata('episodes', { id: subject.id, type: 0, limit: 100, offset },
        {}, fetchPublic) as Promise<{ total: number; data: Episode[] }>
      const first = await page(0)
      const last = first.total > 100 ? await page(first.total - 100) : first
      current.schedule = scheduleOf(last.data, today())
    }
    return current
  } catch {
    signal.throwIfAborted()
    return { ...current, offline: true }
  }
}
