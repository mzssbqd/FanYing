import { strict as assert } from 'node:assert'
import test from 'node:test'
import {
  alternateChoices, alternateSources, exactTitleFirst, firstEpisode, matchingSources, roadChoices,
  sourceQuery, unlabelledMovie, type SourceResults,
} from '../src/player/failover.ts'
import type { Show } from '../src/data/model.ts'
import type { Pick } from '../src/player/source.ts'

function pick(lines: string[][], road = 0, episode = 0): Pick {
  return {
    channel: {
      origin: '模拟源',
      match: { name: '模拟作品', src: '/show' },
      rule: { name: '模拟源', baseURL: 'https://video.example.org/' },
      roads: lines.map((labels, i) => ({
        name: '线路 ' + i,
        episodes: labels.map((label, j) => ({ label, url: 'https://video.example.org/' + i + '/' + j })),
      })),
    },
    road,
    episode,
    relay: true,
    time: 13,
  }
}

const show: Show = {
  id: 1, title: '模拟作品', original: 'TEST', cover: '', tags: [], date: '', kind: 'TV', eps: 12,
}

test('short searches require the full season, even when the bare name is an alias', async () => {
  const sequel = { ...show, title: '模拟作品 第2季', original: '模拟作品', aliases: ['模拟作品', '模拟作品 第二季'] }
  const query = sourceQuery(sequel.title, sequel)
  assert.equal(query.primary, '模拟作品')
  assert.equal(query.fallback, sequel.title)
  const matches = ['模拟作品', '模拟作品 第1季', '模拟作品第二季', '模拟作品 第2季 预告']
    .map((name, i) => ({ name, src: '/' + i }))
  assert.deepEqual(matches.filter(query.matches), [matches[2]])
  const rule = pick([['01']]).channel.rule!
  const results = new Map([[rule, Promise.resolve({ rule, matches })]])
  assert.equal((await matchingSources(sequel, results).take(new AbortController().signal))?.match.src, '/2')
  const channel = pick([['第01集 预告片', 'S01E01', 'S02E01', '第2话 开始', '第03集 特别篇']]).channel
  assert.equal(firstEpisode(channel, sequel, 0, false)?.episode, 2)
  assert.equal(firstEpisode(channel, sequel, 1, false)?.episode, 3)
  assert.equal(firstEpisode(channel, sequel, 2, false), undefined)
})

test('use subject aliases only for automatic searches, keeping ambiguous results manual', async () => {
  const item = { ...show, aliases: ['另一译名'] }
  const query = sourceQuery(item.title, item)
  assert.equal(query.fallback, '另一译名')
  assert.equal(sourceQuery('手选', item).fallback, undefined)
  const rule = pick([['01']]).channel.rule!
  const matches = [item.title, '另一译名'].map((name, i) => ({ name, src: '/' + i }))
  const results = new Map([[rule, Promise.resolve({ rule, matches })]])
  assert.equal(await matchingSources(item, results).take(new AbortController().signal), undefined)
  assert.ok(firstEpisode(pick([['HD中字']]).channel, { ...show, eps: 1 }, 0, false))
})

test('a fast listing waits briefly for a direct stream and stays available as a backup', async () => {
  const rule = pick([['01']]).channel.rule!
  const direct = { ...rule, name: 'MXdm' }
  const matches = [{ name: show.title, src: '/target' }]
  const results: SourceResults = new Map()
  results.set(rule, Promise.resolve({ rule, matches }))
  results.set(direct, new Promise(resolve => setTimeout(() => resolve({ rule: direct, matches }), 15)))
  const next = matchingSources(show, results)
  const signal = new AbortController().signal
  assert.equal((await next.take(signal))?.rule, direct)
  assert.equal((await next.take(signal))?.rule, rule)
  assert.equal(await next.take(signal), undefined)
})

test('cross-source playback matches one unambiguous episode across different list orders', () => {
  const start = { ...pick([['第01集', '第02集']], 0, 1), relay: false }
  const target = pick([['SP2', '02', '01'], ['EP2'], ['2', '02'], ['第2集预告'], ['第12集']]).channel
  assert.deepEqual(alternateChoices(start, target, show).map(p => [p.road, p.episode, p.time, p.relay]),
    [[0, 1, 13, false], [1, 0, 13, false]])
  assert.deepEqual(alternateChoices({ ...start, relay: true }, target, show), [])
  for (const labels of [['02', 'EP02'], ['SP2'], ['1-2'], ['总集篇'], ['预告2']])
    assert.deepEqual(alternateChoices({ ...pick([labels]), relay: false }, target, show), [])
})

test('one-part movies tolerate quality labels but never infer a dub or switch to a trailer', () => {
  const movie = { ...show, eps: 1 }
  const target = pick([['1080P'], ['正片'], ['第1集'], ['国语'], ['预告片'], ['高清', '日语']]).channel
  const roads = (label: string) =>
    alternateChoices({ ...pick([[label]]), relay: false }, target, movie).map(p => p.road)
  assert.deepEqual(roads('HD高清'), [0, 1, 2])
  assert.deepEqual(roads('BD高清'), [0, 1, 2])
  assert.deepEqual(roads('HD国语'), [3])
  assert.deepEqual(roads('HD日语'), [5])
  assert.deepEqual(roads('花絮'), [])
  const chosen = { ...pick([['HD日语', 'HD国语']]), relay: false }
  const unlabeled = pick([['1080P']]).channel
  assert.deepEqual(alternateChoices(chosen, unlabeled, movie), [])
  assert.equal(unlabelledMovie(chosen, unlabeled, movie)?.road, 0)
  assert.equal(unlabelledMovie(chosen, pick([['HD国语']]).channel, movie), undefined)
  assert.equal(unlabelledMovie(chosen, unlabeled, show), undefined)
})

