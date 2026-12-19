import MiniSearch from 'minisearch'
import { z } from 'zod'
import { index, normalize, shelf, type Show } from '../../src/data/model.ts'
import { searchIntent, titles } from '../../src/data/search.ts'
import { chineseNumber } from '../../src/player/episode.ts'
import { discover, metadata } from '../metadata.ts'
import { publicCatalog } from '../hosting.ts'

const phrase = z.string().trim().min(1).max(64)
export const querySchema = z.strictObject({
  intent: z.enum(['search', 'discuss', 'sequel', 'airing', 'similar', 'chat']).optional(),
  subjectId: z.int().positive().optional().describe('追问所指的上一轮候选编号，只能从对话提供的 items 选取'),
  title: phrase.optional().describe('用户明确给出的片名或别名，去掉季号。不能猜测。'),
  clues: z.array(phrase).max(8).describe('原文中的剧情关键词，保留专名，分成短词'),
  related: z.array(phrase).max(6).describe('同义词、可能的片名或角色，仅用于扩展召回'),
  tags: z.array(phrase).max(4).describe('用户明确要求的题材标签，不把剧情推测为标签'),
  season: z.int().min(1).max(99).optional(),
  fromYear: z.int().min(1900).max(2100).optional(),
  toYear: z.int().min(1900).max(2100).optional(),
  minScore: z.number().min(0).max(10).optional(),
  kind: z.enum(['TV', '剧场版', 'WEB', 'OVA']).optional(),
})
export type Query = z.infer<typeof querySchema>

function tokenize(text: string) {
  const words = new Set<string>()
  for (const part of text.toLowerCase().match(/[\p{Script=Han}]+|[a-z0-9]+/gu) ?? []) {
    if (/^[a-z0-9]/.test(part)) words.add(part)
    else for (let i = 1; i < part.length; i++) words.add(part.slice(i - 1, i + 1))
  }
  return [...words]
}
const fullText = new MiniSearch({ fields: ['title', 'alias', 'summary', 'original', 'tags'], tokenize })
fullText.addAll(shelf.map(s => ({ ...s, tags: s.tags.join(' ') })))

