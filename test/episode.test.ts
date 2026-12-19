import assert from 'node:assert/strict'
import test from 'node:test'
import { publicDanmaku } from '../server/danmaku.ts'
import {
  alignDanmaku, episodeTarget, matchEpisode, needsReference, resolveDanmaku, type DanSeries,
} from '../src/player/episode.ts'

const sequel: DanSeries = {
  source: 'Animeko', total: 13,
  episodes: Array.from({ length: 13 }, (_, i) => ({
    episodeId: 1700 + i, episodeTitle: '第 ' + (i + 1) + ' 集', number: 12 + i, seasonNumber: i + 1,
  })),
}

test('season markers, Chinese numerals and list positions remain separate', () => {
  for (const [label, number] of [
    ['第2季 01', 1], ['第2季 第01集', 1], ['第二季 03', 3], ['S02E03', 3], ['S02-01', 1],
    ['第七集', 7], ['第十二話', 12], ['第一百零二话', 102], ['EP.０７', 7], ['E12', 12],
    ['第 05 话', 5], ['[1080P] 09', 9], ['正片 1080P', 2], ['SPY×FAMILY 第2集', 2],
  ] as const) assert.equal(episodeTarget(label, 1)?.number, number, label)
})

test('specials, previews, fractional episodes and ranges do not fall back to an ordinary episode', () => {
  for (const label of [
    '第12.5话', '第0话', '第13集 预告', '第02话SP', 'SP03', 'OVA01', '01-02',
    '特典 03', '总集篇 04', '第4集 花絮', 'PV2', '第1集至第2集', 'S02E01-E02', 'EP.0', '第零集',
    'S02E01-S02E02', '第一话至第二话',
  ]) {
    assert.equal(episodeTarget(label, 0), undefined, label)
    assert.equal(matchEpisode({ animeId: 874, episodes: [] }, label, 0), undefined, label)
  }
})

test('sequel IDs respect season and absolute numbering with overlapping episode 12', () => {
  assert.equal(matchEpisode(sequel, '第1集', 0), 1700)
  assert.equal(matchEpisode(sequel, 'S02E12', 0), 1711)
  assert.equal(matchEpisode(sequel, '第2季 12', 0), 1711)
  assert.equal(matchEpisode(sequel, '第12话', 11), 1711)
  assert.equal(matchEpisode(sequel, '第12话', 0), 1700)
  assert.equal(matchEpisode(sequel, '总第12话', 11), 1700)
  assert.equal(matchEpisode(sequel, '第12话', 4), undefined)
  assert.equal(matchEpisode(sequel, 'S02E14', 13), undefined)
  assert.equal(matchEpisode(sequel, '第24话', 12), 1712)
  const repeated = { ...sequel, episodes: [...sequel.episodes, sequel.episodes[0]] }
  assert.equal(matchEpisode(repeated, '第1集', 0), undefined)
})

test('provider numbering must follow its own catalog, including missing episode 1', () => {
  const target = episodeTarget('第1集', 0)!
  const absolute = { ...sequel, source: 'Bilibili' }
  const local = { source: 'Gamer', episodes: sequel.episodes.map(e => ({ ...e, number: e.seasonNumber })) }
  assert(needsReference(absolute, target))
  assert(!needsReference(local, target))
  assert.equal(resolveDanmaku(absolute, target, sequel)?.episodeId, 1700)
  assert.equal(resolveDanmaku(local, episodeTarget('总第12集', 11)!, sequel)?.episodeId, 1700)
  assert.equal(resolveDanmaku(absolute, episodeTarget('S02E12', 11)!, sequel)?.episodeId, 1711)
  assert.equal(resolveDanmaku(absolute, episodeTarget('S02E12', 11)!), undefined)
  assert.equal(resolveDanmaku({ ...local, episodes: local.episodes.slice(1) }, target, sequel), undefined)
})

test('a single film can carry a series chapter number, without treating the last page as a movie', () => {
  const series = { source: 'Animeko', episodes: [{ episodeTitle: '第五章', episodeId: 230, number: 5 }], total: 1 }
  assert.equal(matchEpisode(series, '正片', 0), 230)
  assert.equal(matchEpisode(series, '第2集', 1), undefined)
  assert.equal(matchEpisode({ ...series, total: 101 }, '正片', 0), undefined)
})

