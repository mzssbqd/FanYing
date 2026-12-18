import { firstProfile } from '../data/account.ts'
import { useSyncExternalStore } from 'react'
import type { Entry, Show } from '../data/model.ts'
import { smallShow, watchKey } from '../data/model.ts'
import { getPrefs, notify } from '../data/store.ts'
import { message } from '../data/request.ts'
import { available, ensureOffline } from '../data/offline.ts'
import type { Cue, Dan } from './text.ts'
import { isPlaylist, offlineList } from './playlist.ts'

const prefix = 'kazumi-media-'
const owner = firstProfile ? firstProfile.scope + '-' : ''
const path = (id: string, file: string) => '/offline/' + id + '/' + file
export type SavedTracks = { name: string; captions: Cue[]; dots: Dan[] }
export type Saved = {
  tracks?: boolean
  id: string
  show: Show
  entry: Entry
  url: string
  bytes: number
  created: number
  hls: boolean
}
export type Candidate = {
  tracks?: SavedTracks
  show: Show
  entry: Entry
  url: string
  hls?: boolean
  height?: number
  file?: File
}
type Task = {
  id: string
  source: Candidate
  state: 'queued' | 'saving' | 'failed'
  bytes: number
  total: number
  error?: string
  controller: AbortController
}
let saved: Saved[] = []
let tasks: Task[] = []
let loaded = false
const listeners = new Set<() => void>()
const changes = typeof BroadcastChannel === 'function' ? new BroadcastChannel('kazumi-cache' + owner) : null
changes?.addEventListener('message', () => void scan())
let state = { saved, tasks, loaded }
const emit = () => {
  state = { saved, tasks: [...tasks], loaded }
  listeners.forEach((fn) => fn())
}
const subscribe = (fn: () => void) => {
  listeners.add(fn)
  if (!loaded) void scan()
  return () => {
    listeners.delete(fn)
  }
}
export const useArchive = () => useSyncExternalStore(subscribe, () => state)
export const bytesText = (size: number) =>
  size >= 1024 ** 3
    ? (size / 1024 ** 3).toFixed(2) + ' GB'
    : size >= 1024 ** 2
      ? (size / 1024 ** 2).toFixed(1) + ' MB'
      : Math.ceil(size / 1024) + ' KB'