test('put the searched title ahead of films and later seasons, preserving all other results', () => {
  const results = ['模拟作品 剧场版', '模拟作品第二季', '模 拟 作 品', '模拟作品！']
    .map((name, i) => ({ name, src: '/' + i }))
  assert.deepEqual(exactTitleFirst(results, '模拟作品').map(m => m.src), ['/2', '/0', '/1', '/3'])
  assert.deepEqual(exactTitleFirst(results, '模拟作品!').map(m => m.src), ['/3', '/0', '/1', '/2'])
})

test('reuse only enabled, unique, same-title search hits and cancel a pending search', async () => {
  const start = { ...pick([['EP01']]), relay: false }
  const results: SourceResults = new Map()
  for (const [name, titles] of Object.entries({
    模拟源: ['模拟作品'], 禁用: ['模拟作品'], 续集: ['模拟作品2'], 重名: ['模拟作品', '模拟作品'],
    可用: ['模拟作品 第二季', '模 拟 作 品'], 原名: ['Ｔｅｓｔ'],
  })) {
    const rule = { ...start.channel.rule!, name, disabled: name === '禁用' }
    results.set(rule, Promise.resolve({ rule, matches: titles.map((name, i) => ({ name, src: '/' + i })) }))
  }
  const ac = new AbortController()
  const next = alternateSources(show, start, results)
  assert.equal((await next.take(ac.signal))?.rule.name, '可用')
  assert.equal((await next.take(ac.signal))?.rule.name, '原名')
  assert.equal(await next.take(ac.signal), undefined)
  assert.equal(alternateSources({ ...show, id: -1 }, start, results).pending.size, 0)
  assert.equal(alternateSources({ ...show, title: '模拟作品2' }, start, results).pending.size, 0)
  const slow: SourceResults = new Map()
  slow.set({ ...start.channel.rule!, name: '超时' }, new Promise(() => {}))
  const waiting = alternateSources(show, start, slow).take(ac.signal)
  ac.abort()
  assert.equal(await waiting, undefined)
})

test('try the selected line first, wrap once and match the episode even in reverse order', () => {
  const start = pick([['EP02'], ['第1集', '第 ２ 集'], ['02', '01'], ['第1话']], 1, 1)
  const order = (preferred?: number) =>
    roadChoices(start, preferred).map((p) => [p.road, p.episode, p.relay, p.time])
  assert.deepEqual(order(), [[1, 1, true, 13], [2, 0, true, 13], [0, 0, true, 13]])
  assert.deepEqual(order(2)[0], [2, 0, true, 13])
  assert.deepEqual(order(3), order())
  assert.equal(start.road, 1)
})

test('skip missing, ambiguous and mismatched episodes, specials and language versions', () => {
  const start = pick([['第1集'], ['第2集'], ['01', 'EP1'], ['SP1'], ['预告1'], []])
  assert.deepEqual(roadChoices(start), [start])
  const special = pick([['SP 1'], ['第1话'], ['SP1']])
  assert.deepEqual(roadChoices(special).map((p) => p.road), [0, 2])
  const dub = pick([['国语', '日语'], ['日语']])
  assert.deepEqual(roadChoices(dub), [dub])
  const ambiguous = pick([['正片', '正片'], ['正片']])
  assert.deepEqual(roadChoices(ambiguous), [ambiguous])
})

test('deduplicate effective URLs, preserving distinct signed queries', () => {
  const start = pick([['正片'], ['正片'], ['正片']])
  const [first, duplicate, other] = start.channel.roads.map((r) => r.episodes[0])
  first.direct = 'https://video.example.org/play.mp4?q=abc'
  duplicate.url = first.direct + '#fragment'
  other.direct = 'https://video.example.org/play.mp4?q=def'
  assert.deepEqual(roadChoices(start).map((p) => p.road), [0, 2])
})

test('manual playlists are never searched for alternate lines', () => {
  const start = pick([['第1集', '第2集'], ['第1集']])
  delete start.channel.rule
  assert.deepEqual(roadChoices(start), [start])
})

test('Chinese episode labels are accepted consistently, with no positional fallback for extras or duplicates', () => {
  const channel = pick([['第二話', '第一集 预告', '第一话'], ['第一集', '1']]).channel
  assert.equal(firstEpisode(channel, show, 0, false)?.episode, 2)
  assert.equal(firstEpisode(channel, show, 1, false)?.episode, 0)
  assert.deepEqual(alternateChoices({ ...pick([['01']]), relay: false }, channel, show).map(p => p.road), [0])
  assert.equal(firstEpisode(pick([['第一集至第二集', '第一集SP', '第零集']]).channel, show, 0, false), undefined)
})
