import { strict as assert } from 'node:assert'
import test from 'node:test'
import { fetchPublic, webdav, type Outbound } from '../server/requests.ts'
import { type Watch, watchKey } from '../src/data/model.ts'
import { replayHistory } from '../src/data/native.ts'
import { nativeExport } from '../src/data/native-export.ts'
import { blank, backupFromFile } from '../src/data/sync.ts'

const mock = { url: 'https://dav.example.org/folder/', name: 'fixture', password: 'test-only' }
const id = 'c724706a-b4db-4862-b6cb-e4d013ccdc36'
function row(episode: number, at: number): Watch {
  return {
    show: { id: 900001, original: 'Demo', title: '模拟动画', cover: '', tags: ['测试'], date: '', kind: 'TV', eps: 3 },
    entry: { rule: 'mock', title: '模拟动画', source: '/series/900001', road: 0, episode, label: '第 ' + (episode + 1) + ' 集' },
    seconds: 12.375, duration: 1200, complete: false, at,
  }
}
const first = row(0, 100)
const next = row(1, 110)
next.entry.road = 2
next.seconds = 88.005
const fixture = {
  ...blank,
  history: { first, next },
  shield: { text: 'one\ntwo\none\n' + 'x'.repeat(65), at: 120 },
}

test('manual exports round-trip through a mock WebDAV device directory and never replace a file', async () => {
  const files = new Map<string, string>()
  const send = async (url: string, opts: Outbound) => {
    assert.equal(opts.noRedirect, true)
    if (opts.method === 'PUT') {
      assert.equal(opts.headers?.['if-none-match'], '*')
      assert.equal(opts.headers?.['if-match'], undefined)
      if (files.has(url)) return new Response(null, { status: 412 })
      files.set(url, opts.body!)
      return new Response(null, { status: 201 })
    }
    return new Response(files.get(url), { status: files.has(url) ? 200 : 404 })
  }
  for (const kind of ['changes', 'shield'] as const) {
    const { file, text, count, skipped } = nativeExport(fixture, kind, id)
    const history = kind === 'changes'
    const target = mock.url + 'kazumiSync/' + (history ? 'history/changes/' : 'danmakuShield/') + file
    const request = { ...mock, file, text, op: history ? 'exportChanges' : 'exportShield' }
    assert.equal(count, 2)
    assert.equal(skipped, history ? 0 : 2)
    await assert.rejects(webdav(request, send), /不支持/)
    assert(!files.has(target))
    assert.deepEqual(await webdav(request, send, true), { ok: true })
    assert.equal(files.get(target), text)
    await assert.rejects(webdav({ ...request, etag: '*' }, send, true), /已存在/)
    const read = await webdav({ ...mock, op: kind, file }, send)
    assert('text' in read && read.text === text)
    if (history) {
      const restored = backupFromFile(replayHistory(undefined, [read.text, read.text]))
      for (const w of [first, next]) {
        const h = restored.history[watchKey(w.show.id, w.entry)]
        assert.equal(h.seconds, w.seconds)
        assert.equal(h.at, w.at)
        assert.equal(h.show.title, w.show.title)
      }
      assert.equal(Object.keys(restored.history).length, 2)
      const deletion = JSON.stringify({ op: 'deleteHistory', entityKey: 'mock900001::online', eventId: 'old:1', updatedAt: 150 })
      assert.equal(replayHistory(undefined, [deletion, read.text]).histories.length, 0)
    } else {
      const data = JSON.parse(read.text)
      assert.equal(backupFromFile(data).shield?.text, 'one\ntwo')
      data.entries.push({ rule: 'one', updatedAt: 100, deviceId: 'another', deleted: true })
      assert.equal(backupFromFile(data).shield?.text, 'two')
    }
  }
  assert.equal(files.size, 2)
})

