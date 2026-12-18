import type { Road } from '../data/model.ts'
export type Template = {
  method?: 'GET' | 'POST'
  url: string
  headers?: Record<string, string>
  query?: Record<string, unknown>
  bodyType?: 'json' | 'form' | 'none'
  body?: unknown
}
type SearchApi = {
  request: Template
  listPath?: string
  namePath?: string
  sourcePath?: string
  sourceTemplate?: string
}
type ChapterApi = {
  request: Template
  format?: 'nested' | 'delimited'
  roadsPath?: string
  roadNamePath?: string
  episodesPath?: string
  episodeNamePath?: string
  episodeUrlPath?: string
  roadNamesPath?: string
  roadEpisodesPath?: string
  roadSeparator?: string
  episodeSeparator?: string
  fieldSeparator?: string
  variables?: Record<string, string>
  episodePage?: { url: string; query?: Record<string, unknown> }
}
export type Rule = {
  name: string
  api?: string
  version?: string
  baseURL: string
  type?: string
  searchURL?: string
  searchList?: string
  searchName?: string
  searchResult?: string
  chapterRoads?: string
  chapterResult?: string
  searchMode?: 'xpath' | 'api'
  chapterMode?: 'xpath' | 'api'
  searchApiConfig?: SearchApi
  chapterApiConfig?: ChapterApi
  referer?: string
  userAgent?: string
  usePost?: boolean
  adBlocker?: boolean
  muliSources?: boolean
  useLegacyParser?: boolean
  useWebview?: boolean
  antiCrawlerConfig?: {
    enabled?: boolean
    captchaDetectType?: number
    captchaDetectValue?: string
    captchaImage?: string
    captchaButton?: string
  }
  disabled?: boolean
}
export type Match = { name: string; src: string }
// Prefer APIs that return actual streams, then pages with static video links.
// The display order and the order of equally capable custom rules stay unchanged.
export function sourcePriority(rule: Rule) {
  if (rule.chapterApiConfig?.format === 'delimited') return rule.name === 'giriGiriLove' ? 0 : 1
  if (['MXdm', 'Fantuan', 'akianime'].includes(rule.name)) return 2
  if (['zakoway', 'sorani', 'baimao'].includes(rule.name)) return 4
  return 3
}
export type Lookup = { url: string; method: 'POST' | 'GET'; headers: Record<string, string>; body?: string }
type Variables = Record<string, unknown>

