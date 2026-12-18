import { strict as assert } from 'node:assert'
import test from 'node:test'
import mdn from './fixtures/mdn-video.json' with { type: 'json' }
import {
  absolute,
  apiMatches,
  apiRoads,
  episodeUrl,
  hlsURL,
  linkedMedia,
  isMedia,
  parseImport,
  pathValues,
  prepare,
  shareRule,
  validateRule,
  type Rule,
} from '../src/rules/engine.ts'
import { offlineList } from '../src/player/playlist.ts'
import { rewriteList } from '../server/media.ts'

const simple: Rule = {
  name: '动画 🌊',
  baseURL: 'https://v.example.org',
  searchURL: 'https://v.example.org/find?q=@keyword',
  searchList: '//li',
  searchName: '//a/text()',
  searchResult: '//a',
  chapterRoads: '//ul',
  chapterResult: '//a',
}
const api: Rule = {
  name: 'API',
  api: '10',
  baseURL: simple.baseURL,
  searchMode: 'api',
  chapterMode: 'api',
  searchApiConfig: {
    request: {
      method: 'POST',
      url: 'https://v.example.org/search',
      bodyType: 'json',
      body: { term: '@keyword', filter: ['animation'] },
      headers: { 'x-kind': 'search' },
    },
    listPath: '$.hits[*]',
    namePath: '$.title',
    sourcePath: '$.id',
  },
  chapterApiConfig: {
    request: { url: 'https://v.example.org/show/@source' },
    format: 'nested',
    roadsPath: '$.roads[*]',
    roadNamePath: '$.label',
    episodesPath: '$.items[*]',
    episodeNamePath: '$.title',
    episodeUrlPath: '$.uri',
  },
}
test('rule links round-trip unicode and deduplicate by case-insensitive name', () => {
  const encoded = shareRule(simple)
  const parsed = parseImport(encoded + '\n' + shareRule(api) + '\n' + encoded)
  assert.deepEqual(parsed.errors, [])
  assert.equal(parsed.duplicates, 1)
  assert.deepEqual(parsed.rules, [simple, api])
  const errors = parseImport(JSON.stringify([simple, { name: 'X' }])).errors
  assert.equal(errors.length, 1)
  assert.throws(() => validateRule({ ...api, api: '11' }))
  assert.throws(() => validateRule({ ...simple, searchList: '' }))
})
test('relative and absolute addresses have bounded public protocols', () => {
  assert.equal(episodeUrl('/watch//?a=3', simple.baseURL), 'https://v.example.org/watch?a=3')
  assert.equal(episodeUrl('http://v.example.org/1/', simple.baseURL), 'https://v.example.org/1')
  for (const url of [
    'data:text/html,a',
    'file:///tmp',
    'javascript:void(0)',
    'https://user:pw@v.example.org/',
  ])
    assert.throws(() => absolute(url))
})
test('the optional MDN sample maps a public repository entry to its playable page', () => {
  const rule = validateRule(mdn)
  const name = 'multiple-video-formats'
  const query = prepare(rule, 'search', name)
  assert.equal(new URL(query.url).hostname, 'api.github.com')
  assert(query.url.endsWith('/' + name + '.html'))
  const [result] = apiMatches(rule, { name: name + '.html' })
  assert.equal(prepare(rule, 'chapter', result.src).url, rule.baseURL + name + '.html')
})

