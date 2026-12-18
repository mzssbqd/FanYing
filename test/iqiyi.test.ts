import { strict as assert } from 'node:assert'
import test from 'node:test'
import { deflateSync } from 'node:zlib'
import { iqiyi } from '../server/iqiyi.ts'
import albums from '../server/iqiyi.json' with { type: 'json' }

const ok = (data: object) => Response.json({ code: 'A00000', data })
const details = (durationSec: number) => ok({ tvId: 385274600, durationSec, displayBarrage: true })
function xml(text: string) {
  return new Response(new Uint8Array(deflateSync('<danmu><code>A00000</code>' + text + '</danmu>')))
}
const bullet = (time: number) => xml('<bulletInfo><uid>private</uid><content>A&amp;B</content>' +
  '<showTime>' + time + '</showTime><color>ff0000</color></bulletInfo>')

test('iQIYI rejects invalid numbers and does not auto-select ambiguous movie collections', async () => {
  const forbidden = async () => assert.fail('no outbound request expected')
  for (const id of [0, -7, 1.5, 2 ** 53, 'https://example.org', '975']) {
    await assert.rejects(iqiyi({ episode: id }, forbidden), /编号无效/)
    await assert.rejects(iqiyi({ series: id }, forbidden), /编号无效/)
    await assert.rejects(iqiyi({ bgm: 975, number: id }, forbidden), /编号无效/)
  }
  assert.equal(new Set(albums.map(a => a.bgm)).size, albums.length)
  assert.equal(new Set(albums.map(a => a.album)).size, albums.length)
  assert('errorMessage' in await iqiyi({ bgm: 311 }, forbidden))
})

test('iQIYI pages by target number and retains gaps in main episodes for auto and manual matching', async () => {
  const urls: string[] = []
  const result = await iqiyi({ bgm: 975, number: 101 }, async (url, init) => {
    urls.push(String(url))
    assert.equal(init?.redirect, 'error')
    if (urls.length === 1) return Response.json({ code: '0', data: 202861101 })
    const ep = { tvId: 385445500, order: 101, contentType: 1, effective: true, name: '航海王 第101集' }
    return ok({ albumId: '202861101', total: 1181, epsodelist: [
      ep, { ...ep, order: 102, contentType: 2 }, { ...ep, order: 103, effective: false },
      { ...ep, tvId: 385445599, order: 104, name: '航海王 第104集' },
    ] })
  })
  assert.deepEqual(urls, ['https://pcw-api.iq.com/api/decode/19rrhb3xvl?platformId=3&modeCode=intl&langCode=sg',
    'https://pcw-api.iqiyi.com/albums/album/avlistinfo?aid=202861101&page=3&size=50'])
  assert('bangumi' in result)
  assert.deepEqual(result.bangumi, { source: '爱奇艺', total: 1181, pageSize: 50, episodes: [
    { number: 101, episodeId: 385445500, episodeTitle: '航海王 第101集' },
    { number: 104, episodeId: 385445599, episodeTitle: '航海王 第104集' },
  ] })
  assert.deepEqual(await iqiyi({ series: 975, number: 104 }, async () => assert.fail('cached page')), result)
})

test('iQIYI uses absolute times across all segments and discards private fields', async () => {
  const urls: string[] = []
  const result = await iqiyi({ episode: 385274600 }, async (url, init) => {
    urls.push(String(url))
    assert.equal(init?.redirect, 'error')
    return urls.length === 1 ? details(1500) : bullet(1 + (urls.length - 2) * 300)
  })
  assert.deepEqual(urls, ['https://pcw-api.iqiyi.com/video/video/baseinfo/385274600',
    ...[1, 2, 3, 4, 5].map(n => 'https://cmts.iqiyi.com/bullet/46/00/385274600_300_' + n + '.z')])
  assert('comments' in result && !result.warning)
  assert.deepEqual(result.comments, [1, 301, 601, 901, 1201].map(time => ({ p: time + ',1,16711680,爱奇艺', m: 'A&B' })))
})

test('iQIYI reports partial failures and rejects corrupt or oversized responses', async () => {
  const result = await iqiyi({ episode: 385274600 }, async url => {
    if (String(url).includes('baseinfo')) return details(601)
    if (String(url).endsWith('_1.z')) return new Response('', { status: 503 })
    if (String(url).endsWith('_2.z')) return xml('x'.repeat(4 * 1024 * 1024))
    return bullet(601)
  })
  assert('comments' in result && result.warning?.includes('1/3'))
  assert.equal(result.comments[0].p, '601,1,16711680,爱奇艺')
  for (const bad of [new Response('uncompressed'), xml('<!DOCTYPE x>'), new Response(new Uint8Array(1024 * 1024 + 1))])
    await assert.rejects(iqiyi({ episode: 385274600 }, async url =>
      String(url).includes('baseinfo') ? details(1) : bad), /未能加载/)
  await assert.rejects(iqiyi({ episode: 999 }, async () => details(30)), /分集信息无效/)
  await assert.rejects(iqiyi({ series: 240038 }, async url => String(url).includes('decode')
    ? Response.json({ code: '0', data: 123 }) : ok({ albumId: 321, epsodelist: [] })), /不匹配/)
})

test('iQIYI bounds segment fan-out and shares the comment budget across the timeline', async () => {
  let active = 0, maxActive = 0, requests = 0
  const result = await iqiyi({ episode: 385274600 }, async url => {
    if (String(url).includes('baseinfo')) return details(31 * 300)
    const n = ++requests
    maxActive = Math.max(maxActive, ++active)
    await new Promise(resolve => setImmediate(resolve))
    active--
    return xml(('<bulletInfo><showTime>' + n * 300 + '</showTime><content>测试</content></bulletInfo>').repeat(500))
  })
  assert.equal(requests, 30)
  assert.equal(maxActive, 3)
  assert('comments' in result && result.warning?.includes('30/31'))
  assert(result.comments.length <= 10000)
  assert.equal(result.comments.at(-1)?.p, '9000,1,16777215,爱奇艺')
})
