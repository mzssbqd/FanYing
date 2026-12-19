import { useEffect, useState } from 'react'
import { firstProfile } from './account.ts'
import { dayMs, dayNumber, eligible, lineup, originals, type Feature, type Rotation } from './daily.ts'
import { logEvent } from './diagnostics.ts'
import { useData, useOnline } from './request.ts'
import { useLibrary, usePrefs } from './store.ts'

function useDay() {
  const [day, set] = useState(() => dayNumber())
  useEffect(() => {
    const update = () => set(dayNumber())
    const timer = window.setTimeout(update, (day + 1) * dayMs - 8 * 3600000 - Date.now() + 100)
    document.addEventListener('visibilitychange', update)
    window.addEventListener('pageshow', update)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', update)
      window.removeEventListener('pageshow', update)
    }
  }, [day])
  return day
}

function recent(key: string, day: number): Rotation[] {
  try {
    const history = JSON.parse(localStorage.getItem(key) || '[]')
    return history.filter((r: Rotation) => r.day >= day - 7 && r.day <= day && Array.isArray(r.ids))
  } catch {
    logEvent('daily', '无法读取近期精选', true)
    return []
  }
}

// Estimate the focal point from edges in a small preview. Avoid placing the crop below faces.
function focus(image: HTMLImageElement) {
  const canvas = document.createElement('canvas')
  canvas.width = 96
  canvas.height = 54
  const ctx = canvas.getContext('2d')
  if (!ctx) return { x: 50, y: 28 }
  ctx.drawImage(image, 0, 0, 96, 54)
  const pixels = ctx.getImageData(0, 0, 96, 54).data
  let total = 0, x = 0, y = 0, black = 0
  for (let j = 1; j < 53; j++) for (let i = 1; i < 95; i++) {
    const k = (j * 96 + i) * 4
    if ((j === 1 || j === 52) && pixels[k] + pixels[k + 1] + pixels[k + 2] < 40) black++
    const green = k + 1
    const edge = Math.abs(pixels[green] - pixels[green - 4]) + Math.abs(pixels[green] - pixels[green - 96 * 4])
    const weight = Math.max(0, edge - 22)
    x += weight * i
    y += weight * j
    total += weight
  }
  if (black > 180 || total < 3000) return
  return { x: Math.max(20, Math.min(80, Math.round(x / total * 2 - 46))),
    y: Math.max(4, Math.min(30, Math.round(y / total * 3 - 62))) }
}

type Slide = Feature & { position?: string }
let prepared: { day: number; key: string; slides: Slide[] } | undefined
function prepare(f: Feature, signal: AbortSignal): Promise<Slide | undefined> {
  if (f.duration) return Promise.resolve(f)
  return new Promise(resolve => {
    const img = new Image()
    const done = (slide?: Slide) => {
      signal.removeEventListener('abort', stop)
      img.onload = img.onerror = null
      resolve(slide)
    }
    const stop = () => { done(); img.removeAttribute('src') }
    signal.addEventListener('abort', stop, { once: true })
    img.referrerPolicy = 'no-referrer'
    img.crossOrigin = 'anonymous'
    img.onerror = () => done()
    img.onload = () => {
      if (img.naturalWidth < 1920 || img.naturalHeight < 1080 ||
          Math.abs(img.naturalWidth / img.naturalHeight - 16 / 9) > 0.03) return done()
      try {
        const point = focus(img)
        done(point ? { ...f, position: point.x + '% ' + point.y + '%' } : undefined)
      } catch {
        logEvent('daily', '浏览器无法读取横图像素', true)
        done()
      }
    }
    img.src = f.image
  })
}

export function useDaily() {
  const day = useDay()
  const online = useOnline()
  const lib = useLibrary()
  const { privateMode } = usePrefs()
  const { data, loading } = useData<Feature[]>('daily', { day }, online, 19000)
  const key = 'kazumi:daily:' + (firstProfile?.scope ?? 'local')
  const [slides, setSlides] = useState<Slide[]>(() =>
    !privateMode && online && prepared?.day === day && prepared.key === key ? prepared.slides : originals)
  useEffect(() => {
    const reserve = originals.filter(f => eligible(lib, f.show.id))
    if (!online) { setSlides(reserve.length ? reserve : originals); return }
    if (loading) return
    const controller = new AbortController()
    const last = privateMode ? [] : recent(key, day)
    const failed = new Set<number>()
    const ready = new Map<number, Slide>()
    if (!privateMode && prepared?.day === day && prepared.key === key) {
      for (const slide of prepared.slides) if (eligible(lib, slide.show.id)) ready.set(slide.show.id, slide)
    }
    const fill = async () => {
      for (let attempt = 0; attempt < 3; attempt++) {
        const picks = lineup(day, data || [], lib, privateMode, last, failed)
        if (!picks.length) break
        const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(4500)])
        await Promise.all(picks.map(async f => {
          if (ready.get(f.show.id)?.image === f.image) return
          const slide = await prepare(f, signal)
          if (slide) ready.set(f.show.id, slide)
          else failed.add(f.show.id)
        }))
        if (controller.signal.aborted) return
        if (picks.every(f => ready.has(f.show.id))) {
          const selection = picks.map(f => ({ ...ready.get(f.show.id)!, section: f.section }))
          setSlides(selection)
          if (!privateMode) {
            prepared = { key, day, slides: selection }
            const entry = { day, ids: selection.map(f => f.show.id) }
            try { localStorage.setItem(key, JSON.stringify([...last.filter(r => r.day !== day), entry])) }
            catch { logEvent('daily', '无法保存近期精选', true) }
          }
          return
        }
      }
      const available = [...ready.values()].filter(f => !failed.has(f.show.id))
      available.push(...reserve.filter(f => !ready.has(f.show.id)))
      setSlides(available.length ? available.slice(0, 5) : originals)
      logEvent('daily', '部分横图不可用', true)
    }
    void fill().catch(() => logEvent('daily', '横图预加载失败', true))
    return () => controller.abort()
  }, [day, data, loading, lib, online, privateMode, key])
  return slides
}
