import { strict as assert } from 'node:assert'
import test from 'node:test'
import { bilibili } from '../server/bilibili.ts'
import { danmakuNumber, matchEpisode } from '../src/player/text.ts'

test('automatic matching uses the episode label independently of watch history', () => {
  assert.equal(danmakuNumber('第13话', 0), 13)
  assert.equal(danmakuNumber('EP.０８ 返程', 1), 8)
  assert.equal(danmakuNumber('S02E09', 0), 9)
  assert.equal(danmakuNumber('正片 1080P', 0), 1)
  assert.equal(danmakuNumber('OVA', 1), 2)
  const series = { animeId: 125, episodes: [{ episodeId: 770, episodeTitle: 'SP' }] }
  assert.equal(matchEpisode(series, '第13集', 0), 1250013)
  assert.equal(matchEpisode(series, '正片', 1), 1250002)
  assert.equal(matchEpisode({ episodes: series.episodes }, '第1话', 0), 770)
})

test('search handles alternate titles, media numbers and ambiguous Bangumi mappings', async () => {
  for (const q of ['青春猪头少年不会梦到兔女郎学姐', '兔女郎学姐', 'md134932', '240038']) {
    const result = await bilibili({ q })
    assert('animes' in result && result.animes.some((row) => row.animeId === 134932))
  }
  for (const bgm of [99999999, 146861, 18041]) {
    const result = await bilibili({ bgm }, async () => assert.fail('must not guess a series'))
    assert('errorMessage' in result && result.errorMessage.includes('手动'))
  }
})

test('Bilibili uses only exact main episodes, skips previews and never shifts over a missing number', async () => {
  const urls: string[] = []
  const result = await bilibili({ bgm: 400602 }, async (url) => {
    urls.push(url)
    if (urls.length === 1) return { code: 0, result: { media: { season_id: 46089 } } }
    return { code: 0, result: { media_id: 21087073, season_id: 46089, episodes: [
      { section_type: 0, title: '1', cid: 100 },
      { section_type: 1, title: '8', cid: 200 },
      { section_type: 0, title: '8', cid: 300 },
      { section_type: 0, title: 'SP', cid: 400 },
    ] } }
  })
  assert.deepEqual(urls, ['https://api.bilibili.com/pgc/review/user?media_id=21087073',
    'https://api.bilibili.com/pgc/view/web/season?season_id=46089'])
  assert('bangumi' in result)
  const series = result.bangumi
  assert.equal(series.episodes.length, 3)
  assert.equal(matchEpisode(series, '第 8 话', 0), 300)
  assert.equal(matchEpisode(series, '第 2 集', 1), undefined)
  assert.equal(matchEpisode(series, 'SP', 0), undefined)
  assert.equal(matchEpisode({ ...series, episodes: [...series.episodes, ...series.episodes] }, '第1集', 0), undefined)
})

test('movies distinguish original and dubbed editions and keep long CIDs', async () => {
  const result = await bilibili({ series: 28340776 }, async (url) => url.includes('/review/')
    ? { code: 0, result: { media: { season_id: 48590 } } }
    : { code: 0, result: { media_id: 28340776, season_id: 48590, episodes: [
      { section_type: 0, title: '中文版', cid: 30249781336 },
      { section_type: 0, title: '原版', cid: 30249781264 },
    ] } })
  assert('bangumi' in result)
  assert.equal(matchEpisode(result.bangumi, '正片', 0), 30249781264)
  const xml = '<i><chatid>30249781264</chatid><d p="1.5,1,25,65535,123,0,private,789">A&amp;B</d></i>'
  const reply = await bilibili({ episode: 30249781264 }, undefined, async (url, options) => {
    assert.equal(url, 'https://comment.bilibili.com/30249781264.xml')
    assert.equal(options?.redirect, 'error')
    return new Response(xml)
  })
  assert('xml' in reply && reply.xml.includes('<d p="1.5,1,25,65535">A&amp;B</d>'))
  assert(!reply.xml.includes('private'))
})

test('invalid IDs, other seasons and malformed replies fail without claiming an empty match', async () => {
  for (const episode of ['https://example.org', 0, -7, 2.5, 2 ** 53])
    await assert.rejects(bilibili({ episode }), /编号无效/)
  await assert.rejects(bilibili({ episode: 123 }, undefined, async () => new Response('<i><chatid>321</chatid></i>')), /对应分集/)
  await assert.rejects(bilibili({ series: 99 }, async (url) => url.includes('/review/')
    ? { code: 0, result: { media: { season_id: 2 } } }
    : { code: 0, result: { media_id: 97, season_id: 2, episodes: [] } }), /不匹配/)
})
