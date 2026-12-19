import { catalog } from './catalog.ts'
import { index, normalize, shelf, type Show } from './model.ts'
import { chineseNumber } from '../player/episode.ts'
import gamer from '../../server/gamer.json' with { type: 'json' }
import bilibili from '../../server/bilibili.json' with { type: 'json' }
import iqiyi from '../../server/iqiyi.json' with { type: 'json' }

// Reuse the public, multilingual episode indexes. This module loads only on the search page.
export const titles = new Map<number, string[]>()
for (const { bgm, titles: names } of [...gamer, ...bilibili, ...iqiyi]) {
  titles.set(bgm, [...new Set([...(titles.get(bgm) ?? []), ...names])])
}
const aliases = new Map<string, Set<number>>()
function add(name: string, id: number) {
  const key = normalize(name)
  if (key.length < 2) return
  if (!aliases.has(key)) aliases.set(key, new Set())
  aliases.get(key)!.add(id)
}
for (const [id, names] of titles) for (const name of names) add(name, id)
for (const [i, show] of shelf.entries()) {
  add(show.title, show.id)
  add(show.original, show.id)
  const item = catalog[i]
  // Keep English phrases intact. Single common words like "the" are not aliases.
  for (const name of item.alias.match(/[a-z0-9@!-]+(?: +[a-z0-9@!-]+)*|[^\sA-Za-z0-9]+/gi) ?? [])
    add(name, show.id)
}

const marker = /第\s*([0-9一二三四五六七八九十两兩]+)\s*[季期]|(?<![a-z])(?:s|season)\s*(\d{1,2})(?!\d)/i
function splitSeason(title: string, query = false) {
  const text = title.normalize('NFKC').trim()
  const m = marker.exec(text)
  if (/^\d+$/.test(text)) return { base: text, season: 0 }
  if (query && !m && !aliases.has(normalize(text))) {
    const suffix = /^(.{2,}?)\s*([1-9])$/.exec(text)
    if (suffix && aliases.get(normalize(suffix[1]))?.size === 1)
      return { base: suffix[1], season: Number(suffix[2]) }
  }
  if (query && m && !/^[)\s]*$/.test(text.slice(m.index + m[0].length)))
    return { base: text, season: 0 }
  const base = m && text.slice(0, m.index).replace(/[\s(·:「-]+$/, '')
  if (!m || !base) return { base: text, season: 0 }
  return { base, season: chineseNumber(m[1] || m[2]) }
}
function primary(id: number) {
  return index.get(id)?.title || titles.get(id)?.[0]
}

// A typo is a suggestion only. Never silently substitute an approximate title.
function suggestion(key: string) {
  if (key.length < 4 || key.length > 40) return
  const hits = new Set<string>()
  for (const [name, ids] of aliases) {
    if (name.length !== key.length) continue
    let errors = 0
    for (let i = 0; i < key.length && errors < 2; i++) if (key[i] !== name[i]) errors++
    if (errors !== 1) continue
    for (const id of ids) {
      const title = primary(id)
      if (title) hits.add(title)
    }
    if (hits.size > 1) return
  }
  return hits.values().next().value
}

export function searchIntent(term: string) {
  const { base, season } = splitSeason(term, true)
  const key = normalize(base)
  const ids = aliases.get(key)
  const id = ids?.size === 1 ? ids.values().next().value : undefined
  const keyword = (!/^\d+$/.test(base) && id && primary(id)) || base
  return { keyword, season, id, suggestion: !ids ? suggestion(key) : undefined }
}

type Intent = ReturnType<typeof searchIntent>
type Hit = { show: Show; season: number; exact: boolean; matches: boolean }
function classify(show: Show, intent: Intent): Hit {
  const key = normalize(intent.keyword)
  if (!key) return { show, exact: false, matches: false, season: 0 }
  const names = [show.title, show.original, ...(titles.get(show.id) ?? []), ...(show.aliases ?? [])]
  const exact = intent.id === show.id || String(show.id) === intent.keyword || names.some(t => normalize(t) === key)
  const matches = exact || names.some(t => normalize(t).includes(key))
  let season = 0
  if (matches && key.length >= 2 && (show.kind === 'TV' || show.kind === 'WEB')) {
    for (const name of names) {
      const part = splitSeason(name)
      if (!part.season) continue
      const stem = normalize(part.base)
      // A translated subtitle can sit between the series title and its season number.
      if (stem === key || normalize(part.base.split('~')[0]) === key || (intent.id && aliases.get(stem)?.has(intent.id))) {
        season = part.season
        break
      }
    }
  }
  return { show, exact, matches, season }
}

export function searchHits(items: Show[], intent: Intent, sort: string) {
  const rows = [...new Map(items.map(s => [s.id, s])).values()].map(s => classify(s, intent))
  // Only infer a first season when a matching numbered sequel exists.
  const first = rows.find(r => r.exact && !r.season && ['TV', 'WEB'].includes(r.show.kind))
  if (first && !rows.some(r => r.season === 1) && rows.some(r => r.season === 2))
    first.season = 1
  function relevance(r: Hit) {
    if (intent.season && r.season === intent.season) return 0
    if (r.exact) return 1
    if (r.season) return 2
    if (r.matches) return 3
    return 4
  }
  if (sort === 'match') rows.sort((a, b) => relevance(a) - relevance(b) || a.season - b.season)
  if (sort === 'new' || sort === 'old') rows.sort((a, b) => {
    const x = a.show.date, y = b.show.date
    if (!x || !y) return Number(!x) - Number(!y)
    return (sort === 'new' ? -1 : 1) * x.localeCompare(y)
  })
  return rows
}
