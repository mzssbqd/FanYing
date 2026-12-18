// Input: https://github.com/bangumi-data/bangumi-data/blob/master/dist/data.json (CC BY 4.0).
// Keep a local index so that opening the player never requires a full catalog download.
import { readFileSync, writeFileSync } from 'node:fs'

const { items } = JSON.parse(readFileSync(process.argv[2], 'utf8'))
const sources = ['bilibili', 'bilibili_hk_mo_tw', 'bilibili_hk_mo', 'bilibili_tw']
const rows = []
for (const { title, titleTranslate, sites } of items) {
  const id = (name) => sites.find((site) => site.site === name && /^[1-9]\d*$/.test(site.id))?.id
  const bgm = Number(id('bangumi'))
  const media = Number(sources.map(id).find(Boolean))
  if (!Number.isSafeInteger(bgm) || !Number.isSafeInteger(media)) continue
  const names = [ ...titleTranslate['zh-Hans'] ?? [], title, ...titleTranslate['zh-Hant'] ?? [] ]
  rows.push({ bgm, media, titles: [...new Set(names.filter(Boolean))] })
}
if (!rows.length) throw Error('未识别到番剧映射')
const lines = rows.sort((a, b) => a.bgm - b.bgm).map((row) => JSON.stringify(row))
writeFileSync(new URL('../server/bilibili.json', import.meta.url), '[\n' + lines.join(',\n') + '\n]\n')

// The enhanced catalog includes a public video number for each Gamer series.
if (process.argv[3]) {
  const enhanced = JSON.parse(readFileSync(process.argv[3], 'utf8')).items
  const gamers = []
  const albums = []
  for (const { title, titleTranslate, sites } of enhanced) {
    const bgm = Number(sites.find((s) => s.site === 'bangumi')?.id)
    if (!Number.isSafeInteger(bgm) || bgm <= 0) continue
    const titles = [...new Set([...(titleTranslate['zh-Hans'] ?? []), title, ...(titleTranslate['zh-Hant'] ?? [])].filter(Boolean))]
    const g = sites.find((s) => ['gamer', 'gamer_hk'].includes(s.site) && /^[1-9]\d*$/.test(s.video_sn) && /^[1-9]\d*$/.test(s.id))
    if (g) gamers.push({ bgm, acg: Number(g.id), sn: Number(g.video_sn), titles })
    const album = sites.find((s) => s.site === 'iqiyi' && /^a_[a-z0-9]+$/.test(s.id))?.id.slice(2)
    if (album) albums.push({ bgm, album, titles })
  }
  // Confirmed 1979 series (43 episodes) at https://www.iqiyi.com/a_1op4i0vvycp.html
  if (!albums.some(x => x.bgm === 50))
    albums.push({ bgm: 50, album: '1op4i0vvycp', titles: ['机动战士高达', '機動戦士ガンダム'] })
  // Multiple subjects per album can denote collections of distinct films.
  const unique = albums.filter((x) => !albums.some((y) => y !== x && (x.album === y.album || x.bgm === y.bgm)))
  for (const [key, items] of [['gamer', gamers], ['iqiyi', unique]]) {
    if (!items.length) throw Error('缺少 ' + key + ' 分集索引')
    const entries = items.sort((a, b) => a.bgm - b.bgm).map((row) => JSON.stringify(row))
    writeFileSync(new URL('../server/' + key + '.json', import.meta.url), '[\n' + entries.join(',\n') + '\n]\n')
  }
}
