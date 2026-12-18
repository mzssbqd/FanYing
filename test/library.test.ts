import { strict as assert } from 'node:assert'
import test from 'node:test'
import {
  films,
  index,
  localSearch,
  shelf,
  smallShow,
  watchKey,
  prettyTime,
  type Watch,
} from '../src/data/model.ts'
import {
  blank,
  combine,
  allAreas,
  decodeSnapshot,
  fromSelections,
  toSelections,
  merge,
  backupFromFile,
  fromBangumi,
  type Snapshot,
} from '../src/data/sync.ts'
import { replayHistory } from '../src/data/native.ts'
import { comments, cues, filterDan } from '../src/player/text.ts'
import { defaults } from '../src/data/prefs.ts'
import { elapsed, validPosition } from '../src/data/party.ts'
import { show } from '../server/metadata.ts'

test('demo catalog IDs map to distinct Bangumi entries and featured films', () => {
  assert.equal(shelf.length, 19)
  assert.equal(index.size, shelf.length)
  for (const s of shelf) {
    assert.match(s.key, /^a[0-9]{3}$/)
    assert.match(s.cover, /^https:\/\/lain.bgm.tv\//)
    assert.ok(s.id > 0 && s.title && s.original)
  }
  for (const f of films) assert.equal(index.get(f.id)?.title, f.title)
  assert.ok(localSearch('千と千尋').some((s) => s.id === 311))
  assert.equal(localSearch('400602')[0].id, 400602)
  assert.equal(prettyTime(3620.6), '01:00:20')
  assert.equal(prettyTime(NaN), '00:00')
  assert.equal(show({ id: 1, name: 'X', eps: 28, total_episodes: 36 }).eps, 28)
})
test('selections preserve independent flags and reject unknown IDs', () => {
  const value = {
    selections: [
      { id: 'a001', watched: false, favorite: true },
      { id: 'a009', watched: true, favorite: false },
    ],
  }
  const data = fromSelections(value, blank)
  assert.deepEqual(
    toSelections(data).selections.map(({ id, watched, favorite }) => ({ id, watched, favorite })),
    value.selections,
  )
  assert.throws(() =>
    fromSelections({ selections: [{ id: 'bad', watched: true, favorite: false }] }, blank),
  )
  assert.equal(Object.keys(blank.items).length, 0)
  const id = shelf[0].id
  const prior = {
    ...data,
    items: { [id]: { ...data.items[id], status: '在看' as const, note: '保留笔记', rating: 9 } },
  }
  const merged = backupFromFile(
    { selections: [{ id: shelf[0].key, watched: true, favorite: false }] },
    prior,
  )
  assert.equal(merged.items[id].note, '保留笔记')
  assert.equal(merged.items[id].status, '在看')
  assert.equal(merged.items[id].rating, 9)
  assert(merged.items[id].watched && !merged.items[id].favorite)
})
const series = smallShow(shelf[0])
const entry = { rule: '源', source: '/bd', title: '片名', road: 1, episode: 0, label: '01' }
const history = (at: number, deleted = false): Snapshot => {
  const v: Watch = { entry, show: series, at, deleted, complete: false, seconds: 20, duration: 80 }
  return { ...blank, history: { [watchKey(series.id, entry)]: v } }
}
test('offline deletion and clearing beat older snapshots in either merge direction', () => {
  assert.deepEqual(merge(history(10), history(20, true)), history(20, true))
  assert.deepEqual(merge(history(20, true), history(10)), history(20, true))
  const clear = { ...blank, cleared: 11 }
  assert.deepEqual(merge(clear, history(10)), clear)
  assert.deepEqual(merge(history(10), clear), clear)
  assert.deepEqual(merge(clear, history(12)), { ...history(12), cleared: 11 })
  assert.deepEqual(combine(history(16), history(21), { ...allAreas, history: false }), history(16))
})
test('invalid backup data cannot overwrite a live record', () => {
  const data = history(1)
  assert.deepEqual(decodeSnapshot(JSON.parse(JSON.stringify(data))), data)
  assert.throws(() => decodeSnapshot({ ...data, history: { bad: Object.values(data.history)[0] } }))
  Object.values(data.history)[0].seconds = -3
  assert.throws(() => decodeSnapshot(data))
  assert.throws(() => backupFromFile(null))
})
test('native history snapshot converts one-based episodes and milliseconds', () => {
  const data = backupFromFile({
    schemaVersion: 1,
    histories: [
      {
        bangumiItem: { id: 1, name: '示例' },
        adapterName: 'A',
        lastSrc: '/page',
        lastWatchEpisode: 2,
        lastWatchTime: 1000,
        progresses: { 2: { episode: 2, road: 0, progressMs: 5001, updatedAtMs: 900 } },
      },
    ],
  })
  const row = Object.values(data.history)[0]
  assert.equal(row.entry.episode, 1)
  assert.equal(row.seconds, 5.001)
  assert.equal(row.at, 1000)
  const shield = backupFromFile({
    version: 1,
    entries: [
      { rule: 'a', updatedAt: 1, deleted: false },
      { rule: 'b', updatedAt: 2, deleted: true },
    ],
  })
  assert.equal(shield.shield?.text, 'a')
})
test('Bangumi merge respects priority without erasing personal notes or ratings', () => {
  const src: Snapshot = {
    ...blank,
    items: {
      [series.id]: {
        show: series,
        at: 555,
        watched: false,
        favorite: true,
        status: '在看',
        note: '自用',
        rating: 8,
      },
    },
  }
  const remote = [{ show: series, at: 300, type: 2, rate: 0 }]
  assert.equal(fromBangumi(remote, src, 'latest').items[series.id].status, '在看')
  const item = fromBangumi(remote, src, 'remote').items[series.id]
  assert.equal(item.status, '看过')
  assert.equal(item.watched, true)
  assert.equal(item.favorite, true)
  assert.equal(item.rating, 8)
  assert.equal(item.note, '自用')
})
test('SRT, VTT and ASS render plain text cues in chronological order', () => {
  const value = cues(
    '1\r\n00:00:01,200 --> 00:00:04,020\r\n<i>一</i>\r\n二\r\n\r\n2\r\n00:00:00,120 --> 00:00:00,960\r\n三',
  )
  assert.equal(value[1].text, '一\n二')
  assert.equal(value[0].start, 0.12)
  assert.equal(cues('WEBVTT\n\n00:01.000 --> 00:05.200 align:start\ntext')[0].end, 5.2)
  assert.equal(
    cues('[Events]\nDialogue: 0,0:01:02.12,0:01:09.34,Default,,0,0,0,,{\\b1}测试,文字\\N第二行')[0].text,
    '测试,文字\n第二行',
  )
  assert.throws(() => cues('<script>bad()</script>'))
})
test('danmaku source filtering, repeated lines, timed reappearance and block list', () => {
  const items = comments({
    comments: [
      { p: '0,1,16777215,[BiliBili]', m: 'A' },
      { p: '1,4,255,[Gamer]', m: 'B' },
      { p: '5,1,0,[BiliBili]', m: 'A' },
      { p: '20,5,0,[BiliBili]', m: 'A' },
      { p: '-1,1,0,', m: '无效' },
    ],
  })
  assert.equal(items.length, 4)
  assert.equal(items[1].color, '#0000ff')
  assert.deepEqual(
    filterDan(items, { ...defaults, muteWords: 'b' }).map((v) => v.time),
    [0, 20],
  )
  assert.deepEqual(
    filterDan(items, { ...defaults, danmakuSources: ['Gamer'] }).map((v) => v.time),
    [1],
  )
  assert.equal(
    filterDan(items, { ...defaults, danmakuScroll: false, danmakuTop: false, danmakuBottom: false }).length,
    0,
  )
})
test('party timestamps include playback speed, pauses and duration limit', () => {
  const p = { time: 1, rate: 2, paused: false, duration: 5, episode: 0 }
  assert.ok(validPosition(p))
  assert.equal(elapsed(p, 1000, 2000).time, 3)
  assert.equal(elapsed(p, 1000, 5000).time, 5)
  assert.equal(elapsed({ ...p, paused: true }, 1000, 5000).time, 1)
  assert(!validPosition({ ...p, episode: -1 }))
})
const nativeEvent = (op: string, updatedAt: number, patch: Record<string, unknown> = {}) =>
  JSON.stringify({
    eventId: 'device:' + updatedAt,
    updatedAt,
    op,
    deviceId: 'device',
    seq: updatedAt,
    bangumiItem: { id: 58, name: '测试作品' },
    adapterName: 'A',
    episode: 1,
    road: 0,
    progressMs: 4300,
    ...patch,
  }) + '\n'

test('native journal merges separate watch and progress clocks, device ties and repeated files in either order', () => {
  const base = {
    schemaVersion: 1,
    histories: [
      {
        adapterName: 'A',
        bangumiItem: { id: 58, name: '测试作品' },
        lastWatchEpisode: 1,
        lastSrc: '/one',
        lastWatchTime: 10,
        progresses: { 1: { episode: 1, road: 1, progressMs: 123, updatedAtMs: 12 } },
      },
    ],
    itemVersions: { A58: '0000000000000010|A:1' },
    progressVersions: { A58: { 1: '0000000000000012|A:2' } },
  }
  const deviceA =
    nativeEvent('upsertProgress', 7) +
    nativeEvent('upsertWatchState', 15, { episode: 2, lastSrc: '/two', lastWatchEpisodeName: '第二夜' }) +
    nativeEvent('upsertProgress', 17, { episode: 2, road: 1 })
  const deviceB =
    nativeEvent('upsertProgress', 17, { episode: 2, road: 2, progressMs: 5001, eventId: 'other:1' }) +
    nativeEvent('upsertWatchState', 9, { lastSrc: '/old' })
  const raw = replayHistory(base, [deviceB, deviceA, deviceB])
  assert.deepEqual(raw, replayHistory(base, [deviceA, deviceB]))
  assert.equal(base.histories[0].lastSrc, '/one')
  const watches = Object.values(backupFromFile(raw).history).sort(
    (a, b) => a.entry.episode - b.entry.episode,
  )
  assert.equal(watches.length, 2)
  assert.equal(watches[0].seconds, 0.123)
  assert.equal(watches[1].seconds, 5.001)
  assert.equal(watches[1].at, 17)
  assert.equal(watches[1].entry.road, 2)
  assert.equal(watches[1].entry.label, '第二夜')
  assert.equal(watches[1].entry.source, '/two')
})
test('native journal old and scoped deletions, clearing, offline slots and later restoration stay local to the imported records', () => {
  const a =
    nativeEvent('upsertWatchState', 10) + nativeEvent('upsertProgress', 11, { entryKind: 'offline' })
  const del = nativeEvent('deleteHistory', 14, { entityKey: 'A58' })
  const cleared = nativeEvent('clearAll', 15)
  const later = nativeEvent('upsertProgress', 18, { lastSrc: '/new', lastWatchEpisodeName: '恢复' })
  const older = replayHistory(undefined, [del, a])
  assert.equal(older.histories.length, 1)
  assert.equal(older.histories[0].entryKind, 'offline')
  assert.equal(replayHistory(undefined, [a, del, cleared]).histories.length, 0)
  const journal = backupFromFile(replayHistory(undefined, [later, cleared, del, a]))
  assert.equal(Object.values(journal.history)[0].entry.source, '/new')
  assert.equal(journal.cleared, 0)
  assert.equal(Object.keys(merge(history(7), journal).history).length, 2)
  const base = {
    schemaVersion: 1,
    histories: [],
    clearVersion: '0000000000000010|device:10',
    deletedVersions: { 'A58::offline': '0000000000000012|a:1' },
  }
  assert.equal(replayHistory(base, [a]).histories.length, 0)
  assert.throws(() => replayHistory(base, ['{"op":']), /损坏/)
  assert.throws(
    () => replayHistory(undefined, [nativeEvent('upsertProgress', 12, { episode: -1 })]),
    /集号/,
  )
  assert.throws(
    () => replayHistory(undefined, [nativeEvent('upsertProgress', 12, { progressMs: -11 })]),
    /进度/,
  )
})
test('same-time native shield entries use device order before deletion status', () => {
  const a = { rule: '示例一', updatedAt: 1, deviceId: 'a', deleted: true }
  const b = { ...a, deviceId: 'b', deleted: false }
  const c = { ...a, rule: '示例二' },
    d = { ...c, deleted: false }
  for (const entries of [
    [a, b, c, d],
    [d, c, b, a],
  ])
    assert.equal(backupFromFile({ version: 1, entries }).shield?.text, '示例一')
})
