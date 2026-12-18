import { strict as assert } from 'node:assert'
import test from 'node:test'
import { nearestFrame } from '../src/player/preview.ts'

test('preview prefers an exact frame and preserves the timestamp of a nearby frame', () => {
  const cache = new Map([[2042, 'first'], [2050, 'next']])
  assert.deepEqual(nearestFrame(cache, 2050, 12), { time: 2050, url: 'next' })
  assert.deepEqual(nearestFrame(cache, 2047, 12), { time: 2050, url: 'next' })
  assert.deepEqual(nearestFrame(cache, 2046, 12), { time: 2042, url: 'first' })
  assert.equal(nearestFrame(cache, 2467, 12), undefined)
  assert.equal(nearestFrame(new Map(), 0, 12), undefined)
})
