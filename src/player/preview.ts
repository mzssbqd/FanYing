import { useEffect, useMemo, useRef, useState } from 'react'
import type Hls from 'hls.js'
import type { Playback, VideoRef } from './playback.ts'

type Frame = { time: number; url?: string }

type Cache = Map<number, string>
const maxFrames = 960
const nearbySeconds = 12

function remember(cache: Cache, canvas: HTMLCanvasElement, video: HTMLVideoElement, time: number, limit: number) {
  const scale = Math.min(320 / video.videoWidth, 180 / video.videoHeight)
  canvas.width = Math.max(1, Math.round(video.videoWidth * scale))
  canvas.height = Math.max(1, Math.round(video.videoHeight * scale))
  const context = canvas.getContext('2d')
  if (!context) throw Error('无法读取预览画面')
  context.drawImage(video, 0, 0, canvas.width, canvas.height)
  const image = canvas.toDataURL('image/jpeg', 0.72)
  if (cache.size >= limit && !cache.has(time)) cache.delete(cache.keys().next().value!)
  cache.set(time, image)
}

// Keep frames for this playback even while the controls are unmounted.
// Sample already decoded HLS frames without fetching additional fragments.
export function usePreviewCache(video: VideoRef, media: Playback | undefined, lowMemory: boolean) {
  const cache = useMemo(() => new Map<number, string>(), [media, lowMemory])
  useEffect(() => {
    const main = video.current
    if (!main || !media?.hls || media.signal.aborted || lowMemory) return
    const canvas = document.createElement('canvas')
    let last = -Infinity
    function collect() {
      if (!main || main.seeking || main.readyState < 2 || !main.videoWidth ||
          !main.currentSrc.startsWith('blob:') || document.hidden) return
      const time = Math.floor(main.currentTime)
      if (Math.abs(time - last) < 8) return
      last = time
      if (cache.has(time)) return
      try {
        remember(cache, canvas, main, time, maxFrames)
      } catch {
        // Readback is optional. Leave the independent preview decoder available.
        main.removeEventListener('timeupdate', collect)
      }
    }
    main.addEventListener('timeupdate', collect, { signal: media.signal })
    return () => main.removeEventListener('timeupdate', collect)
  }, [cache, video, media, lowMemory])
  return cache
}

export function nearestFrame(cache: Cache, target: number, radius: number): Frame | undefined {
  for (let distance = 0; distance <= radius; distance++) {
    for (const time of [target - distance, target + distance]) {
      const url = cache.get(time)
      if (url) return { time, url }
    }
  }
}

