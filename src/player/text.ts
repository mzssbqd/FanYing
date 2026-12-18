import type { Prefs } from '../data/prefs.ts'
export type Cue = { start: number; end: number; text: string }
function seconds(text: string) {
  const parts = text.replace(',', '.').split(':').map(Number)
  return parts.reduce((total, n) => total * 60 + n, 0)
}
export function cues(text: string): Cue[] {
  const events: Cue[] = []
  const add = (a: string, b: string, line: string) => {
    const start = seconds(a),
      end = seconds(b)
    const body = line
      .trim()
      .replace(/<[^>\n]*>/g, '')
      .replaceAll('&lt;', '<')
      .replaceAll('&gt;', '>')
      .replaceAll('&amp;', '&')
    if (body && Number.isFinite(start) && Number.isFinite(end) && end > start && start >= 0)
      events.push({ start, end, text: body })
  }
  text = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
  if (/^Dialogue:/im.test(text)) {
    let fields = [
      'Layer',
      'Start',
      'End',
      'Style',
      'Name',
      'MarginL',
      'MarginR',
      'MarginV',
      'Effect',
      'Text',
    ]
    let inEvents = false
    for (const row of text.split('\n')) {
      if (/^\[/.test(row)) inEvents = /^\[Events\]/i.test(row)
      if (inEvents && /^Format:/i.test(row))
        fields = row
          .slice(7)
          .split(',')
          .map((x) => x.trim())
      if (!/^Dialogue:/i.test(row)) continue
      const parts = row.slice(9).split(',')
      const a = parts[fields.indexOf('Start')],
        b = parts[fields.indexOf('End')]
      if (a && b)
        add(
          a,
          b,
          parts
            .slice(fields.indexOf('Text'))
            .join(',')
            .replace(/\{[^}]*\}/g, '')
            .replace(/\\[nN]/g, '\n')
            .replaceAll('\\h', ' '),
        )
    }
  } else {
    const blocks = text.split(/\n[ \t]*\n+/)
    for (const block of blocks) {
      const m =
        /(?:^|\n)\s*((?:\d+:)?\d+:\d+[.,]\d+)\s+-->\s+((?:\d+:)?\d+:\d+[.,]\d+)[^\n]*\n([\s\S]+)/.exec(
          block,
        )
      if (m) add(m[1], m[2], m[3])
    }
  }
  if (!events.length) throw Error('没有读到字幕时间轴，请使用 SRT、VTT、ASS 或 SSA 字幕')
  return events.sort((a, b) => a.start - b.start)
}
export { danmakuNumber, matchEpisode, type DanEpisode, type DanSeries } from './episode.ts'

export type Dan = { text: string; time: number; type: number; color: string; source: string }
export function comments(value: unknown) {
  const data = value as { comments?: unknown[]; danmakus?: unknown[] }
  const rows = Array.isArray(value) ? value : (data?.comments ?? data?.danmakus)
  if (!Array.isArray(rows)) throw Error('弹幕数据格式无效')
  const out: Dan[] = []
  for (const row of rows) {
    const p = String(row?.p || '').split(',')
    const time = Number(p[0]),
      type = Number(p[1]),
      rgb = Number(p[2])
    const text = typeof row?.m === 'string' ? row.m.trim().slice(0, 300) : ''
    if (!Number.isFinite(time) || time < 0 || !text || !Number.isFinite(type) || !Number.isFinite(rgb))
      continue
    const tag = p[3] || ''
    const source = /animeko/i.test(tag) ? 'Animeko' : /爱奇艺|iqiyi/i.test(tag) ? '爱奇艺'
      : /bili/i.test(tag)
      ? 'Bilibili'
      : /gamer/i.test(tag)
        ? 'Gamer'
        : /dandan/i.test(tag) || !tag
          ? 'DanDanPlay'
          : '其他'
    out.push({
      text,
      time,
      type: [4, 5].includes(type) ? type : 1,
      color: '#' + (rgb & 0xffffff).toString(16).padStart(6, '0'),
      source,
    })
  }
  return out.sort((a, b) => a.time - b.time)
}
export function readDan(text: string) {
  if (!text.trimStart().startsWith('<')) return comments(JSON.parse(text))
  if (/<!DOCTYPE/i.test(text)) throw Error('请使用不含文档类型声明的弹幕文件')
  const doc = new DOMParser().parseFromString(text, 'application/xml')
  if (doc.querySelector('parsererror')) throw Error('XML 弹幕格式有误')
  return comments(
    Array.from(doc.querySelectorAll('d[p]'), (el) => {
      const parts = el.getAttribute('p')!.split(',')
      return { p: [parts[0], parts[1], parts[3], 'Bilibili'].join(','), m: el.textContent }
    }),
  )
}
export function filterDan(rows: Dan[], p: Prefs) {
  const shield = p.muteWords
    .split(/\r?\n/)
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean)
  const spoken = new Map<string, number>()
  return rows.filter((d) => {
    if (!p.danmakuSources.includes(d.source) || shield.some((s) => d.text.toLowerCase().includes(s)))
      return false
    if (!(d.type === 1 ? p.danmakuScroll : d.type === 4 ? p.danmakuBottom : p.danmakuTop)) return false
    if (p.danmakuUnique && (spoken.get(d.text) ?? -20) + 12 > d.time) return false
    spoken.set(d.text, d.time)
    return true
  })
}
export async function readText(file: File) {
  if (file.size > 20 * 1024 * 1024) throw Error('文件超过 20 MB')
  const buf = await file.arrayBuffer()
  const data = new Uint8Array(buf)
  if (data[0] === 255 && data[1] === 254) return new TextDecoder('utf-16le').decode(buf)
  if (data[0] === 254 && data[1] === 255) return new TextDecoder('utf-16be').decode(buf)
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buf)
  } catch {
    return new TextDecoder('gb18030').decode(buf)
  }
}
