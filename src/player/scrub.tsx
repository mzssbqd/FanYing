import { useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent } from 'react'
import type { Dan } from './text.ts'
import { usePreview } from './preview.ts'
import { prettyTime } from '../data/model.ts'
import { clamp, move, type Playback, type VideoRef } from './playback.ts'

export function Scrubber({ video, media, nativeHls, cache, lowMemory, time, length, buffer, controls, density, preview, offset = 0 }: {
  cache: Map<number, string>; lowMemory: boolean
  nativeHls?: boolean; density?: Dan[]; offset?: number; preview?: (active: boolean) => void
  video: VideoRef; media?: Playback; time: number; length: number; buffer: number; controls: () => void
}) {
  const curve = useMemo(() => {
    if (!density?.length || !length || !Number.isFinite(length)) return
    const bins = Array<number>(100).fill(0)
    for (const dot of density) {
      const index = Math.floor((dot.time + offset) * bins.length / length)
      if (index >= 0 && index < bins.length) bins[index]++
    }
    const peak = Math.max(...bins)
    if (!peak) return
    const heights = bins.map(count => 20 - 20 * Math.sqrt(count / peak))
    const segments = heights.map((y, i) => {
      const middle = (y + (heights[i + 1] ?? 20)) / 2
      return `Q${i + 0.5} ${y} ${i + 1} ${middle}`
    })
    return 'M0 20 ' + segments.join(' ') + ' L100 20'
  }, [density, offset, length])
  const pointer = useRef<number | null>(null)
  const [target, setTarget] = useState<number | null>(null)
  const hovering = target != null
  useEffect(() => preview?.(hovering), [hovering, preview])
  const [drag, setDrag] = useState(false)
  const native = !!(nativeHls && media)
  const { frame, failed, nativeVideo } = usePreview(video, media, target, native, cache, lowMemory)
  const point = (e: PointerEvent<HTMLInputElement>) => {
    const track = e.currentTarget.getBoundingClientRect()
    return clamp((e.clientX - track.left) / track.width, 0, 1) * length
  }
  const commit = (at: number) => {
    if (video.current) move(video.current, at)
    controls()
  }
  useEffect(() => {
    setTarget(null)
    setDrag(false)
    pointer.current = null
  }, [media])
  const ratio = (at: number) => clamp(100 * at / (length || 1), 0, 100)
  const shown = drag && target != null ? target : time
  return <div className="scrubber">
    {curve && <svg aria-hidden="true" className="dan-curve" viewBox="0 0 100 20" preserveAspectRatio="none">
      <path d={curve} />
    </svg>}
    {target != null && length > 0 && <i className="seek-marker" style={{left: ratio(target) + '%'}} />}
    {target != null && length > 0 && <output className="seek-preview"
      aria-hidden="true" style={{'--seek-preview': ratio(target) + '%'} as CSSProperties}>
      {native && <video muted playsInline ref={nativeVideo} hidden={!frame} data-time={frame?.time} />}
      {frame?.url && <img alt="" data-time={frame.time} src={frame.url} />}
      {frame?.url && frame.time !== Math.floor(target) && <small className="preview-at">画面 {prettyTime(frame.time)}</small>}
      {media && !frame && <small>{failed ? '预览不可用' : '加载预览中…'}</small>}
      <span>{prettyTime(target)}</span>
    </output>}
    <input type="range" aria-label="播放进度" aria-valuetext={prettyTime(shown)} disabled={!length}
      min={0} max={length || 1} step={0.01} value={Math.min(shown, length)}
      // Touch fires a late change after pointerup, when the controlled value can still be stale.
      onInput={(e) => { if (pointer.current == null) commit(+e.currentTarget.value) }}
      onPointerDown={(e) => {
        if (!length || !e.isPrimary || e.button !== 0) return
        e.preventDefault()
        e.stopPropagation()
        e.currentTarget.focus({preventScroll: true})
        e.currentTarget.setPointerCapture(e.pointerId)
        pointer.current = e.pointerId
        setDrag(true)
        setTarget(point(e))
        controls()
      }}
      onPointerEnter={e => {
        if (length && e.pointerType === 'mouse') setTarget(point(e))
      }}
      onPointerMove={(e) => {
        if (!length || (pointer.current !== e.pointerId && e.pointerType !== 'mouse')) return
        setTarget(point(e))
        if (pointer.current === e.pointerId) controls()
      }}
      onPointerUp={(e) => {
        if (pointer.current !== e.pointerId) return
        e.stopPropagation()
        const at = point(e)
        pointer.current = null
        setDrag(false)
        setTarget(e.pointerType === 'mouse' ? at : null)
        commit(at)
      }}
      onPointerLeave={() => { if (pointer.current == null) setTarget(null) }}
      onLostPointerCapture={() => {
        if (pointer.current == null) return
        pointer.current = null
        setDrag(false)
        setTarget(null)
      }}
      style={{'--pos': ratio(shown) + '%', '--buffer': ratio(buffer) + '%'} as CSSProperties}
    />
  </div>
}