// Only bind numbered seasons with the same title stem. Never infer a season from release order.
const seasons = new Map<string, Map<number, string>>()
for (const [id, names] of titles) for (const name of names) {
  const part = /^(.+?)\s*第\s*([一二三四五六七八九十\d]+)\s*[季期]$/u.exec(name)
  if (!part) continue
  const key = normalize(part[1]) + ':' + chineseNumber(part[2])
  if (!seasons.has(key)) seasons.set(key, new Map())
  seasons.get(key)!.set(id, name)
}
export function* indexedSeasons(title: string) {
  const prefix = normalize(title) + ':'
  for (const [key, choices] of seasons) {
    if (!key.startsWith(prefix) || choices.size !== 1) continue
    const [[id, name]] = choices
    yield { id, title: name, season: Number(key.slice(prefix.length)) }
  }
}
export function constrain(question: string, query: Query): Query {
  // Explicit numbers survive an incorrect model parse.
  const season = /第\s*([一二三四五六七八九十两\d]+)\s*[季期]|(?:season|\bs)\s*(\d{1,2})\b/i.exec(question)
  const year = /((?:19|20)\d{2})年(以后|之后|以来|起|前|后|以前)?/.exec(question)
  const score = /(?<![\d.])(10|\d(?:\.\d+)?)\s*分(?:及?以上|起)/.exec(question)
  const result = { ...query }
  const literalTitle = /《([^《》]{1,64})》/.exec(question)?.[1]
  if (literalTitle) {
    const intent = searchIntent(literalTitle)
    result.title = intent.season ? intent.keyword : literalTitle
  }
  // Only short literal clues may become external search terms. Expansions stay local.
  result.clues = query.clues.filter(c => normalize(question).includes(normalize(c)))
  // A model guess may expand local matching, but cannot initiate an external title search.
  if (result.title && !normalize(question).includes(normalize(result.title))) {
    result.related = [result.title, ...result.related].slice(0, 6)
    delete result.title
  }
  const direct = searchIntent(question)
  if (direct.id && question.length <= 64) {
    result.title = question
    result.intent = 'search'
    result.season = direct.season || undefined
  }
  if (season) {
    result.season = chineseNumber(season[1] || season[2])
    // “第三季什么时候出” asks about season 3 itself, not its sequel.
    if (result.intent === 'sequel' && !/下一季|下季|续集|之后|后续|看完/.test(question))
      result.intent = 'discuss'
  }
  if (year && !/(?:19|20)\d{2}.*(?:19|20)\d{2}/.test(question)) {
    const n = Number(year[1])
    if (!year[2]) result.fromYear = result.toYear = n
    else if (year[2].includes('前')) {
      delete result.fromYear
      result.toYear = n - 1
    } else {
      delete result.toYear
      result.fromYear = n + Number(year[2].includes('后'))
    }
  }
  if (score) result.minScore = Number(score[1])
  return querySchema.parse(result)
}
export function matches(s: Show, q: Query) {
  const year = Number(s.date.slice(0, 4))
  return (!q.fromYear || year >= q.fromYear) && (!q.toYear || (year && year <= q.toYear)) &&
    (!q.minScore || (s.score ?? 0) >= q.minScore) && (!q.kind || q.kind === s.kind) &&
    q.tags.every(t => s.tags.includes(t))
}
function ranked(q: Query) {
  const exact = q.title && searchIntent(q.title).id
  if (exact && index.has(exact)) return [index.get(exact)!]
  const pool = shelf.filter(s => (q.season && q.season > 1) || matches(s, q))
  const clues = q.clues.filter(c => !/^(?:这|那|一)?(?:个|部)?(?:故事|番剧?|动画|作品)$|^(?:不知道|不记得|忘了|以前看过|推荐一下)$/.test(c))
  if (!q.title && clues.every(c => q.tags.includes(c))) {
    if (!q.tags.length && !q.kind && !q.fromYear && !q.toYear && !q.minScore) return []
    return pool.sort((a, b) => (b.score ?? 0) - (a.score ?? 0))
  }
  const scores = new Map<number, number>()
  const allowed = new Set(pool.map(s => s.id))
  for (const terms of [[q.title || '', ...clues], q.related]) {
    const hits = fullText.search(terms.join(' '), { boost: { title: 3, alias: 2 } })
    hits.filter(h => allowed.has(h.id)).slice(0, 20).forEach(({ id }, i) =>
      scores.set(id, (scores.get(id) ?? 0) + 1 / (61 + i)))
  }
  return [...scores].sort((a, b) => b[1] - a[1]).map(([id]) => index.get(id)!)
}