let scanNumber = 0
async function scan() {
  const current = ++scanNumber
  try {
    if (!available()) return
    const results = await Promise.all(
      (await caches.keys())
        .filter((k) => k.startsWith(prefix + owner))
        .map(async (key) => {
          const res = await caches.match(path(key.slice(prefix.length), 'info.json'), { cacheName: key })
          if (res) return (await res.json()) as Saved
          // A closed tab drops its exclusive lock. A second tab can then recover
          // space from an interrupted transfer without touching a live download.
          if (navigator.locks)
            await navigator.locks.request(key, { ifAvailable: true }, async (lock) => {
              if (!lock) return
              const pending = await caches.match(path(key.slice(prefix.length), 'pending'), {
                cacheName: key,
              })
              if (
                pending &&
                !(await caches.match(path(key.slice(prefix.length), 'info.json'), { cacheName: key }))
              )
                await caches.delete(key)
            })
          return null
        }),
    )
    if (scanNumber === current)
      saved = results.filter((r): r is Saved => !!r).sort((a, b) => b.created - a.created)
  } catch (e) {
    notify('无法读取缓存 · ' + message(e))
  } finally {
    loaded = true
    emit()
  }
}
export async function storedTracks(id: string): Promise<SavedTracks> {
  if (!id.startsWith(owner)) throw Error('无法访问其他账号的缓存')
  const response = await caches.match(path(id, 'tracks.json'), { cacheName: prefix + id })
  if (!response) throw Error('缓存中缺少字幕或弹幕文件')
  return response.json()
}
export async function removeSaved(id: string) {
  if (!id.startsWith(owner)) throw Error('无法访问其他账号的缓存')
  await caches.delete(prefix + id)
  saved = saved.filter((v) => v.id !== id)
  emit()
  changes?.postMessage('update')
}
export function cancel(id: string) {
  const job = tasks.find((t) => t.id === id)
  if (!job) return
  job.controller.abort()
  tasks = tasks.filter((t) => t !== job)
  emit()
  void pump()
}
export function queue(source: Candidate) {
  const key = watchKey(source.show.id, source.entry)
  if (
    saved.some((s) => watchKey(s.show.id, s.entry) === key) ||
    tasks.some((t) => watchKey(t.source.show.id, t.source.entry) === key)
  ) {
    notify('该剧集已缓存或已在队列中')
    return false
  }
  tasks = [
    ...tasks,
    {
      id: owner + crypto.randomUUID(),
      source,
      state: 'queued',
      bytes: 0,
      total: 0,
      controller: new AbortController(),
    },
  ]
  notify('已加入离线队列，请保持网页打开')
  emit()
  void pump()
  return true
}
async function pump() {
  if (tasks.filter((t) => t.state === 'saving').length >= getPrefs().parallel) return
  const job = tasks.find((t) => t.state === 'queued')
  if (!job) return
  job.state = 'saving'
  emit()
  try {
    await ensureOffline()
    job.controller.signal.throwIfAborted()
    const finished = navigator.locks
      ? await navigator.locks.request(prefix + job.id, () => download(job))
      : await download(job)
    job.controller.signal.throwIfAborted()
    saved = [finished, ...saved.filter((r) => r.id !== job.id)]
    tasks = tasks.filter((t) => t !== job)
    changes?.postMessage('update')
    notify('缓存完成 · ' + job.source.show.title)
  } catch (e) {
    if (tasks.includes(job)) {
      job.error = (e as DOMException).name === 'QuotaExceededError' ? '存储空间不足' : message(e)
      job.state = 'failed'
      notify('缓存未完成 · ' + job.error)
    }
    job.controller.abort()
    if (available())
      try {
        await caches.delete(prefix + job.id)
      } catch (e) {
        notify('清理临时缓存失败 · ' + message(e))
      }
  } finally {
    emit()
    void pump()
  }
}
const chunkSize = 4 * 1024 * 1024
async function download(job: Task): Promise<Saved> {
  const { source, id } = job
  const { signal } = job.controller
  const cache = await caches.open(prefix + id)
  await cache.put(path(id, 'pending'), new Response('1'))
  const fetchMedia = async (url: string) => {
    const res =
      source.file && url === source.url
        ? new Response(source.file, {
            headers: {
              'content-length': String(source.file.size),
              'content-type': source.file.type || 'video/mp4',
            },
          })
        : await fetch(url, {
            signal,
            credentials: 'omit',
            cache: 'no-store',
            referrerPolicy: 'no-referrer',
          })
    if (!res.ok || !res.body || res.status === 206) throw Error('未取得完整文件 (' + res.status + ')')
    return res
  }
  const first = await fetchMedia(source.url)
  const hls = source.hls || isPlaylist(source.url, first.headers.get('content-type') || '')
  const main = path(id, hls ? '0.m3u8' : '0.mp4')
  let last = 0
  const track = (bytes: number) => {
    job.bytes += bytes
    if (performance.now() - last > 150) {
      emit()
      last = performance.now()
    }
  }
  // Store one bounded block at a time. Safari requests arbitrary, often tiny, byte ranges.
  async function put(res: Response, local: string, part = false) {
    const type = res.headers.get('content-type') || ''
    let size = 0,
      count = 0
    const mime =
      /^(audio|video)\//i.test(type) || /vtt/i.test(type)
        ? type
        : part
          ? local.endsWith('.vtt')
            ? 'text/vtt'
            : 'video/mp2t'
          : 'video/mp4'
    const reader = res.body!.getReader()
    let block = new Uint8Array(chunkSize),
      offset = 0
    async function flush() {
      await cache.put(local + '?chunk=' + count++, new Response(block.subarray(0, offset)))
      block = new Uint8Array(chunkSize)
      offset = 0
    }
    while (true) {
      signal.throwIfAborted()
      const { done, value } = await reader.read()
      if (done) break
      size += value.byteLength
      track(value.byteLength)
      for (let i = 0; i < value.length;) {
        const n = Math.min(block.length - offset, value.length - i)
        block.set(value.subarray(i, i + n), offset)
        i += n
        offset += n
        if (offset === block.length) await flush()
      }
    }
    if (!size) throw Error('来源返回了空文件')
    if (count && offset) await flush()
    await cache.put(
      local,
      new Response(count ? null : block.subarray(0, offset), {
        headers: {
          'Content-Type': mime,
          'X-Bytes': String(size),
          'X-Block-Size': String(count ? chunkSize : 0),
        },
      }),
    )
  }
  if (!hls) {
    job.total = Number(first.headers.get('content-length') || 0)
    if ((first.headers.get('content-type') || '').startsWith('text/html'))
      throw Error('来源没有返回视频文件')
    await put(first, main)
    if (job.total && job.bytes !== job.total && !first.headers.has('content-encoding'))
      throw Error('下载长度与来源声明不一致')
  } else {
    const children = new Map<string, string>([[source.url, main]])
    const lists = [{ url: source.url, local: main }]
    const files: { url: string; local: string }[] = []
    for (const { url, local } of lists) {
      if (lists.length > 18) throw Error('播放列表嵌套过深')
      const res = local === main ? first : await fetchMedia(url)
      const playlist = offlineList(
        await res.text(),
        res.url || url,
        (link, list) => {
          if (children.has(link)) return children.get(link)!
          if (children.size > 24000) throw Error('分片数量过多')
          const suffix = list
            ? 'm3u8'
            : new URL(link).pathname.match(/\.(m4s|mp4|aac|vtt|webvtt|ts)$/i)?.[1].toLowerCase() || 'ts'
          const child = path(id, children.size + '.' + suffix)
          children.set(link, child)
          const target = list ? lists : files
          target.push({ url: link, local: child })
          return child
        },
        source.height,
      )
      const length = new TextEncoder().encode(playlist).length
      await cache.put(
        local,
        new Response(playlist, {
          headers: { 'Content-Type': 'application/vnd.apple.mpegurl', 'X-Bytes': String(length) },
        }),
      )
      track(length)
    }
    if (!files.length) throw Error('播放列表中没有可下载的片段')
    async function worker() {
      while (files.length && !signal.aborted) {
        const item = files.shift()!
        await put(await fetchMedia(item.url), item.local, true)
      }
    }
    const parts = Array.from({ length: getPrefs().downloadThreads }, worker)
    try {
      await Promise.all(parts)
    } catch (e) {
      job.controller.abort(e)
      await Promise.allSettled(parts)
      throw e
    }
  }
  signal.throwIfAborted()
  if (source.tracks) {
    const bytes = new TextEncoder().encode(JSON.stringify(source.tracks))
    await cache.put(path(id, 'tracks.json'), new Response(bytes))
    track(bytes.byteLength)
  }
  const meta: Saved = {
    id,
    tracks: !!source.tracks,
    show: smallShow(source.show),
    entry: source.entry,
    url: main,
    hls,
    bytes: job.bytes,
    created: Date.now(),
  }
  await cache.put(path(id, 'info.json'), Response.json(meta))
  return meta
}
