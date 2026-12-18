import { catalog } from './catalog.ts'
import mapping from './subjects.json' with { type: 'json' }

export type Show = {
  id: number
  title: string
  original: string
  aliases?: string[]
  cover: string
  tags: string[]
  date: string
  kind: string
  eps: number
  score?: number
  rank?: number
  votes?: number
  summary?: string
  counts?: number[]
}
type Mapping = {
  id: number
  name: string
  cn: string
  date?: string
  cover?: string
  score?: number
  summary?: string
  kind: string
  eps: number
  links: Record<string, string>
}
const subjects: Record<string, Mapping> = mapping
export const shelf = catalog.map((a) => {
  const m = subjects[a.id]
  const show: Show = {
    id: m.id,
    title: a.title,
    original: m.name,
    tags: a.genres,
    cover: m.cover ? 'https://lain.bgm.tv/r/400/pic/cover/l/' + m.cover : '',
    score: m.score,
    summary: m.summary,
    date: m.date ?? '',
    kind: m.kind,
    eps: m.eps,
  }
  return { ...show, key: a.id, alias: a.alias + ' ' + m.cn, suggested: a.suggested, links: m.links }
})
export const index = new Map(shelf.map((s) => [s.id, s]))
export function sourceTitle(show: Show) {
  const local = index.get(show.id)
  return (local && local.title === show.title && subjects[local.key].cn) || show.title
}
// The public edition fetches covers on demand. The profile page uses an offline icon.
export function bundledCover(_id: number): string | undefined {
  return undefined
}
export const genres = [...new Set(shelf.flatMap((s) => s.tags))]
export const normalize = (s: string) =>
  s
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{Letter}\p{Number}]/gu, '')
export function localSearch(query: string) {
  const term = normalize(query)
  return shelf.filter(
    (s) => normalize([s.title, s.alias, s.original].join(' ')).includes(term) || String(s.id) === query,
  )
}
export const films = [
  {
    id: 311,
    still: 'chihiro042',
    title: '千与千寻',
    jp: '千と千尋の神隠し',
    duration: 125,
    focus: 47,
    line: '一列驶过海面的电车，一张没有归途的车票。十岁的千寻要在神明的世界里，找回自己和父母的名字。',
  },
  {
    id: 312,
    still: 'howl005',
    title: '哈尔的移动城堡',
    jp: 'ハウルの動く城',
    duration: 119,
    focus: 58,
    line: '帽子店的苏菲在一夜间变成了老妇人。她推开一扇会变换方向的门，闯进了魔法师哈尔的生活。',
  },
  {
    id: 305,
    still: 'majo001',
    title: '魔女宅急便',
    jp: '魔女の宅急便',
    duration: 102,
    focus: 52,
    line: '十三岁的琪琪带着黑猫吉吉和一把扫帚来到海边。要在陌生的城市独立生活，她想到的第一份工作是送快递。',
  },
  {
    id: 302,
    still: 'totoro029',
    title: '龙猫',
    jp: 'となりのトトロ',
    duration: 86,
    focus: 48,
    line: '搬到乡间老宅的姐妹俩，在树洞里发现了沉睡的森林精灵。雨夜的公交站旁，她们又遇见了这位大邻居。',
  },
  {
    id: 310,
    still: 'mononoke033',
    title: '幽灵公主',
    jp: 'もののけ姫',
    duration: 133,
    focus: 53,
    line: '为了解开身上的诅咒，阿席达卡一路向西。在炼铁的人们与山林的神灵之间，他遇见了由白狼养大的少女。',
  },
]
export const nowDay = () => new Date().getDay() || 7
export const days = ['一', '二', '三', '四', '五', '六', '日']
export const statuses = ['未收藏', '想看', '看过', '在看', '搁置', '抛弃'] as const // Bangumi collection type
export type Status = (typeof statuses)[number]
export type Episode = { label: string; url: string; direct?: string }
export type Road = { name: string; episodes: Episode[] }
export const episodeKinds = ['正片', '特别篇', 'OP', 'ED', '预告', 'MAD', '其他']
export type Entry = {
  special?: { kind: number; index: number; id?: number }
  rule: string
  source: string
  title: string
  road: number
  episode: number
  label: string
  page?: string
}
export type RecordItem = {
  show: Show
  status: Status
  favorite: boolean
  watched: boolean
  rating?: number
  note?: string
  at: number
}
export type Watch = {
  show: Show
  entry: Entry
  seconds: number
  duration: number
  complete: boolean
  at: number
  deleted?: boolean
}
export const watchKey = (id: number, entry: Entry) =>
  JSON.stringify([id, entry.rule, entry.source, entry.road, entry.episode])
export function prettyTime(value: number) {
  const s = Math.floor(Number.isFinite(value) ? Math.max(0, value) : 0)
  return [s >= 3600 ? Math.floor(s / 3600) : null, Math.floor(s / 60) % 60, s % 60]
    .filter((v) => v !== null)
    .map((t) => String(t).padStart(2, '0'))
    .join(':')
}
export function smallShow(show: Show): Show {
  const { id, title, original, cover, tags, date, kind, eps, score, rank } = show
  return {
    id,
    title,
    original,
    cover,
    tags,
    date,
    kind,
    eps,
    ...(score !== undefined && { score }),
    ...(rank !== undefined && { rank }),
  }
}
export const onlineLinks: Record<string, [string, string]> = {
  netflix: ['Netflix', 'https://www.netflix.com/title/'],
  bilibili: ['哔哩哔哩', 'https://www.bilibili.com/bangumi/media/md'],
  gamer: ['动画疯', 'https://acg.gamer.com.tw/acgDetail.php?s='],
  crunchyroll: ['Crunchyroll', 'https://www.crunchyroll.com/series/'],
  prime: ['Prime Video', 'https://www.amazon.co.jp/gp/video/detail/'],
  disneyplus: ['Disney+', 'https://www.disneyplus.com/series/view/'],
}