export type Candidate = { show: Show; source: Show; evidence: string; season?: number }
export function project(s: Show): Show {
  const { id, title, original, date, tags, cover, kind, eps, score, summary } = s
  return { id, title, original, date, tags, cover, kind, eps, score, summary: summary?.slice(0, 360) }
}
const term = /^[\p{L}\p{N}·ー-]{1,16}$/u
const genericTag = /^(?:日本|动画|动漫|TV|WEB|OVA|原创|漫画改|漫改|轻小说改|小说改|剧场版|\d{4}.*|日本动画|续集|游戏改)$/
export async function recommend(q: Query, signal: AbortSignal, load: typeof publicCatalog,
  seen: Set<number>, subject?: Show) {
  const filters: Record<string, string[]> = {}
  if (q.minScore) filters.rating = ['>=' + q.minScore]
  if (q.fromYear || q.toYear) filters.air_date = [
    ...(q.fromYear ? ['>=' + q.fromYear + '-01-01'] : []),
    ...(q.toYear ? ['<=' + q.toYear + '-12-31'] : []),
  ]
  const tags = [...q.tags]
  if (q.kind) tags.push(q.kind)
  const themes = subject?.tags.filter(t => term.test(t) && !genericTag.test(t)) ?? []
  const clues = q.clues.filter(c => term.test(c) && c.length >= 2 && !tags.includes(c) &&
    !/推荐|找番|换一批|不知道|忘了|以前看过|哪部番|那个故事/.test(c))
  const words = subject ? themes : clues
  const score = (s: Show) => {
    const text = normalize([s.title, s.original, ...s.tags, s.summary ?? ''].join(' '))
    return words.reduce((v, w) => v + (s.tags.includes(w) ? 3 : text.includes(normalize(w)) ? 2 : 0), 0)
  }
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(3000)])
  const request: typeof load = (url, init) => load(url, { ...init, signal: deadline })
  const search = (keyword: string, extra: string[], sort: 'match' | 'heat' | 'rank') => {
    const tag = [...new Set([...tags, ...extra])]
    return discover(request, keyword, sort, {
      ...filters, ...(sort === 'rank' ? { rank: ['>0'] } : {}), ...(tag.length ? { tag } : {}),
    })
  }
  const lookups: Promise<Show[]>[] = []
  if (subject) {
    for (const theme of themes.slice(0, 2)) lookups.push(search('', [theme], 'heat'))
    if (themes.length > 1) lookups.push(search('', themes.slice(0, 2), 'rank'))
  } else {
    if (tags.length || q.fromYear || q.toYear || q.minScore || (!q.clues.length && !q.related.length)) {
      lookups.push(search('', [], 'heat'), search('', [], 'rank'))
    }
    for (const clue of clues.slice(0, 3 - lookups.length)) lookups.push(search(clue, [], 'match'))
  }
  const pages = await Promise.allSettled(lookups)
  signal.throwIfAborted()
  const candidates = new Map<number, Show>()
  const limits = { ...q, tags: [] }
  for (const page of pages) if (page.status === 'fulfilled') {
    for (const s of page.value) {
      // Bangumi applies tag filters before returning the truncated public tag list.
      if (!seen.has(s.id) && matches(s, limits) && !candidates.has(s.id) &&
          (!words.length || tags.length || score(s))) candidates.set(s.id, s)
    }
  }
  const quality = (s: Show) => (s.score ?? 0) + Math.min(1, Math.log10(1 + (s.votes ?? 0)) / 5)
  const order = (a: Show, b: Show) => score(b) - score(a) || quality(b) - quality(a)
  const shows = [...candidates.values()].sort(order)
  if (shows.length < 5) {
    const local = subject ? shelf.filter(s => score(s) && matches(s, q)).sort(order) : ranked(q)
    shows.push(...local.filter(s => !seen.has(s.id) && !candidates.has(s.id)))
  }
  const rows = shows.slice(0, 5).map((s, i) => {
    const show = project(s)
    return { show, source: show, evidence: 'E' + (i + 1) }
  })
  return { rows, offline: pages.some(p => p.status === 'rejected') }
}

export async function retrieve(q: Query, signal: AbortSignal, load = publicCatalog, seen = new Set<number>()) {
  if (!q.title && !q.season) return recommend(q, signal, load, seen)
  const rows: Candidate[] = []
  let offline = false
  function add(s: Show, source = s) {
    if (rows.length >= 5 || !matches(s, q) || rows.some(r => r.show.id === s.id)) return
    rows.push({ show: project(s), source: project(source), evidence: 'E' + (rows.length + 1), season: q.season })
  }
  const fetchPublic: typeof load = (url, init) =>
    load(url, { ...init, signal: AbortSignal.any([signal, AbortSignal.timeout(1800)]) })
  const local = ranked(q)
  // A named work outside the local catalogue may share a few characters with an unrelated title.
  const named = q.title && !index.has(searchIntent(q.title).id ?? -1)
  if (named && !q.season) {
    try {
      const result = await metadata('search', { q: q.title, sort: 'match', limit: 5 }, {}, fetchPublic) as { items: Show[] }
      for (const s of result.items) add(s)
    } catch {
      signal.throwIfAborted()
      offline = true
    }
  }
  for (const s of local.slice(0, 10)) {
    if (rows.length === 5) break
    if (!q.season) { add(s); continue }
    const stem = normalize(s.title)
    const next = seasons.get(stem + ':' + q.season)
    if (q.season === 1 && !next && seasons.has(stem + ':2')) { add(s); continue }
    if (next?.size !== 1) continue
    const [id, title] = [...next][0]
    const target = index.get(id)
    if (target) { add(target, s); continue }
    // An index entry proves only a title and ID. Never copy score, date, tags or cover from season one.
    let sequel: Show = { id, title, original: '', cover: '', date: '', eps: 0, tags: [], kind: '' }
    try {
      const detail = await metadata('detail', { id }, {}, fetchPublic) as Show
      if (detail.id === id) sequel = { ...detail, title }
    } catch {
      signal.throwIfAborted()
      offline = true
    }
    add(sequel, s)
    break
  }
  return { rows, offline }
}
