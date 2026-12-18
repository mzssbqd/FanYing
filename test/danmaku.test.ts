import assert from 'node:assert/strict'
import test from 'node:test'
import { publicDanmaku, publicSources } from '../server/danmaku.ts'
import { comments, filterDan, matchEpisode, type DanSeries } from '../src/player/text.ts'
import { defaults } from '../src/data/prefs.ts'

const result = (r: unknown) => (r as { bangumi: DanSeries }).bangumi

test('manual search keeps platform namespaces and supports unindexed Bangumi IDs', async () => {
  const search = async (q: string) => (await publicDanmaku({ q, aggregate: true }) as {
    animes: { source: string; animeId: number | string }[]
  }).animes
  const titles = await search('败犬女主太多了！')
  assert(titles.some(a => a.source === 'Gamer' && a.animeId === 38881))
  assert(titles.some(a => a.source === 'Animeko' && a.animeId === 464376))
  assert.deepEqual((await search('bgm88888888')).map(a => a.animeId), [88888888])
  assert.deepEqual((await search('md134932')).map(a => a.animeId), [134932])
  assert.deepEqual(new Set((await search('240038')).map(a => a.source)), new Set(publicSources))
})

test('Animeko uses exact Bangumi episode IDs and pages past the first 100 without guessing gaps', async () => {
  const series = result(await publicDanmaku({ source: 'Animeko', bgm: 975, number: 102 }, async url => {
    assert.equal(url, 'https://api.bgm.tv/v0/episodes?subject_id=975&type=0&limit=100&offset=100')
    const ep = { subject_id: 975, id: 1630, type: 0, sort: 102, name: 'episode' }
    return { total: 1155, data: [ep, { ...ep, type: 1 }, { ...ep, subject_id: 976 }] }
  }))
  assert.equal(series.pageSize, 100)
  assert.equal(matchEpisode(series, '第102话', 0), 1630)
  assert.equal(matchEpisode(series, '第101话', 0), undefined)
  assert.equal(matchEpisode(series, 'SP102', 0), undefined)
})

test('Gamer checks the catalog ID and main season, including episodes missing from the beginning', async () => {
  const series = result(await publicDanmaku({ source: 'Gamer', bgm: 139408 }, async url => {
    assert.equal(url, 'https://api.gamer.com.tw/anime/v1/video.php?videoSn=17981')
    return { data: { video: { videoSn: 17981 }, anime: { acgSn: 78260, episodes: {
      0: [{ episode: 2, videoSn: 17981 }, { episode: 3.5, videoSn: 23613 }],
      1: [{ episode: 1, videoSn: 42 }],
    } } } }
  }))
  assert.equal(matchEpisode(series, '第1集', 0), undefined)
  assert.equal(matchEpisode(series, '第2集', 0), 17981)
  assert.equal(series.episodes.length, 1)
  await assert.rejects(publicDanmaku({ source: 'Gamer', series: 38881 },
    async () => ({ data: { video: { videoSn: 38881 }, anime: { acgSn: 1, episodes: [[]] } } })), /不匹配/)
  const ambiguous = await publicDanmaku({ source: 'Gamer', bgm: 277554 }, async () => assert.fail('merged seasons'))
  assert.match((ambiguous as {errorMessage: string}).errorMessage, /手动/)
})

test('verified multipart indexes never mix seasons or match unrelated video pages', async () => {
  const series = result(await publicDanmaku({ bgm: 139408 }, async url => {
    assert(url.endsWith('bvid=BV1DJdfY8Er5'))
    const page = { part: '阿松 S1E01', cid: 29435428984 }
    return { code: 0, data: { bvid: 'BV1DJdfY8Er5', title: '阿松 1-2季', pages: [
      page, { ...page, part: '阿松 S2E01' }, { ...page, part: '阿松 S1E26' }, { ...page, part: '预告' },
    ] } }
  }))
  assert.equal(matchEpisode(series, '第1集', 0), 29435428984)
  assert.equal(series.episodes.length, 1)
  await assert.rejects(publicDanmaku({ bgm: 50 }, async () => ({ code: 0, data: { bvid: 'BV1wb411p7bx', title: '高达 SEED', pages: [] } })), /不匹配/)
})

test('Gamer and Animeko normalize time, modes and colors, strip identifiers and filter independently', async () => {
  const a = await publicDanmaku({ source: 'Animeko', episode: 1354646 }, undefined, async (url, init) => {
    assert.equal(url, 'https://api.animeko.org/v1/danmaku/1354646')
    assert.equal(init?.redirect, 'error')
    return Response.json({ danmakuList: [{ senderId: 'secret', danmakuInfo: { playTime: 1750, color: -1, text: 'A', location: 'TOP' } }] })
  })
  const g = await publicDanmaku({ source: 'Gamer', episode: 38881 }, undefined, async url => {
    assert.equal(url, 'https://api.gamer.com.tw/anime/v1/danmu.php?geo=TW%2CHK&videoSn=38881')
    return Response.json({ data: { danmu: [{ userid: 'secret', text: 'A', time: 15, position: 2, color: '#ffee00' }] } })
  })
  assert.deepEqual(a, { comments: [{ p: '1.75,5,16777215,Animeko', m: 'A' }] })
  assert.deepEqual(g, { comments: [{ p: '1.5,4,16772608,Gamer', m: 'A' }] })
  const combined = [...comments(g), ...comments(a), ...comments([{ p: '2,1,0,爱奇艺', m: 'B' }])]
  assert.deepEqual(filterDan(combined, { ...defaults, danmakuSources: publicSources }).map(r => r.source), ['Gamer', '爱奇艺'])
  assert.deepEqual(filterDan(combined, { ...defaults, danmakuSources: ['Animeko'] }), comments(a))
})

test('malformed sources, invalid IDs and failures are distinct from valid empty feeds', async () => {
  for (const source of ['Animeko', 'Gamer', 'unknown']) {
    await assert.rejects(publicDanmaku({ source, episode: 'https://example.org' }), /无效|未知/)
  }
  const p = { source: 'Animeko', episode: 123 }
  await assert.rejects(publicDanmaku(p, undefined, async () => Response.json({ error: 1 })), /格式无效/)
  await assert.rejects(publicDanmaku(p, undefined, async () => new Response('', { status: 429 })), /429/)
  assert.deepEqual(await publicDanmaku(p, undefined, async () => Response.json({ danmakuList: [] })), { comments: [] })
})
