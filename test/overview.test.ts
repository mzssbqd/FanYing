import { strict as assert } from 'node:assert'
import test from 'node:test'
import type { Entry, Show, Watch } from '../src/data/model.ts'
import { overview } from '../src/data/overview.ts'
import type { Snapshot } from '../src/data/sync.ts'

const empty: Snapshot = { schema: 1, items: {}, history: {}, cleared: 0 }
function show(id: number): Show {
  return { id, title: 'Test ' + id, original: '', cover: '', tags: [], date: '', kind: '', eps: 10 }
}
function watch(id: number, at: number, entry: Partial<Entry> = {}): Watch {
  return {
    show: show(id),
    entry: { rule: 'A', source: 'test', title: 'Test', road: 0, episode: 0, label: String((entry.episode ?? 0) + 1), ...entry },
    seconds: 0,
    duration: 0,
    complete: false,
    at,
  }
}

test('deleted and cleared history is excluded, including the clear timestamp', () => {
  const history = { old: watch(1, 1), boundary: watch(2, 2), removed: { ...watch(3, 3), deleted: true } }
  const none = { shows: 0, episodes: 0, following: 0, favorites: 0, recent: [] }
  assert.deepEqual(overview(empty), none)
  assert.deepEqual(overview({ ...empty, cleared: 2, history }), none)
})

test('zero-second records count once per show, episode kind and index across sources', () => {
  const history = {
    first: watch(1, 10),
    alternate: watch(1, 11, { rule: 'B', source: 'other', road: 1 }),
    second: watch(1, 12, { episode: 1 }),
    special: watch(1, 13, { episode: 2, special: { kind: 1, index: 0 } }),
    alternateSpecial: watch(1, 14, { episode: 4, special: { kind: 1, index: 0 } }),
    opening: watch(1, 15, { episode: 3, special: { kind: 2, index: 0 } }),
    local: watch(-1, 9),
  }
  const stats = overview({ ...empty, history })
  assert.equal(stats.shows, 2)
  assert.equal(stats.episodes, 5)
  assert.deepEqual(stats.recent, [history.opening, history.local])
})

test('recent keeps the latest record per show and limits only the preview to three', () => {
  const history = {
    newest: { ...watch(1, 50), complete: true, seconds: 10, duration: 10 },
    older: watch(1, 45, { episode: 1 }),
    fourth: watch(4, 10),
    third: watch(3, 30),
    second: watch(2, 40),
    deleted: { ...watch(2, 60, { episode: 1 }), deleted: true },
  }
  const stats = overview({ ...empty, history })
  assert.equal(stats.shows, 4)
  assert.equal(stats.episodes, 5)
  assert.deepEqual(stats.recent, [history.newest, history.second, history.third])
})

test('watched marks count titles without inventing episodes, favorites or recent plays', () => {
  const result = overview({
    ...empty,
    items: {
      1: { show: show(1), status: '未收藏', watched: true, favorite: true, at: 1 },
      2: { show: show(2), status: '看过', watched: true, favorite: false, at: 2 },
      3: { show: show(3), status: '想看', watched: false, favorite: false, at: 3 },
      4: { show: show(4), status: '搁置', watched: false, favorite: true, at: 4 },
    },
  })
  assert.deepEqual(result, { shows: 2, episodes: 0, following: 3, favorites: 2, recent: [] })
})

test('a watched mark and a playback record for the same title count once', () => {
  const first = watch(1, 3)
  const result = overview({
    ...empty, history: { first },
    items: { 1: { show: first.show, status: '未收藏', watched: true, favorite: false, at: 2 } },
  })
  assert.deepEqual(result, { shows: 1, episodes: 1, following: 0, favorites: 0, recent: [first] })
})

test('a reversed backup road neither duplicates the same episode nor hides a different one', () => {
  const first = watch(8, 10)
  const backup = watch(8, 11, { road: 1, label: '第 01 集', episode: 2 })
  const second = watch(8, 12, { road: 2, label: 'EP02', episode: 0 })
  assert.equal(overview({ ...empty, history: { first, backup } }).episodes, 1)
  assert.equal(overview({ ...empty, history: { first, second } }).episodes, 2)
})
