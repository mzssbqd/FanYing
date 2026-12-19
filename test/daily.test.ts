import { strict as assert } from 'node:assert'
import test from 'node:test'
import { artwork, buildDaily } from '../server/daily.ts'
import { dayNumber, lineup, sections, type Feature, type Rotation } from '../src/data/daily.ts'
import { blank } from '../src/data/sync.ts'

const day = dayNumber(Date.parse('2026-06-14T16:00:00Z'))
const pool: Feature[] = Array.from({ length: 60 }, (_, i) => ({
  show: { id: 890000 + i, title: '候选' + i, original: '', tags: i === 3 ? ['机战'] : ['日常'],
    date: '2026-05-04', kind: 'TV', eps: 12, score: 7.5, cover: '' },
  image: 'https://example.org/' + i, section: sections[i % 5],
}))

test('Beijing midnight rotates five distinct works and avoids the last seven days', () => {
  assert.equal(dayNumber(Date.parse('2026-06-14T15:59:59.999Z')), day - 1)
  const recent: Rotation[] = []
  for (let d = day; d < day + 8; d++) {
    const ids = lineup(d, pool, blank, false, recent, new Set()).map(f => f.show.id)
    assert.equal(new Set(ids).size, 5)
    assert.ok(!recent.some(r => r.ids.some(id => ids.includes(id))))
    recent.push({ day: d, ids })
    assert.deepEqual(lineup(d, [...pool].reverse(), blank, false, recent, new Set()).map(f => f.show.id), ids)
  }
})

test('personalization uses local tastes only and replaces watched, dropped and failed selections', () => {
  const entry = { show: pool[3].show, at: 1, favorite: true, status: '想看' as const, watched: false }
  const lib = { ...blank, items: { 891000: { ...entry, show: { ...entry.show, id: 891000 } } } }
  const picks = lineup(day, pool, lib, false, [], new Set())
  assert.equal(picks[3].show.id, pool[3].show.id)
  assert.equal(picks[3].section, '猜你喜欢')
  assert.deepEqual(lineup(day, pool, lib, true, [], new Set()), lineup(day, pool, blank, true, [], new Set()))
  const ids = picks.map(f => f.show.id)
  const result = lineup(day, pool, { ...blank, items: {
    [ids[0]]: { ...entry, show: picks[0].show, watched: true },
    [ids[1]]: { ...entry, show: picks[1].show, status: '抛弃' },
  } }, false, [{ day, ids }], new Set([ids[2]]))
  assert.equal(result.length, 5)
  assert.ok(!result.some(f => ids.slice(0, 3).includes(f.show.id)))
  assert.equal(result[3].show.id, ids[3])
})

test('only textless HD art is picked and source credentials stay with the correct service', async () => {
  const keys = { TMDB_READ_TOKEN: 'mock-tmdb', FANART_API_KEY: 'mock-art' }
  const link = { bgm_id: '890000', tmdb_id: 'tv/88/season/1', tvdb_id: '99' }
  const signal = AbortSignal.timeout(2000)
  const good = { file_path: '/image.jpg', width: 1920, height: 1080, iso_639_1: null, vote_count: 5, vote_average: 9 }
  const image = await artwork(link, keys, signal, async (url, init) => {
    assert.equal(url, 'https://api.themoviedb.org/3/tv/88/images?include_image_language=null')
    assert.deepEqual(init?.headers, { Authorization: 'Bearer mock-tmdb' })
    return { backdrops: [{ ...good, iso_639_1: 'ja', file_path: '/text.jpg' },
      { ...good, width: 1280, file_path: '/small.jpg' }, good] }
  })
  assert.equal(image, 'https://image.tmdb.org/t/p/original/image.jpg')
  const url = 'https://assets.fanart.tv/fanart/tv/99/showbackground/example.jpg'
  const second = await artwork(link, keys, signal, async (path, init) => {
    if (path.startsWith('https://api.themoviedb.org/')) return { backdrops: [] }
    assert.equal(path, 'https://webservice.fanart.tv/v3.2/tv/99')
    assert.deepEqual(init?.headers, { 'api-key': 'mock-art' })
    return { showbackground: [{ ...good, url: 'https://example.org/wrong.jpg' }, { ...good, url, lang: '00' }] }
  })
  assert.equal(second, url)
})

test('live groups can feature a non-shelf ID and only send public filters to Bangumi', async () => {
  const result = await buildDaily(day, {}, async (_, init) => {
    const body = JSON.parse(String(init?.body))
    assert.equal(body.keyword, '')
    assert.equal(body.filter.nsfw, false)
    assert.deepEqual(body.filter.type, [2])
    return { data: [
      { id: 890900, date: '2026-05-25', name_cn: '新番', summary: '新番简介', type: 2 },
      { id: 890901, date: '2026-05-25', name_cn: '其他', summary: '不应显示', nsfw: true },
    ] }
  }, async () => [{ bgm_id: '890900', tvdb_id: '100' }], async link => 'https://example.org/' + link.tvdb_id)
  assert.equal(result.length, 1)
  assert.equal(result[0].show.id, 890900)
  assert.equal(result[0].image, 'https://example.org/100')
})