test('Bangumi returns both episode numbers and the real ID, even for a short sequel above 100', async () => {
  const urls: string[] = []
  const r = await publicDanmaku({ source: 'Animeko', bgm: 90123, number: 115 }, async url => {
    urls.push(url)
    const ep = { subject_id: 90123, id: 8843, type: 0, sort: 115, ep: 1, duration_seconds: 1414, name_cn: '开场' }
    return { total: 12, data: url.endsWith('offset=0') ? [ep, { ...ep, type: 1 }] : [] }
  }) as { bangumi: DanSeries }
  assert.deepEqual(urls.map(s => s.split('&offset=')[1]), ['100', '0'])
  assert.equal(r.bangumi.episodes.length, 1)
  assert.deepEqual(r.bangumi.episodes[0], {
    episodeId: 8843, number: 115, seasonNumber: 1, seconds: 1414, episodeTitle: '第 1 集（总第 115 集） · 开场',
  })
  assert.equal(matchEpisode(r.bangumi, '第1集', 0), 8843)
  assert.equal(matchEpisode(r.bangumi, '总第115集', 0), 8843)
})

const combined: DanSeries = { source: 'Bilibili', episodes: [
  { number: 1, episodeId: 301, episodeTitle: '第 1 集 · 甲 / 乙', seconds: 1683 },
  { number: 2, episodeId: 302, episodeTitle: '第 2 集 · 丙 / 丁', seconds: 1683 },
] }
const split: DanSeries = { source: 'Animeko', total: 4, episodes: [812, 898, 804, 871].map((seconds, i) =>
  ({ episodeId: i + 1, number: i + 1, seasonNumber: i + 1, episodeTitle: '甲乙丙丁'[i], seconds })) }

test('double-length releases select the right pair, omit the uncertain interval and rebase the second part', () => {
  const first = resolveDanmaku(combined, episodeTarget('第1集', 0)!, split, 812)!
  const second = resolveDanmaku(combined, episodeTarget('第2集', 1)!, split, 898)!
  const third = resolveDanmaku(combined, episodeTarget('第3集', 2)!, split, 804)!
  assert.deepEqual([first.episodeId, second.episodeId, third.episodeId], [301, 301, 302])
  const comments = [0, 784, 785, 810, 812, 1650, 1683].map(time => ({ time }))
  assert.deepEqual(alignDanmaku(comments, first).map(x => x.time), [0, 784])
  assert.deepEqual(alignDanmaku(comments, second).map(x => x.time), [13.5, 851.5])
  assert.equal(comments[4].time, 812)
  assert.deepEqual(resolveDanmaku(combined, episodeTarget('第2集', 1)!, split, 1683), { episodeId: 302 })
  assert.equal(resolveDanmaku(split, episodeTarget('第2集', 1)!, undefined, 1683), undefined)
})

test('paired titles alone do not justify splitting a timeline with mismatched metadata', () => {
  const target = episodeTarget('第2集', 1)!
  assert.equal(resolveDanmaku(combined, target), undefined)
  assert.equal(resolveDanmaku(combined, target, split, 200), undefined)
  assert.equal(resolveDanmaku(combined, target, { ...split, total: 3 }), undefined)
  assert.equal(resolveDanmaku(combined, target, { ...split, episodes: split.episodes.slice(1) }), undefined)
  const different = { ...split, episodes: split.episodes.map(ep => ({ ...ep, seconds: 1200 })) }
  assert.equal(resolveDanmaku(combined, target, different), undefined)
})

test('paired sequels use season numbers for both halves, including overlapping absolute numbers', () => {
  const sequel = { ...split, episodes: split.episodes.map((ep, i) => ({ ...ep, number: i + 2 })) }
  const target = episodeTarget('总第3集', 1)!
  const second = resolveDanmaku(combined, target, sequel, 898)
  assert.deepEqual(second, resolveDanmaku(combined, episodeTarget('第2集', 1)!, split, 898))
  assert.deepEqual(resolveDanmaku(combined, target, sequel, 1683), { episodeId: 302 })
  assert.equal(resolveDanmaku(combined, episodeTarget('S02E03', 2)!, sequel, 804)?.episodeId, 302)
  const repeated = { ...sequel, episodes: [...sequel.episodes, sequel.episodes[0]] }
  assert.equal(resolveDanmaku(combined, target, repeated, 898), undefined)
})
