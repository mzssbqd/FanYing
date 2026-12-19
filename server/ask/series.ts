import { index, type Show } from '../../src/data/model.ts'
import { searchHits, searchIntent, titles } from '../../src/data/search.ts'
import { publicCatalog } from '../hosting.ts'
import { cache, metadata } from '../metadata.ts'
import { indexedSeasons, project } from './retrieve.ts'

type Entry = { show: Show; season: number }
export type Series = { main: Entry[]; extras: Show[]; seasonCount: number; partial: boolean }
type Relation = Show & { relation: string }
const serial = (show: Show) => show.kind === 'TV' || show.kind === 'WEB'
const compilation = (s: Show) => [s.title, s.original, ...(titles.get(s.id) ?? [])].some(t =>
  /总集篇|総集編|特[别別][編编][集辑輯]|特别篇|特別篇|特別編|回顾篇|\bRecap\b/i.test(t))
const valid = (s: Show) => Number.isSafeInteger(s.id) && s.id > 0 && !!s.title

// Use the same title matching as ordinary search. Named arcs need a real sequel relationship.
// Never assign a season number to an unnumbered arc just because it aired later.
export async function seriesFor(title: string, signal: AbortSignal, load = publicCatalog): Promise<Series | undefined> {
  const intent = searchIntent(title)
  const local = index.get(intent.id ?? -1)
  const timeout = AbortSignal.timeout(3200)
  let partial = false
  async function read<T>(action: string, args: Record<string, unknown>): Promise<T | undefined> {
    const fetch = () => metadata(action, args, {}, (url, init) =>
      load(url, { ...init, signal: AbortSignal.any([signal, timeout]) }))
    try {
      return await (load === publicCatalog ? cache('series:' + action + JSON.stringify(args), fetch) : fetch()) as T
    } catch {
      signal.throwIfAborted()
      partial = true
    }
  }
  const found = await read<{ items: Show[] }>('search', { q: intent.keyword, sort: 'match', limit: 60 })
  const byId = new Map((found?.items ?? []).filter(valid).map(s => [s.id, s]))
  if (local) {
    const fresh = byId.get(local.id)
    byId.set(local.id, fresh ? { ...fresh, summary: local.summary, tags: [...new Set([...local.tags, ...fresh.tags])] } : local)
  }
  const hits = searchHits([...byId.values()], intent, 'match')
  const root = hits.find(h => h.exact && h.show.id === intent.id) ??
    hits.find(h => h.exact && serial(h.show)) ?? hits.find(h => h.season === 1) ?? hits.find(h => h.exact)
  if (!root || !serial(root.show)) return

  const main = new Map<number, Entry>()
  const extras = new Map<number, Show>()
  const add = (show: Show, season: number) => {
    if (!main.has(show.id)) main.set(show.id, { show: project(show), season })
    extras.delete(show.id)
  }
  add(root.show, root.season)
  for (const hit of hits) {
    if (hit.matches && compilation(hit.show) && hit.show.id !== root.show.id) extras.set(hit.show.id, project(hit.show))
    else if (hit.season) add(hit.show, hit.season)
    else if (hit.matches && /^(剧场版|OVA|OAD|SP|特别篇|电影)$/.test(hit.show.kind))
      extras.set(hit.show.id, project(hit.show))
  }
  for (const { id, title, season } of indexedSeasons(intent.keyword)) {
    const show = byId.get(id) ?? index.get(id)
    if (show && !serial(show)) continue
    if (!show && [...main.values()].some(m => m.season === season)) continue
    add(show ?? { id, title, kind: '', date: '', eps: 0, tags: [], cover: '', original: '' }, season)
  }

  const details = async (id: number) => {
    const show = await read<Show>('detail', { id })
    if (show && show.id === id && valid(show)) return show
  }
  const fill = async (entry: Entry) => {
    const show = await details(entry.show.id)
    if (show && serial(show)) entry.show = project(show)
  }
  const first = main.get(root.show.id)!
  const synopsis = first.show.summary ? undefined : fill(first)
  // Numbered series rarely need a crawl. Check the latest part for a sequel missing from search.
  const numbered = [...main.values()].filter(e => e.season).sort((a,b) => b.season - a.season)
  const queue = [...new Set([first.show.id, numbered[0]?.show.id ?? first.show.id])]
  const seen = new Set<number>()
  // Walk bounded TV/WEB links, including titles without numeric season markers.
  // Numbered seasons from the catalogue remain available even if the graph is incomplete.
  let detailBudget = 6
  while (queue.length && seen.size < 12 && !timeout.aborted) {
    const id = queue.shift()!
    if (seen.has(id)) continue
    seen.add(id)
    const linked = await read<Relation[]>('relations', { id })
    if (!linked) break
    const adjacent = linked.filter(r => valid(r) && !seen.has(r.id) && !main.has(r.id) &&
      (r.relation === '续集' || (r.relation === '前传' && id === first.show.id)))
    await Promise.all(adjacent.slice(0, 4).map(async r => {
      let show = byId.get(r.id) ?? index.get(r.id)
      if (!show && !main.has(r.id) && detailBudget-- > 0) show = await details(r.id)
      if (show && serial(show) && !compilation(show)) {
        const part = searchHits([show], intent, 'match')[0]
        add(show, part.season)
      }
      else if (show && !main.has(r.id)) extras.set(r.id, project(show))
      if (main.has(r.id) && !seen.has(r.id)) queue.push(r.id)
    }))
    for (const r of linked) {
      if (!valid(r) || main.has(r.id) || !['番外篇', '外传', '总集篇', '特别篇'].includes(r.relation)) continue
      const show = byId.get(r.id) ?? r
      if (show.kind !== 'MV' && !/official music video/i.test(show.title)) extras.set(r.id, project(show))
    }
  }
  await synopsis
  signal.throwIfAborted()
  const entries = [...main.values()]
  if (!first.season && !entries.some(r => r.season === 1) && entries.some(r => r.season === 2))
    first.season = 1
  const byDate = (a: Show, b: Show) => (a.date || '9999').localeCompare(b.date || '9999') || a.id - b.id
  entries.sort((a, b) => (a.season && b.season ? a.season - b.season : 0) || byDate(a.show, b.show))
  for (const entry of entries) {
    if (entry.season) continue
    const parent = entries.find(r => r.season && entry.show.title.startsWith(r.show.title + ' ') &&
      /^(Part\.?\s*\d+|完结篇|完結編)/i.test(entry.show.title.slice(r.show.title.length).trim()))
    if (parent) entry.season = parent.season
  }
  const seasonCount = entries.every(r => r.season) ? new Set(entries.map(r => r.season)).size : 0
  return {
    main: entries, seasonCount, extras: [...extras.values()].sort(byDate),
    partial: partial || queue.length > 0 || entries.some(r => !r.show.kind),
  }
}