test('XPath GET and POST encode all non-ASCII input exactly once', () => {
  const keyword = '星 & 月 + 雨'
  const get = prepare(simple, 'search', keyword)
  assert.equal(new URL(get.url).searchParams.get('q'), keyword)
  const post = prepare({ ...simple, usePost: true }, 'search', keyword)
  assert.equal(post.url, 'https://v.example.org/find')
  assert.equal(new URLSearchParams(post.body).get('q'), keyword)
  assert.equal(post.method, 'POST')
})
test('JSONPath only accepts declarative field and array access', () => {
  const object = { 'a.b': [{ 'mixed-key': 5 }, { 'mixed-key': 9 }] }
  assert.deepEqual(pathValues(object, "$['a.b'][*].mixed-key"), [5, 9])
  assert.deepEqual(pathValues(object, '$["a.b"][0].mixed-key'), [5])
  assert.deepEqual(pathValues({}, '$.constructor'), [])
  for (const expr of ['$.x[?(@.x)]', '$..children', '$[eval()]', 'path'])
    assert.throws(() => pathValues(object, expr))
})
test('API nested mode accepts POST bodies, opaque IDs and two roads', () => {
  validateRule(api)
  const post = prepare(api, 'search', '空 白')
  assert.deepEqual(JSON.parse(post.body!), { term: '空 白', filter: ['animation'] })
  assert.equal(post.headers['content-type'], 'application/json')
  const matches = apiMatches(api, { hits: [{ title: '星', id: '1/a' }, {}] })
  assert.deepEqual(matches, [{ name: '星', src: '1/a' }])
  assert.equal(prepare(api, 'chapter', matches[0].src).url, 'https://v.example.org/show/1%2Fa')
  const data = {
    roads: [
      { label: '甲', items: [{ title: '预告', uri: '/one' }] },
      { label: '乙', items: [{ title: '正片', uri: '/two' }] },
    ],
  }
  assert.equal(apiRoads(api, data, '1')[1].episodes[0].url, 'https://v.example.org/two')
})
test('delimited and templated episodes retain one-based and zero-based fields', () => {
  const rule: Rule = {
    ...api,
    chapterApiConfig: {
      request: { url: 'https://example.org/', query: { id: '@source' } },
      format: 'delimited',
      roadNamesPath: '$.names',
      roadEpisodesPath: '$.items',
      variables: { code: '$.code' },
      episodePage: {
        url: '/player/@code/@roadNumber/@episodeIndex',
        query: { id: '@source', file: '@episodeUrl' },
      },
    },
  }
  validateRule(rule)
  const rows = apiRoads(rule, { names: '一$$$二', items: '01$a#02$b$$$全$c$3', code: 'test' }, '片名')
  assert.deepEqual(
    rows.map((r) => r.name),
    ['一', '二'],
  )
  const link = new URL(rows[1].episodes[0].url)
  assert.equal(link.pathname, '/player/test/2/0')
  assert.equal(link.searchParams.get('id'), '片名')
  assert.equal(link.searchParams.get('file'), 'c$3')
})
const baseURL = 'https://video.example.org/a/movie.m3u8'
test('chapter APIs preserve the HTTPS media and the configured player page separately', () => {
  const r = validateRule({
    ...api,
    chapterApiConfig: {
      request: { url: 'https://v.example.org/show/@source' },
      format: 'delimited', roadNamesPath: '$.data.vod_play_from', roadEpisodesPath: '$.data.vod_play_url',
      roadSeparator: '$$$', episodeSeparator: '#', fieldSeparator: '$',
      episodePage: { url: 'https://v.example.org/vodplay/@source-@episodeNumber-@roadNumber.html' },
    },
  })
  const direct = baseURL + '?signature=one%2Btwo&part=1'
  const roads = apiRoads(
    r,
    { data: { vod_play_from: 'first', vod_play_url: '国语$' + direct + '#日语$opaque-id' } },
    '311',
  )
  const [a, b] = roads[0].episodes
  assert.equal(a.label, '国语')
  assert.equal(a.direct, direct)
  assert.equal(a.url, 'https://v.example.org/vodplay/311-1-1.html')
  assert.equal(b.direct, undefined)
  assert.equal(b.url, 'https://v.example.org/vodplay/311-2-1.html')
})
test('a wrapper with a nested playlist is a web page, while an encoded media URL is accepted', () => {
  const signed = baseURL + '?time=123&path=a%2Fb'
  const wrapper = 'https://example.org/watch?url=' + encodeURIComponent(baseURL)
  assert.equal(isMedia(wrapper), false)
  assert.equal(hlsURL(wrapper), false)
  assert.equal(linkedMedia(wrapper), undefined)
  assert.equal(linkedMedia(encodeURIComponent(signed)), signed)
  assert.equal(linkedMedia('https%3A%2F%2F%ffbad.mp4'), undefined)
  assert.equal(linkedMedia('https://user:pass@example.org/clip.mp4'), undefined)
  assert.equal(linkedMedia('http://example.org/clip.mp4'), undefined)
  assert.equal(
    linkedMedia('https://example.org/clip.MP4?download=1'),
    'https://example.org/clip.MP4?download=1',
  )
})
test('relay resolves keys, maps, segments and explicit ad breaks only', () => {
  const text =
    '#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI="../key"\n#EXT-X-MAP:URI="init.mp4"\n#EXTINF:6,\nfirst.ts?q=1\n#EXT-X-CUE-OUT:10\nad.ts\n#EXT-X-CUE-IN\nlast.ts\n#EXT-X-ENDLIST'
  const seen: string[] = []
  const clean = rewriteList(text, baseURL, (u) => '/media/' + seen.push(u), true)
  assert.equal(seen.length, 4)
  assert.equal(seen[0], 'https://video.example.org/key')
  assert.equal(seen[2], 'https://video.example.org/a/first.ts?q=1')
  assert.ok(!clean.includes('ad.ts') && !clean.includes('CUE-'))
  assert.match(
    rewriteList(text, baseURL, (u) => u),
    /ad\.ts/,
  )
  assert.throws(() => rewriteList('#EXTM3U\nhttp://127.0.0.1/a', baseURL, (u) => u))
})
test('offline rendition selection keeps associated tracks and refuses live or protected streams', () => {
  const text =
    '#EXTM3U\n#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",URI="audio.m3u8"\n#EXT-X-STREAM-INF:BANDWIDTH=200,RESOLUTION=640x360,AUDIO="audio"\nlow.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=900,RESOLUTION=1280x720,AUDIO="audio"\nhigh.m3u8'
  const selected = offlineList(text, baseURL, (url) => url, 360)
  assert.match(selected, /low\.m3u8/)
  assert.match(selected, /audio\.m3u8/)
  assert.doesNotMatch(selected, /high\.m3u8/)
  assert.match(
    offlineList(text, baseURL, (url) => url),
    /high\.m3u8/,
  )
  assert.throws(() => offlineList('#EXTM3U\n#EXTINF:2\nclip.ts', baseURL, (u) => u), /直播/)
  assert.throws(
    () => offlineList('#EXTM3U\n#EXT-X-KEY:METHOD=AES-128\nclip.ts\n#EXT-X-ENDLIST', baseURL, (u) => u),
    /加密/,
  )
})