export function usePreview(video: VideoRef, media: Playback | undefined, target: number | null, native: boolean,
  cache: Cache, lowMemory: boolean) {
  const nativeVideo = useRef<HTMLVideoElement>(null)
  const [failed, setFailed] = useState(false)
  const [frame, setFrame] = useState<Frame>()
  const [warm, setWarm] = useState(false)
  const request = useRef<(time: number | undefined) => void>(undefined)
  const active = target != null
  const bucket = active ? Math.floor(target) : null

  // Reuse the HLS playlist and buffer across short pointer exits.
  const retain = !native && !!media?.hls && !lowMemory
  const enabled = active || (retain && warm)
  useEffect(() => {
    if (active) {
      setWarm(retain && !failed)
      return
    }
    setFrame(undefined)
    if (!warm) return
    const timeout = window.setTimeout(() => setWarm(false), 5000)
    return () => window.clearTimeout(timeout)
  }, [active, retain, warm, failed])

  // Keep one decoder for the gesture. Moving the pointer replaces only the queued target.
  useEffect(() => {
    setFrame(undefined)
    setFailed(false)
    const main = video.current
    if (!enabled || !main || !media || media.signal.aborted) return
    const url = new URL(media.url, window.location.href)
    const remote = url.origin !== window.location.origin && url.protocol !== 'blob:'
    // Native HLS can display a remote frame even when the source disallows canvas readback.
    const v = nativeVideo.current ?? document.createElement('video')
    v.muted = true
    v.playsInline = true
    v.preload = 'metadata'
    const canvas = document.createElement('canvas')
    const ac = new AbortController()
    let client: Hls | undefined
    let started = false
    let latest: number | undefined
    let sampling: number | undefined
    let next = 0
    let timer: number | undefined
    let deadline: number | undefined
    let redirect: number | undefined

    function stop() {
      if (ac.signal.aborted) return
      ac.abort()
      request.current = undefined
      window.clearTimeout(timer)
      window.clearTimeout(deadline)
      window.clearTimeout(redirect)
      client?.destroy()
      v.removeAttribute('src')
      v.load()
    }

    function fail() {
      if (ac.signal.aborted) return
      setFrame(undefined)
      setFailed(true)
      stop()
    }

    // Playlist loading and seeking can each require a separate network round trip.
    function armDeadline() {
      window.clearTimeout(deadline)
      deadline = window.setTimeout(fail, 12000)
    }

    const start = async (initial: number) => {
      const adaptive = media.hls && !native && main.currentSrc.startsWith('blob:')
      if (remote && !adaptive && main.currentSrc !== url.href) return fail()
      if (!adaptive) {
        if (remote && !native) v.crossOrigin = 'anonymous'
        v.src = url.href
        return
      }
      const { default: Adaptive } = await import('hls.js').catch(() => ({ default: undefined }))
      if (ac.signal.aborted) return
      if (!Adaptive?.isSupported()) return fail()
      client = new Adaptive({
        // A seek in the final second can need frames from the next fragment to complete.
        autoStartLoad: false, maxBufferLength: 2, maxMaxBufferLength: 2,
        progressive: true, backBufferLength: 4, startLevel: 0, enableWorker: false,
      })
      client.autoLevelCapping = 0
      client.on(Adaptive.Events.MEDIA_ATTACHED, () => client?.loadSource(url.href))
      client.on(Adaptive.Events.MANIFEST_PARSED, () => {
        armDeadline()
        client?.startLoad(latest ?? initial)
      })
      client.on(Adaptive.Events.ERROR, (_, error) => { if (error.fatal) fail() })
      client.attachMedia(v)
    }

    const sample = () => {
      timer = undefined
      if (latest == null || sampling != null || ac.signal.aborted) return
      const cached = cache.get(latest)
      if (cached) return setFrame({ time: latest, url: cached })
      if (!main.videoWidth || (!main.paused && main.readyState < 3)) return
      if (!started) {
        started = true
        armDeadline()
        void start(latest).catch(fail)
        return
      }
      if (!v.readyState) return
      sampling = latest
      next = performance.now() + 90
      armDeadline()
      const end = Number.isFinite(v.duration) ? Math.max(0, v.duration - 0.05) : latest
      v.currentTime = Math.min(latest, end)
    }

    function schedule() {
      if (timer != null || sampling != null || latest == null || cache.has(latest)) return
      const wait = next - performance.now()
      if (wait > 0) timer = window.setTimeout(sample, wait)
      else sample()
    }

    function capture() {
      if (sampling == null || v.seeking || v.readyState < 2 || !v.videoWidth) return
      const time = sampling
      if (Math.abs(v.currentTime - time) > 0.3) return
      sampling = undefined
      window.clearTimeout(deadline)
      if (native) {
        if (latest === time) setFrame({ time })
        if (latest !== time) schedule()
        return
      }
      try {
        remember(cache, canvas, v, time, retain ? maxFrames : 48)
        if (latest != null) {
          const nearest = nearestFrame(cache, latest, nearbySeconds)
          setFrame(nearest ?? { time, url: cache.get(time) })
        }
      } catch {
        // A playable source may prohibit canvas access. Keep the time label.
        return fail()
      }
      schedule()
    }

    request.current = time => {
      latest = time
      window.clearTimeout(redirect)
      if (time == null) return
      if (native) setFrame(previous => previous?.time === time ? previous : undefined)
      else {
        const nearby = nearestFrame(cache, time, nearbySeconds)
        if (nearby) setFrame(nearby)
        if (nearby?.time === time) return
      }
      // Let a fragment finish during continuous motion. Once the pointer rests,
      // seek directly to its final position instead of waiting behind an obsolete load.
      if (client && sampling != null && sampling !== time) {
        redirect = window.setTimeout(() => {
          if (sampling == null || latest == null || sampling === latest || cache.has(latest)) return
          sampling = undefined
          schedule()
        }, 300)
      }
      schedule()
    }
    main.addEventListener('loadedmetadata', schedule, { signal: ac.signal })
    main.addEventListener('canplay', schedule, { signal: ac.signal })
    v.addEventListener('loadedmetadata', () => {
      window.clearTimeout(deadline)
      sample()
    }, { signal: ac.signal })
    v.addEventListener('loadeddata', capture, { signal: ac.signal })
    v.addEventListener('seeked', capture, { signal: ac.signal })
    v.addEventListener('error', fail, { signal: ac.signal })
    media.signal.addEventListener('abort', stop, { signal: ac.signal })
    return stop
  }, [enabled, cache, media, native, video, retain])

  useEffect(() => {
    request.current?.(bucket ?? undefined)
  }, [bucket, cache, media, native, video])
  // A preview decoder failure must not hide frames already sampled from playback.
  const cached = failed && !native && bucket != null ? nearestFrame(cache, bucket, nearbySeconds) : undefined
  return { frame: cached ?? frame, failed, nativeVideo }
}
