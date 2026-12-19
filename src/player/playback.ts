import { siteName } from '../data/brand.ts'
import { cloud, hosted } from '../data/prefs.ts'
import { useState, useRef, useEffect, type RefObject } from 'react'
import type Hls from 'hls.js'
import { getPrefs, notify, progress, usePrefs } from '../data/store.ts'
import { prettyTime } from '../data/model.ts'
import { message, saveFile } from '../data/request.ts'
import { logEvent } from '../data/diagnostics.ts'
import type { Media, Pick } from './source.ts'
import type { playbackBudget } from './failover.ts'

export type Playback = Media & {
  attempt: number
  signal: AbortSignal
  autoplay?: boolean
  order?: Pick
  budget?: ReturnType<typeof playbackBudget>
  failed: (reason: string, at: number, play?: boolean) => void
}

export type ScreenVideo = HTMLVideoElement & {
  webkitSupportsPresentationMode?: (mode: string) => boolean
  webkitPresentationMode?: string
  webkitSetPresentationMode?: (mode: string) => void
  webkitEnterFullscreen?: () => void
  webkitShowPlaybackTargetPicker?: () => void
}
export type VideoRef = RefObject<ScreenVideo | null>
export const clamp = (n: number, a: number, b: number) => Math.max(a, Math.min(n, b))
export const speedRange = { min: 0.25, max: 4, step: 0.25 }
export function play(video: HTMLVideoElement) {
  video.play()?.catch((e) => {
    if (e.name === 'AbortError' || e.name === 'NotAllowedError') return
    notify('播放失败 · ' + message(e))
  })
}
export const move = (v: HTMLVideoElement, time: number) => {
  if (v.readyState && Number.isFinite(time)) v.currentTime = clamp(time, 0, v.duration || Infinity)
}
export async function pip(v: ScreenVideo) {
  try {
    if (document.pictureInPictureElement) await document.exitPictureInPicture()
    else if (document.pictureInPictureEnabled) await v.requestPictureInPicture()
    else if (v.webkitSupportsPresentationMode?.('picture-in-picture'))
      v.webkitSetPresentationMode!(
        v.webkitPresentationMode === 'picture-in-picture' ? 'inline' : 'picture-in-picture',
      )
    else throw Error('当前设备或视频不支持画中画')
  } catch (e) {
    notify(message(e))
  }
}
export function screenShot(v: HTMLVideoElement, label: string) {
  try {
    if (!v.videoWidth) throw Error('视频尚未就绪')
    const canvas = document.createElement('canvas')
    canvas.width = v.videoWidth
    canvas.height = v.videoHeight
    canvas.getContext('2d')!.drawImage(v, 0, 0)
    canvas.toBlob((blob) =>
      blob
        ? saveFile(blob, label + ' ' + prettyTime(v.currentTime).replaceAll(':', '-') + '.png')
        : notify('无法截取画面'),
    )
  } catch (e) {
    notify(
      (e as Error).name === 'SecurityError'
        ? hosted
          ? '来源未授权跨域截图，请更换视频源'
          : '来源不允许跨域截图，可切换中转后再试'
        : message(e),
    )
  }
}
export function usePlayback(video: VideoRef, media: Playback | undefined, next: (() => void) | undefined) {
  const prefs = usePrefs()
  const [paused, pause] = useState(true),
    [busy, wait] = useState(false)
  const [rate, setRate] = useState(prefs.speed)
  const [time, tick] = useState(0),
    [length, duration] = useState(0),
    [buffer, setBuffer] = useState(0)
  const [dimensions, size] = useState(''),
    [qualities, levels] = useState<number[]>([]),
    [quality, level] = useState(-1)
  const [tracks, audio] = useState<string[]>([]),
    [track, trackIndex] = useState(-1)
  const [subtitles, textTracks] = useState<string[]>([]),
    [subtitle, subtitleIndex] = useState(-1)
  const [nativeHls, native] = useState(false)
  const client = useRef<Hls | null>(null)
  const advance = useRef(next)
  advance.current = next
  useEffect(() => {
    const v = video.current
    if (!v) return
    v.muted = prefs.muted
    v.volume = prefs.volume
  }, [prefs.volume, prefs.muted, video, media])
  useEffect(() => {
    const v = video.current
    if (!v) return
    v.defaultPlaybackRate = prefs.speed
    if (v.playbackRate !== prefs.speed) v.playbackRate = prefs.speed
  }, [prefs.speed, video, media])
  useEffect(() => {
    const v = video.current
    tick(0)
    duration(0)
    setBuffer(0)
    pause(true)
    wait(!!media)
    size('')
    levels([])
    level(-1)
    audio([])
    trackIndex(-1)
    textTracks([])
    subtitleIndex(-1)
    native(false)
    if (!v || !media || media.signal.aborted) return
    let disposed = false,
      completed = false,
      started = false,
      last = 0,
      ready = false,
      intent = media.autoplay,
      position = media.start
    let watchdog: number | undefined
    const disarm = () => {
      window.clearTimeout(watchdog)
      watchdog = undefined
    }
    // Metadata-only preload may stop at readyState 1 until the user presses play.
    const arm = () => {
      if (disposed || completed || watchdog !== undefined) return
      const at = v.currentTime
      watchdog = window.setTimeout(() => {
        watchdog = undefined
        if (disposed || completed || v.ended) return
        if (ready && v.paused) return wait(false)
        if (started && Math.abs(v.currentTime - at) >= 0.5 && !v.seeking) arm()
        else broken(started ? '播放持续卡顿' : '加载视频超时')
      }, media.budget?.remaining(started ? 8000 : 9000) ?? 15_000)
    }
    const hlsNative = !!(
      media.hls &&
      v.canPlayType('application/vnd.apple.mpegurl') &&
      /Apple/.test(navigator.vendor)
    )
    native(hlsNative)
    const ac = new AbortController()
    function remember(force = false) {
      if (!v || !media || !ready || !started || getPrefs().privateMode || !Number.isFinite(v.currentTime))
        return
      const at = Date.now()
      if (!force && at - last < (cloud ? 1200 : 4500)) return
      last = at
      progress({
        show: media.show,
        entry: media.entry,
        seconds: v.currentTime,
        duration: Number.isFinite(v.duration) ? v.duration : 0,
        complete: completed,
        at,
      })
    }
    const finish = () => {
      if (completed) return
      completed = true
      disarm()
      wait(false)
      remember(true)
      if (getPrefs().autoNext && advance.current) advance.current()
      else if (!v.ended) v.pause()
    }
    const on = <K extends keyof HTMLMediaElementEventMap>(name: K, fn: () => void) =>
      v.addEventListener(name, fn, { signal: ac.signal })
    const broken = (reason: string) => {
      if (disposed || completed || v.ended) return
      logEvent('播放 · ' + media.via, v.error ? '媒体错误 ' + v.error.code : '加载失败', true)
      wait(false)
      const at = ready && Number.isFinite(v.currentTime) && v.currentTime > 0 ? v.currentTime : position
      media.failed(reason, at, intent)
    }
    function setSize() {
      if (v && v.videoWidth) size(v.videoWidth + ' × ' + v.videoHeight)
    }
    function listText() {
      if (!v || client.current) return
      const tracks = Array.from(v.textTracks)
      textTracks(tracks.map((t, i) => t.label || t.language || '字幕 ' + (i + 1)))
      subtitleIndex(tracks.findIndex((t) => t.mode === 'showing'))
    }
    on('loadedmetadata', () => {
      setSize()
      listText()
      ready = true
      logEvent('播放 · ' + media.via, media.hls ? 'HLS 就绪' : '媒体就绪')
      const t = media.start
      if (t > 0 && t < v.duration - 1) move(v, t)
      v.playbackRate = getPrefs().speed
      disarm()
      if (!(intent ?? getPrefs().autoplay)) {
        media.budget?.settled()
        wait(false)
        return
      }
      arm()
      v.play()?.catch((e) => {
        if (disposed) return
        if (e.name === 'NotAllowedError' || e.name === 'AbortError') {
          if (v.paused) {
            media.budget?.settled()
            disarm()
            wait(false)
          }
          return
        }
        broken(message(e))
      })
    })
    v.addEventListener('resize', setSize, { signal: ac.signal })
    v.textTracks.addEventListener('addtrack', listText, { signal: ac.signal })
    setRate(v.playbackRate)
    on('ratechange', () => setRate(v.playbackRate))
    on('durationchange', () => duration(Number.isFinite(v.duration) ? v.duration : 0))
    on('canplay', () => wait(false))
    on('loadeddata', () => wait(false))
    on('waiting', () => {
      if (v.paused && ready) return
      wait(true)
      arm()
    })
    on('play', () => {
      intent = true
      arm()
      pause(false)
    })
    on('playing', () => {
      if (!started) {
        started = true
        disarm()
      }
      intent = true
      arm()
      pause(false)
      wait(false)
    })
    on('pause', () => {
      if (v.error || !ready) return
      intent = false
      media.budget?.settled()
      disarm()
      wait(false)
      pause(true)
      remember(true)
    })
    on('error', () => {
      const code = v.error?.code
      if (code === 1) return
      broken(
        code === 3
          ? '浏览器无法解码这段视频'
          : code === 2
            ? '媒体下载中断'
            : '此地址不可用，或浏览器不支持视频格式',
      )
    })
    on('ended', finish)
    on('seeking', () => {
      // A paused seek (including Home before the first play) can precede a line failure.
      if (ready && Number.isFinite(v.currentTime)) position = v.currentTime
      tick(v.currentTime)
      if (v.paused) return
      disarm()
      arm()
      if (v.readyState < HTMLMediaElement.HAVE_FUTURE_DATA) wait(true)
    })

    on('seeked', () => {
      if (v.currentTime < v.duration - getPrefs().outro - 0.5) completed = false
      tick(v.currentTime)
      wait(false)
      remember(true)
    })
    on('timeupdate', () => {
      tick(v.currentTime)
      if (v.buffered.length) setBuffer(v.buffered.end(v.buffered.length - 1))
      if (!ready || !started || v.paused || v.seeking) return
      if (Math.abs(v.currentTime - position) >= 0.5) {
        position = v.currentTime
        media.budget?.settled()
        if (v.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA) wait(false)
        disarm()
        arm()
      }
      const skip = getPrefs().outro
      if (completed && v.currentTime < v.duration - skip - 0.5) completed = false
      if (skip > 0 && v.duration > skip + 1 && v.currentTime >= v.duration - skip) finish()
      else remember()
    })
    document.addEventListener(
      'visibilitychange',
      () => {
        if (!document.hidden) return
        remember(true)
        if (document.pictureInPictureElement === v || v.webkitPresentationMode === 'picture-in-picture')
          return
        if (!v.paused && getPrefs().pip) void pip(v)
        else if (!getPrefs().background) v.pause()
      },
      { signal: ac.signal },
    )
    window.addEventListener('pagehide', () => remember(true), { signal: ac.signal })
    const session = navigator.mediaSession
    const commands: Partial<Record<MediaSessionAction, MediaSessionActionHandler>> = {
      play: () => play(v),
      pause: () => v.pause(),
      seekto: (d) => move(v, d.seekTime ?? v.currentTime),
      seekforward: (d) => move(v, v.currentTime + (d.seekOffset ?? getPrefs().seek)),
      seekbackward: (d) => move(v, v.currentTime - (d.seekOffset ?? getPrefs().seek)),
      nexttrack: () => advance.current?.(),
    }
    if (session) {
      session.metadata = new MediaMetadata({
        title: media.show.title,
        artist: media.entry.label,
        album: siteName,
        artwork: media.show.cover ? [{ src: media.show.cover }] : [],
      })
      for (const [k, fn] of Object.entries(commands)) {
        try {
          session.setActionHandler(k as MediaSessionAction, fn)
        } catch {
          delete commands[k as MediaSessionAction]
        }
      }
    }
    async function load() {
      if (!media || !v) return
      if (media.hls && !hlsNative) {
        const { default: Hls } = await import('hls.js')
        if (disposed) return
        if (Hls.isSupported()) {
          const low = getPrefs().lowMemory
          const hls = new Hls({
            startPosition: media.start > 0 ? media.start : -1,
            startFragPrefetch: true,
            maxBufferLength: low ? 12 : 35,
            backBufferLength: low ? 5 : 32,
            capLevelToPlayerSize: low,
            enableWorker: true,
          })
          const retry = hls.config.manifestLoadPolicy.default.errorRetry
          if (media.order) {
            // A failed manifest already rules out this line. Do not retry it in hls.js.
            hls.config.manifestLoadPolicy.default.errorRetry = null
            hls.config.manifestLoadPolicy.default.timeoutRetry = null
            // A few bad segments must not consume the whole startup window.
            for (const policy of [hls.config.playlistLoadPolicy, hls.config.fragLoadPolicy]) {
              const defaults = policy.default
              defaults.maxTimeToFirstByteMs = 6000
              defaults.timeoutRetry = null
              if (defaults.errorRetry) {
                defaults.errorRetry.maxNumRetry = 1
                defaults.errorRetry.retryDelayMs = 300
              }
            }
          } else if (cloud && media.via === '直连' && retry) {
            // A closed connection can appear as status 0. Allow one retry before offering relay.
            retry.shouldRetry = (_, count, _timeout, response, normal) =>
              normal || (count === 0 && response?.code === 0)
          }
          client.current = hls
          hls.on(Hls.Events.ERROR, (_, e) => {
            if (disposed || !e.fatal) return
            if (media.via === '中转' && e.details === Hls.ErrorDetails.MANIFEST_LOAD_ERROR) {
              const status = e.response?.code
              broken(
                status === 400
                  ? '中转收到的内容不是有效播放列表，请换线路或换源。'
                  : status === 410
                    ? '中转链接已过期，请重试。'
                    : '中转服务没能读取播放列表，请改用直连或换源。',
              )
            } else if (media.via === '直连' && e.details === Hls.ErrorDetails.MANIFEST_LOAD_ERROR) {
              const status = e.response?.code
              broken(
                status && status >= 400
                  ? '无法读取播放列表，来源返回 HTTP ' + status + '。请换线路或换源。'
                  : '无法读取播放列表，可能是来源限制了跨域访问，或网络连接失败。',
              )
            } else if (e.details === Hls.ErrorDetails.MANIFEST_LOAD_TIMEOUT) {
              broken('读取播放列表超时，请重试或换源。')
            } else if (
              e.details === Hls.ErrorDetails.FRAG_LOAD_ERROR ||
              e.details === Hls.ErrorDetails.FRAG_LOAD_TIMEOUT
            ) {
              broken(
                media.via === '中转'
                  ? '服务器未能读取视频分片，请重试或换源。'
                  : '播放列表已加载，但视频分片下载失败。请尝试切换连接或换源。',
              )
            } else if (e.details === Hls.ErrorDetails.MEDIA_SOURCE_REQUIRES_RESET) {
              broken('浏览器无法继续解码这条线路，请重试或换线路。')
            } else broken('HLS 播放失败 · ' + e.details)
          })
          hls.on(Hls.Events.MANIFEST_PARSED, () => {
            if (disposed) return
            levels(hls.levels.map((l) => l.height))
            audio(hls.audioTracks.map((t) => t.name))
            textTracks(hls.subtitleTracks.map((t) => t.name))
          })
          hls.on(Hls.Events.AUDIO_TRACK_SWITCHED, (_, d) => trackIndex(d.id))
          hls.on(Hls.Events.SUBTITLE_TRACK_SWITCH, (_, d) => subtitleIndex(d.id))
          hls.loadSource(media.url)
          hls.attachMedia(v)
          return
        }
      }
      v.src = media.url
      v.load()
    }
    const stop = () => {
      if (disposed) return
      disposed = true
      disarm()
      remember(true)
      ac.abort()
      client.current?.destroy()
      client.current = null
      v.pause()
      v.removeAttribute('src')
      v.load()
      if (session) {
        session.metadata = null
        for (const k of Object.keys(commands)) session.setActionHandler(k as MediaSessionAction, null)
      }
    }
    media.signal.addEventListener('abort', stop, { once: true, signal: ac.signal })
    arm()
    void load().catch((e) => broken(message(e)))
    return stop
  }, [video, media])
  const changeLevel = (i: number) => {
    if (client.current) {
      client.current.currentLevel = i
      level(i)
    }
  }
  const changeTrack = (i: number) => {
    if (client.current) {
      client.current.audioTrack = i
      trackIndex(i)
    }
  }
  const changeSub = (i: number) => {
    if (client.current) client.current.subtitleTrack = i
    else if (video.current)
      Array.from(video.current.textTracks).forEach((t, j) => (t.mode = i === j ? 'showing' : 'disabled'))
    subtitleIndex(i)
  }
  return {
    paused,
    rate,
    busy,
    time,
    length,
    buffer,
    dimensions,
    qualities,
    quality,
    changeLevel,
    tracks,
    track,
    changeTrack,
    subtitles,
    subtitle,
    changeSub,
    nativeHls,
  }
}
