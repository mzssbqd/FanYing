import { useRef, useState, useEffect, useEffectEvent, type PointerEvent as Pointer } from 'react'
import { prettyTime } from '../data/model.ts'
import { usePrefs, updatePrefs, getPrefs, notify } from '../data/store.ts'
import type { Shortcut } from '../data/prefs.ts'
import { clamp, move, play, pip, screenShot, speedRange, type VideoRef } from './playback.ts'

const holdDelay = 470

type Feedback = string | { rate: number } | { seek: number }

type Touch = {
  x: number
  y: number
  right: boolean
  at: number
  volume: number
  brightness: number
  action?: 'scrub' | 'light' | 'volume' | 'hold'
  target?: number
}
export function useInteraction(
  video: VideoRef,
  title: string,
  enabled: boolean,
  paused: boolean,
  next?: () => void,
  prev?: () => void,
) {
  const stage = useRef<HTMLDivElement>(null)
  const prefs = usePrefs()
  const [full, expand] = useState(false),
    [shown, show] = useState(true),
    [info, hud] = useState<Feedback>(''),
    [brightness, brighten] = useState(1)
  const hintTimer = useRef(0),
    hideTimer = useRef(0),
    hold = useRef(0),
    single = useRef(0),
    lastTap = useRef(0)
  const touch = useRef<Touch | null>(null)
  const flash = (feedback: Feedback) => {
    hud(feedback)
    clearTimeout(hintTimer.current)
    hintTimer.current = window.setTimeout(() => hud(''), 1050)
  }
  const controls = (visible = true) => {
    show(visible)
    clearTimeout(hideTimer.current)
    if (visible && !video.current?.paused)
      hideTimer.current = window.setTimeout(() => show(false), getPrefs().controls * 1000)
  }
  const toggle = () => {
    const v = video.current
    if (!v || !enabled) return
    if (v.paused) play(v)
    else v.pause()
  }
  async function fullscreen() {
    const s = stage.current
    if (!s) return
    if (document.fullscreenElement) {
      await document.exitFullscreen()
      return
    }
    if (full) {
      expand(false)
      return
    }
    if (document.fullscreenEnabled && s.requestFullscreen) {
      try {
        await s.requestFullscreen()
        return
      } catch {
        expand(true)
        return
      }
    }
    expand(true)
  }
  useEffect(() => {
    const update = () => expand(document.fullscreenElement === stage.current)
    document.addEventListener('fullscreenchange', update)
    return () => document.removeEventListener('fullscreenchange', update)
  }, [])
  useEffect(() => {
    controls()
    return () => clearTimeout(hideTimer.current)
  }, [paused, prefs.controls])
  useEffect(
    () => () => {
      ;[hintTimer, hold, single].forEach((timer) => clearTimeout(timer.current))
    },
    [],
  )
  const seek = (d: number) => {
    if (!video.current) return
    move(video.current, video.current.currentTime + d)
    flash({ seek: d })
    controls()
  }
  function volume(value: number) {
    const vol = Math.round(clamp(value, 0, 1) * 100) / 100
    updatePrefs({ volume: vol, muted: !vol })
    flash('音量 ' + Math.round(vol * 100) + '%')
  }
  function speed(delta: number) {
    const speed = clamp(getPrefs().speed + delta, speedRange.min, speedRange.max)
    updatePrefs({ speed })
    flash('速度 ' + speed + '×')
  }
  function action(key: Shortcut) {
    const p = getPrefs()
    if (!video.current) return
    switch (key) {
      case 'toggle':
        toggle()
        break
      case 'forward':
        seek(p.seek)
        break
      case 'rewind':
        seek(-p.seek)
        break
      case 'quieter':
        volume(p.volume - 0.05)
        break
      case 'louder':
        volume(p.volume + 0.05)
        break
      case 'mute':
        updatePrefs({ muted: !p.muted })
        break
      case 'full':
        void fullscreen()
        break
      case 'danmaku':
        updatePrefs({ danmaku: !p.danmaku })
        flash(!p.danmaku ? '弹幕开启' : '弹幕关闭')
        break
      case 'pip':
        void pip(video.current)
        break
      case 'screenshot':
        screenShot(video.current, title)
        break
      case 'next':
        if (next) next()
        else notify('已经是最后一集')
        break
      case 'previous':
        if (prev) prev()
        else notify('已经是第一集')
        break
      case 'speedUp':
        speed(speedRange.step)
        break
      case 'speedDown':
        speed(-speedRange.step)
        break
    }
    controls()
  }
  function startHold(v: HTMLVideoElement) {
    clearTimeout(hintTimer.current)
    v.playbackRate = getPrefs().holdSpeed
    hud({ rate: v.playbackRate })
  }
  const runShortcut = useEffectEvent(action)
  useEffect(() => {
    if (!enabled) return
    let pending: { code: string; key: Shortcut; timer: number; rate?: number } | undefined
    function release(e?: KeyboardEvent) {
      if (!pending || (e && e.code !== pending.code)) return
      const { timer, rate, key } = pending
      pending = undefined
      clearTimeout(timer)
      if (rate !== undefined) {
        if (video.current) video.current.playbackRate = rate
        hud('')
      } else if (e) runShortcut(key)
    }
    const cancel = () => release()
    function keys(e: KeyboardEvent) {
      if (
        document.querySelector('dialog[open]') ||
        e.altKey ||
        e.ctrlKey ||
        e.metaKey ||
        e.defaultPrevented
      )
        return
      if (e.key === 'Escape' && full) {
        expand(false)
        return
      }
      if (
        e.target instanceof HTMLElement &&
        e.target.closest('select,input,textarea,[contenteditable],button:focus-visible,a:focus-visible')
      )
        return
      const { shortcuts } = getPrefs()
      const key = (Object.keys(shortcuts) as Shortcut[]).find((k) => shortcuts[k] === e.code)
      if (!key) return
      e.preventDefault()
      if (key === 'rewind' || key === 'forward') {
        if (e.repeat || pending) return
        // Defer the seek until keyup so holding never skips the first step.
        const timer = window.setTimeout(() => {
          if (!pending || !video.current) return
          pending.rate = video.current.playbackRate
          startHold(video.current)
        }, holdDelay)
        pending = { code: e.code, key, timer }
      } else if (!e.repeat || key === 'quieter' || key === 'louder') runShortcut(key)
    }
    window.addEventListener('keydown', keys)
    window.addEventListener('keyup', release)
    window.addEventListener('blur', cancel)
    document.addEventListener('visibilitychange', cancel)
    return () => {
      cancel()
      window.removeEventListener('keydown', keys)
      window.removeEventListener('keyup', release)
      window.removeEventListener('blur', cancel)
      document.removeEventListener('visibilitychange', cancel)
    }
  }, [enabled, full, video])
  function down(e: Pointer) {
    if (!enabled || !e.isPrimary || e.button !== 0 || !video.current) return
    const r = e.currentTarget.getBoundingClientRect()
    e.currentTarget.setPointerCapture(e.pointerId)
    const cur: Touch = {
      x: e.clientX,
      y: e.clientY,
      at: video.current.currentTime,
      brightness,
      volume: prefs.volume,
      right: e.clientX > r.left + r.width / 2,
    }
    touch.current = cur
    if (!prefs.gestures || paused) return
    hold.current = window.setTimeout(() => {
      if (!cur.action && video.current) {
        cur.action = 'hold'
        startHold(video.current)
      }
    }, holdDelay)
  }
  function drag(e: Pointer) {
    const cur = touch.current,
      v = video.current
    if (!v || !cur || !prefs.gestures || cur.action === 'hold') return
    const dx = e.clientX - cur.x,
      dy = cur.y - e.clientY
    if (!cur.action && Math.max(Math.abs(dx), Math.abs(dy)) < 12) return
    clearTimeout(hold.current)
    const { width, height } = e.currentTarget.getBoundingClientRect()
    cur.action ??= Math.abs(dx) > Math.abs(dy) ? 'scrub' : cur.right ? 'volume' : 'light'
    if (cur.action === 'scrub' && Number.isFinite(v.duration)) {
      const n = clamp(cur.at + (dx / width) * Math.min(180, v.duration), 0, v.duration)
      cur.target = n
      flash(prettyTime(n) + ' / ' + prettyTime(v.duration))
    } else if (cur.action === 'light') {
      const light = clamp(cur.brightness + dy / height, 0.1, 1)
      brighten(light)
      flash('画面亮度 ' + Math.round(light * 100) + '%')
    } else if (cur.action === 'volume') volume(cur.volume + dy / height)
  }
  function up(e: Pointer) {
    clearTimeout(hold.current)
    const cur = touch.current,
      v = video.current
    if (!cur || !v) return
    touch.current = null
    if (cur.action === 'hold') {
      v.playbackRate = prefs.speed
      hud('')
      return
    }
    if (e.type === 'pointercancel') return
    if (cur.target !== undefined) {
      move(v, cur.target)
      return
    }
    if (cur.action) return
    if (e.pointerType === 'mouse') {
      if (performance.now() - lastTap.current < 260 && lastTap.current) {
        clearTimeout(single.current)
        void fullscreen()
        lastTap.current = 0
      } else {
        lastTap.current = performance.now()
        single.current = window.setTimeout(toggle, 265)
      }
    } else if (prefs.gestures && performance.now() - lastTap.current < 300 && lastTap.current) {
      lastTap.current = 0
      clearTimeout(single.current)
      const { left, width } = e.currentTarget.getBoundingClientRect()
      const pos = (e.clientX - left) / width
      if (pos > 0.33 && pos < 0.67) toggle()
      else seek(pos < 0.5 ? -prefs.seek : prefs.seek)
    } else {
      lastTap.current = performance.now()
      controls(!shown)
    }
  }
  return {
    stage,
    full,
    show: shown || paused,
    controls,
    info,
    brightness,
    toggle,
    action,
    fullscreen,
    gestures: {
      onPointerDown: down,
      onPointerMove: drag,
      onPointerCancel: up,
      onPointerUp: up,
      onContextMenu: (e: { preventDefault: () => void }) => e.preventDefault(),
    },
  }
}