export function absolute(raw: string, base?: string) {
  if (!raw?.trim()) throw Error('缺少链接')
  const u = new URL(raw.trim(), base)
  if (!/^https?:$/.test(u.protocol) || u.username || u.password) throw Error('仅支持 HTTP 与 HTTPS 地址')
  return u.href
}
// A page can carry a media URL in its query string while serving HTML itself.
export const isMedia = (url: string) =>
  /\.(?:m3u8|mp4|webm|mov|m4v|ogg|ogv|mkv)$/i.test(url.split(/[?#]/, 1)[0])
export const hlsURL = (url: string) => /\.m3u8$/i.test(url.split(/[?#]/, 1)[0])

export function linkedMedia(value: string) {
  let raw = value.trim()
  // Some player configs use a percent-encoded HTTPS URL. Keep the signed query as-is.
  if (/^https%3a/i.test(raw)) {
    try {
      raw = decodeURIComponent(raw)
    } catch {
      return
    }
  }
  if (!/^https:\/\//i.test(raw) || !isMedia(raw)) return
  try {
    const url = new URL(raw)
    if (!url.username && !url.password && isMedia(url.pathname)) return url.href
  } catch {
    return
  }
}
export function episodeUrl(raw: string, base: string) {
  const u = new URL(absolute(raw, base)),
    b = new URL(base)
  if (u.host === b.host) u.protocol = b.protocol
  u.pathname = u.pathname.replace(/\/+$/, '') || '/'
  if (!u.search) u.search = ''
  return u.href
}
// Only the non-executable path subset supported by Kazumi XPath and JSON rules.
export function pathValues(data: unknown, path: string) {
  if (!path.startsWith('$')) throw Error('JSONPath 必须以 $ 开头')
  const token = /\.([a-zA-Z0-9_$-]+)|\[(?:(\d+|\*)|"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)')\]/gy
  let i = 1,
    values: unknown[] = [data]
  while (i < path.length) {
    token.lastIndex = i
    const m = token.exec(path)
    if (!m) throw Error('不支持的 JSONPath ' + path)
    i = token.lastIndex
    const key = m[1] ?? m[2] ?? (m[3] ?? m[4]).replace(/\\(.)/g, '$1')
    values = values.flatMap((v) => {
      if (!v || typeof v !== 'object') return []
      if (m[2] === '*') return Object.values(v)
      return Object.hasOwn(v, key) ? [(v as Variables)[key]] : []
    })
  }
  return values
}
const first = (o: unknown, p: string) => String(pathValues(o, p)[0] ?? '').trim()
function template(s: string, vars: Variables, encode = false) {
  return s.replace(/(^|[^A-Za-z0-9_])@([a-zA-Z_]\w*)/g, (_, prefix, k) => {
    if (!Object.hasOwn(vars, k)) throw Error('缺少规则变量 @' + k)
    return prefix + (encode ? encodeURIComponent(String(vars[k])) : String(vars[k]))
  })
}
function render(x: unknown, vars: Variables): unknown {
  if (typeof x === 'string') {
    if (/^@[a-zA-Z_]\w*$/.test(x) && Object.hasOwn(vars, x.substring(1))) return vars[x.substring(1)]
    return template(x, vars)
  }
  if (Array.isArray(x)) return x.map((v) => render(v, vars))
  if (x && typeof x === 'object')
    return Object.fromEntries(Object.entries(x).map(([k, v]) => [template(k, vars), render(v, vars)]))
  return x
}
function strings(o: unknown, vars: Variables) {
  return Object.fromEntries(
    Object.entries((render(o, vars) ?? {}) as Variables).map(([k, v]) => [k, String(v)]),
  )
}
function query(url: URL, params: Variables | undefined, vars: Variables) {
  for (const [k, v] of Object.entries(strings(params, vars))) url.searchParams.set(k, v)
  return url.href
}
function apiRequest(t: Template, vars: Variables): Lookup {
  const url = query(new URL(absolute(template(t.url, vars, true))), t.query, vars)
  const headers = strings(t.headers, vars)
  const method = t.method ?? 'GET'
  if (method !== 'GET' && method !== 'POST') throw Error('仅支持 GET 和 POST')
  let body
  if (method === 'POST' && t.bodyType && t.bodyType !== 'none') {
    const json = t.bodyType === 'json'
    headers['content-type'] = json ? 'application/json' : 'application/x-www-form-urlencoded'
    body = json
      ? JSON.stringify(render(t.body, vars))
      : new URLSearchParams(strings(t.body, vars)).toString()
  }
  return { url, headers, method, body }
}
export function prepare(r: Rule, mode: 'search' | 'chapter', input: string): Lookup {
  if (mode === 'chapter')
    return r.chapterMode === 'api'
      ? apiRequest(r.chapterApiConfig!.request, { source: input })
      : { url: episodeUrl(input, r.baseURL), method: 'GET', headers: {} }
  if (r.searchMode === 'api') return apiRequest(r.searchApiConfig!.request, { keyword: input })
  const url = new URL(absolute(r.searchURL!.replaceAll('@keyword', encodeURIComponent(input))))
  if (!r.usePost) return { url: url.href, method: 'GET', headers: {} }
  const body = url.searchParams.toString()
  url.search = ''
  return {
    url: url.href,
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body,
  }
}
export function apiMatches(r: Rule, data: unknown) {
  const c = r.searchApiConfig!
  return pathValues(data, c.listPath ?? '$.data[*]').flatMap((node) => {
    const name = first(node, c.namePath ?? '$.name'),
      s = first(node, c.sourcePath ?? '$.url')
    const src = c.sourceTemplate ? c.sourceTemplate.replaceAll('@source', encodeURIComponent(s)) : s
    return name && s ? [{ name, src }] : []
  })
}
export function apiRoads(r: Rule, data: unknown, source: string): Road[] {
  const c = r.chapterApiConfig!,
    v: Variables = { source }
  for (const [k, path] of Object.entries(c.variables ?? {})) {
    const value = pathValues(data, path)[0]
    if (value == null) throw Error('章节变量未匹配 ' + k)
    v[k] = value
  }
  const split = c.format === 'delimited',
    sep = c.roadSeparator ?? '$$$',
    field = c.fieldSeparator ?? '$'
  const rp = c.roadsPath ?? '$.data.roads[*]'
  const names = split ? first(data, c.roadNamesPath!).split(sep) : []
  const roads = split ? first(data, c.roadEpisodesPath!).split(sep) : rp ? pathValues(data, rp) : [data]
  return roads.flatMap((road, roadIndex) => {
    const name = split
      ? names[roadIndex]?.trim()
      : rp && c.roadNamePath !== ''
        ? first(road, c.roadNamePath ?? '$.name')
        : ''
    const entries = split
      ? String(road).split(c.episodeSeparator ?? '#')
      : pathValues(road, c.episodesPath ?? '$.episodes[*]')
    const episodes = entries.flatMap((e, episodeIndex) => {
      const pos = split ? String(e).indexOf(field) : 0
      if (pos < 0) return []
      const label = split ? String(e).slice(0, pos).trim() : first(e, c.episodeNamePath ?? '$.name')
      const episodeUrlRaw = split
        ? String(e)
            .slice(pos + field.length)
            .trim()
        : c.episodeUrlPath === ''
          ? ''
          : first(e, c.episodeUrlPath ?? '$.url')
      const vars = {
        ...v,
        episodeUrl: episodeUrlRaw,
        roadIndex,
        roadNumber: roadIndex + 1,
        episodeIndex,
        episodeNumber: episodeIndex + 1,
      }
      const raw = c.episodePage
        ? query(new URL(template(c.episodePage.url, vars, true), r.baseURL), c.episodePage.query, vars)
        : episodeUrlRaw
      if (!raw) return []
      const direct = c.episodePage && linkedMedia(episodeUrlRaw)
      return [
        {
          label: label || '第' + (episodeIndex + 1) + '集',
          url: episodeUrl(raw, r.baseURL),
          ...(direct && { direct }),
        },
      ]
    })
    return episodes.length ? [{ name: name || '线路 ' + (roadIndex + 1), episodes }] : []
  })
}

export function validateRule(raw: unknown): Rule {
  const r = raw as Rule
  if (!r || typeof r.name !== 'string' || !r.name.trim() || r.name.length > 100)
    throw Error('请填写规则名称')
  if (!Number.isInteger(Number(r.api ?? 1)) || Number(r.api ?? 1) < 1 || Number(r.api ?? 1) > 10)
    throw Error('规则版本不支持，最高支持 API 10')
  absolute(r.baseURL)
  if (r.referer) absolute(r.referer)
  const required = (...fields: (keyof Rule)[]) => {
    for (const f of fields)
      if (typeof r[f] !== 'string' || !String(r[f]).trim()) throw Error('缺少规则字段 ' + f)
  }
  if (r.searchMode === 'api') {
    const c = r.searchApiConfig
    if (!c?.request?.url) throw Error('请填写搜索接口')
    if (c.sourceTemplate && !c.sourceTemplate.includes('@source')) throw Error('详情地址缺少 @source')
    apiMatches(r, {})
    for (const path of [c.namePath, c.sourcePath]) if (path != null) pathValues({}, path)
  } else required('searchURL', 'searchList', 'searchName', 'searchResult')
  if (r.chapterMode === 'api') {
    const c = r.chapterApiConfig
    if (!c?.request?.url) throw Error('请填写剧集接口')
    if (c.format === 'delimited') {
      if (
        !c.roadNamesPath ||
        !c.roadEpisodesPath ||
        [c.roadSeparator, c.episodeSeparator, c.fieldSeparator].includes('')
      )
        throw Error('请检查分隔符和线路路径')
    } else if (c.episodeUrlPath === '' && !c.episodePage?.url) throw Error('缺少播放地址')
    for (const path of [
      c.roadsPath,
      c.roadNamePath,
      c.episodesPath,
      c.episodeNamePath,
      c.episodeUrlPath,
      c.roadNamesPath,
      c.roadEpisodesPath,
      ...Object.values(c.variables ?? {}),
    ]) {
      if (path) pathValues({}, path)
    }
    prepare(r, 'chapter', '1')
  } else required('chapterRoads', 'chapterResult')
  prepare(r, 'search', 'test')
  if (
    !['xpath', 'api', undefined].includes(r.searchMode) ||
    !['xpath', 'api', undefined].includes(r.chapterMode)
  )
    throw Error('不支持的规则模式')
  return { ...r, name: r.name.trim() }
}
export function shareRule(rule: Rule) {
  const bytes = new TextEncoder().encode(JSON.stringify(rule))
  let data = ''
  for (const b of bytes) data += String.fromCharCode(b)
  return 'kazumi://' + btoa(data)
}
function readLink(link: string) {
  const b64 = decodeURIComponent(link.replace(/^kazumi:(?:\/\/)?/i, ''))
    .replace(/\s/g, '')
    .replaceAll('_', '/')
    .replaceAll('-', '+')
  return JSON.parse(
    new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))),
  )
}
export function parseImport(text: string) {
  const raw = text.trim()
  let input: unknown[]
  if (raw.startsWith('{') || raw.startsWith('[') || raw.startsWith('"')) {
    const data = JSON.parse(raw)
    input = Array.isArray(data) ? data : [data]
  } else
    input = [...raw.matchAll(/kazumi:(?:\/\/)?(?:(?!kazumi:)[a-z0-9+/_=%\- \t\r\n])+/gi)].map((m) => m[0])
  if (!input.length) throw Error('请提供 JSON 或 kazumi:// 规则链接')
  const found = new Map<string, Rule>()
  const errors: string[] = []
  let duplicates = 0
  input.forEach((entry, i) => {
    try {
      const rule = validateRule(typeof entry === 'string' ? readLink(entry) : entry)
      const key = rule.name.toLowerCase()
      if (found.has(key)) duplicates++
      found.set(key, rule)
    } catch (e) {
      errors.push('第 ' + (i + 1) + ' 条 · ' + (e as Error).message)
    }
  })
  return { rules: [...found.values()], duplicates, errors }
}
