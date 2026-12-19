import { strict as assert } from 'node:assert'
import test from 'node:test'
import type { Show } from '../src/data/model.ts'
import { searchHits, searchIntent } from '../src/data/search.ts'

const title = '我心里危险的东西'
function item(id: number, name: string, date = '', kind = 'TV'): Show {
  return { id, title: name, original: name, date, kind, cover: '', tags: [], eps: 0 }
}
const rows = [
  item(1, '另一部作品', '2022'),
  item(515869, '剧场版 ' + title, '2026', '剧场版'),
  item(394260, title, '2023'),
  item(635266, title + ' 第三季'),
  item(441795, title + ' 第二季', '2024'),
]
test('title variants expand to the same series and prefer the requested season', () => {
  for (const q of ['我内心的糟糕念头 第2季', '我內心的糟糕念頭 S02', '僕の心のヤバイやつ(第2期)', title + ' Season 2']) {
    const intent = searchIntent(q)
    assert.equal(intent.keyword, title)
    assert.equal(intent.season, 2)
    const hits = searchHits([...rows, rows[0]], intent, 'match')
    assert.deepEqual(hits.map(r => r.show.id), [441795, 394260, 635266, 515869, 1])
    assert.deepEqual(hits.map(r => r.season), [2, 1, 3, 0, 0])
    assert.equal(hits.at(-1)?.matches, false)
  }
})
test('an alias can identify a sequel even if the release has its own subtitle', () => {
  const hits = searchHits([item(317613, '辉夜大小姐想让我告白-超级浪漫-')], searchIntent('辉夜大小姐想让我告白 第三季'), 'match')
  assert.equal(hits[0].season, 3)
})
test('numeric, ambiguous and mistyped titles do not trigger speculative rewrites', () => {
  for (const q of ['86', '自由之翼', '无关作品2', '进击的巨人 第三季 Part.2']) assert.equal(searchIntent(q).keyword, q)
  assert.equal(searchIntent('葬送的芙莉连').suggestion, '葬送的芙莉莲')
  assert.equal(searchIntent('葬送的芙莉连').keyword, '葬送的芙莉连')
  assert.equal(searchHits([item(987, '另一部作品 第二季')], searchIntent('另一'), 'match')[0].season, 0)
})
test('date sorting leaves unknown dates last and remote orders stay intact', () => {
  const query = searchIntent(title)
  for (const sort of ['heat', 'rank', 'score']) assert.deepEqual(searchHits(rows, query, sort).map(h => h.show), rows)
  assert.deepEqual(searchHits(rows, query, 'new').map(h => h.show.date), ['2026', '2024', '2023', '2022', ''])
  assert.deepEqual(searchHits(rows, query, 'old').map(h => h.show.date), ['2022', '2023', '2024', '2026', ''])
})