test('only active online episodes with a single matching source and latest progress are exported', () => {
  const other = (source: string) => ({ ...first, entry: { ...first.entry, source, episode: 2 } })
  const { text, count, skipped } = nativeExport({
    ...fixture,
    cleared: 10,
    history: {
      ...fixture.history,
      cleared: row(2, 10),
      removed: { ...row(2, 120), deleted: true },
      alternate: { ...first, entry: { ...first.entry, road: 4 }, at: 99 },
      mismatch: other('/other/series'),
      local: { ...first, show: { ...first.show, id: -1 } },
      special: { ...first, entry: { ...first.entry, special: { kind: 1, index: 0 } } },
      query: other('/page?test=ignored'),
      address: other('https://test@example.org/ignored'),
      opaque: other('file:ignored'),
    },
  }, 'changes')
  assert.equal(count, 2)
  assert.equal(skipped, 7)
  assert.doesNotMatch(text, /ignored|other|deleteHistory|clearAll/)
  assert.equal(replayHistory(undefined, [text]).histories[0].progresses[1].road, 0)
  assert.throws(() => nativeExport(blank, 'changes'), /没有/)
  assert.throws(() => nativeExport(blank, 'shield'), /没有/)
})

test('reject invalid export bodies and paths before transport; never follow a redirect', async () => {
  const request = { ...mock, ...nativeExport(fixture, 'changes', id), op: 'exportChanges' }
  const shield = { ...mock, ...nativeExport(fixture, 'shield', id), op: 'exportShield' }
  const fail = async (): Promise<Response> => assert.fail('invalid request reached the transport')
  for (const file of ['../snapshot.json', '../' + request.file, 'snapshot.json', 'remote.jsonl', id + '.jsonl?x'])
    await assert.rejects(webdav({ ...request, file }, fail, true), /文件名/)
  for (const text of [
    '{}',
    request.text.replace('upsertProgress', 'clearAll'),
    request.text.replace(id, 'other'),
    request.text.replace('"nameCn":"模拟动画"', '"nameCn":false'),
    request.text.replace('"entryKind"', '"episodePageUrl":[], "entryKind"'),
  ])
    await assert.rejects(webdav({ ...request, text }, fail, true), /内容无效/)
  await assert.rejects(webdav({ ...shield, text: shield.text.replace('false', 'true') }, fail, true), /内容无效/)
  await assert.rejects(webdav({ ...request, text: 'x'.repeat(8 * 1024 * 1024 + 1) }, fail, true), /8 MB/)
  await assert.rejects(webdav({ ...request, url: 'http://dav.example.org/' }, fail, true), /HTTPS/)
  await assert.rejects(webdav(request, async () => new Response(null, { status: 409 }), true), /目录不可用/)
  let visits = 0
  await assert.rejects(webdav(request, (url, opts) => fetchPublic(url, opts, async () => {
    visits++
    return new Response(null, { status: 307, headers: { location: 'https://elsewhere.example.org/' } })
  }), true), /重定向/)
  assert.equal(visits, 1)
})

test('cloud WebDAV only creates missing files or updates a single strong revision', async () => {
  const request = { ...mock, op: 'write', data: blank }
  const refuse = async (): Promise<Response> => assert.fail('invalid version reached the transport')
  for (const etag of ['*', 'W/"weak"', '"a", "b"', 'invalid', '', null]) {
    await assert.rejects(webdav({ ...request, etag }, refuse, true), /版本/)
    const preview = await webdav({ ...mock, op: 'read' }, async () => Response.json(blank, {
      headers: etag ? { etag } : {},
    }), true)
    assert.deepEqual(preview, { data: blank, etag: null })
  }
  await assert.rejects(webdav({ ...request, newFile: true, etag: '"v2"' }, refuse, true), /版本/)
  const file = { ...request, newFile: true }
  const create = async (_url: string, opts: Outbound) => {
    assert.equal(opts.method, 'PUT')
    assert.equal(opts.headers?.['if-none-match'], '*')
    assert.equal(opts.headers?.['if-match'], undefined)
    assert.equal(opts.noRedirect, true)
    return new Response(null, { status: 201 })
  }
  assert.deepEqual(await webdav(file, create, true), { ok: true })
  for (const body of [file, { ...request, etag: '"v2"' }])
    await assert.rejects(webdav(body, async () => new Response(null, { status: 412 }), true), { status: 409 })
})

test('old offline records with a path cannot be exported as online history', () => {
  const offline = backupFromFile({ schemaVersion: 1, histories: [{
    bangumiItem: { id: 901, name: 'mock' }, adapterName: 'mock', entryKind: 'offline',
    lastSrc: '/local/movie', lastWatchEpisode: 1, lastWatchTime: 1234,
  }] }, blank, true)
  assert.equal(Object.values(offline.history)[0].entry.source, '')
  assert.throws(() => nativeExport(offline, 'changes'), /没有/)
})
