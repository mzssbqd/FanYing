import { cloud, hosted } from '../data/prefs.ts'
import { useEffect, useMemo, useRef, useState } from 'react'
import { FileUp, Search, Trash2, Download } from 'lucide-react'
import { usePrefs, updatePrefs, notify } from '../data/store.ts'
import { message, request, saveFile, useData } from '../data/request.ts'
import { prettyTime, watchKey } from '../data/model.ts'
import { CaptionOptions, DanmakuOptions } from '../ui/options.tsx'
import { Modal, Load, Tabs } from '../ui/shared.tsx'
import { storedTracks } from './archive.ts'
import type { LiveNote, RoomSession } from './together.tsx'
import { move, type Playback, type VideoRef } from './playback.ts'
import { cues, comments, readDan, filterDan, readText, type Cue, type Dan } from './text.ts'
import { alignDanmaku, episodeTarget, needsReference, pairedSeries, resolveDanmaku, type DanEpisode, type DanSeries } from './episode.ts'

function upperBound<T>(items: T[], time: number, at: (v: T) => number) {
  let a = 0,
    b = items.length
  while (a < b) {
    const i = (a + b) >> 1
    if (at(items[i]) <= time) a = i + 1
    else b = i
  }
  return a
}
export function Overlays({ video, captions, dots }: { video: VideoRef; captions: Cue[]; dots: Dan[] }) {
  const canvas = useRef<HTMLCanvasElement>(null),
    caption = useRef<HTMLDivElement>(null)
  const prefs = usePrefs()
  useEffect(() => {
    const v = video.current,
      el = caption.current
    if (!v || !el || !captions.length) return
    let current = '',
      frame = 0
    const longest = captions.reduce((n, c) => Math.max(n, c.end - c.start), 0)
    function render() {
      if (!v || !el) return
      const now = v.currentTime - prefs.captionOffset
      const from = upperBound(captions, now - longest, (c) => c.start)
      const lines = []
      for (let i = from; i < captions.length && captions[i].start <= now; i++)
        if (captions[i].end > now) lines.push(captions[i].text)
      const next = lines.join('\n')
      if (next !== current) el.textContent = current = next
      if (!v.paused) frame = requestAnimationFrame(render)
    }
    const reset = () => {
      cancelAnimationFrame(frame)
      render()
    }
    const events = ['playing', 'pause', 'seeked', 'loadeddata', 'timeupdate']
    events.forEach((e) => v.addEventListener(e, reset))
    reset()
    return () => {
      events.forEach((e) => v.removeEventListener(e, reset))
      cancelAnimationFrame(frame)
      el.textContent = ''
    }
  }, [captions, prefs.captionOffset, video])
  useEffect(() => {
    const v = video.current,
      el = canvas.current,
      ctx = el?.getContext('2d')
    if (!el || !ctx || !v || !prefs.danmaku || !dots.length) return
    type Sprite = { d: Dan; y: number; width: number; end: number; duration: number }
    let sprites: Sprite[] = [],
      lanes: (Sprite | undefined)[] = []
    let frame = 0,
      last = -Infinity,
      start = 0,
      w = 0,
      h = 0,
      line = 0
    function draw() {
      if (!ctx || !v || !line || !w || !h || v.seeking) return
      const now = v.currentTime - prefs.danmakuOffset
      const duration = prefs.danmakuDuration * (prefs.danmakuFollow ? 1 : v.playbackRate)
      const count = Math.max(1, Math.floor((h * prefs.danmakuArea) / 100 / line))
      if (now < last || now - last > 1) {
        sprites = []
        lanes = []
        start = upperBound(dots, now - duration, (d) => d.time)
      }
      last = now
      ctx.clearRect(0, 0, w, h)
      sprites = sprites.filter((s) => s.end > now)
      while (start < dots.length && dots[start].time <= now) {
        const d = dots[start++]
        const len = ctx.measureText(d.text).width
        const life = d.type === 1 ? duration : duration * 0.6
        if (d.time + life <= now) continue
        for (let i = 0; i < count; i++) {
          const j = d.type === 4 ? count - 1 - i : i
          const prev = lanes[j]
          // Both the entry and exit of a scrolling line must be clear to avoid overtaking.
          if (prev && prev.end > d.time && !(prefs.danmakuDense && i === count - 1)) {
            if (prev.d.type !== 1 || d.type !== 1) continue
            if (
              ((d.time - prev.d.time) * (w + prev.width)) / prev.duration < prev.width + 16 ||
              d.time + (life * (w - 16)) / (w + len) < prev.end
            )
              continue
          }
          const s = { d, width: len, y: d.type === 4 ? h - (i + 0.5) * line - 3 : (j + 0.5) * line + 3, end: d.time + life, duration: life }
          sprites.push(s)
          lanes[j] = s
          break
        }
      }
      for (const { d, y, end, duration: life, width } of sprites) {
        const x = d.type === 1 ? ((w + width) * (end - now)) / life - width : (w - width) / 2
        ctx.fillStyle = prefs.danmakuColor ? d.color : '#fff'
        if (prefs.danmakuOutline) ctx.strokeText(d.text, x, y)
        ctx.fillText(d.text, x, y)
      }
      if (!v.paused) frame = requestAnimationFrame(draw)
    }
    const reset = () => {
      last = -Infinity
      cancelAnimationFrame(frame)
      draw()
    }
    const resize = () => {
      const ratio = Math.min(2, devicePixelRatio)
      w = el.clientWidth
      h = el.clientHeight
      el.width = Math.round(w * ratio)
      el.height = Math.round(h * ratio)
      ctx.scale(ratio, ratio)
      const font = Math.max(10, prefs.danmakuSize * Math.min(1.3, Math.max(0.62, w / 850)))
      ctx.font = prefs.danmakuWeight + ' ' + font + 'px -apple-system, "PingFang SC",sans-serif'
      ctx.textBaseline = 'middle'
      ctx.lineJoin = 'round'
      ctx.lineWidth = prefs.danmakuOutline
      ctx.strokeStyle = 'rgba(0,0,0,.9)'
      line = font * 1.15 + prefs.danmakuGap
      reset()
    }
    const observer = new ResizeObserver(resize)
    observer.observe(el)
    const seeking = () => {
      cancelAnimationFrame(frame)
      last = -Infinity
      ctx.clearRect(0, 0, w, h)
    }
    v.addEventListener('seeking', seeking)
    const events = ['playing', 'pause', 'seeked', 'ratechange', 'loadeddata']
    events.forEach((e) => v.addEventListener(e, reset))
    resize()
    return () => {
      observer.disconnect()
      v.removeEventListener('seeking', seeking)
      events.forEach((e) => v.removeEventListener(e, reset))
      cancelAnimationFrame(frame)
      ctx.clearRect(0, 0, w, h)
    }
  }, [dots, prefs, video])
  return (
    <>
      <canvas
        className="barrage"
        ref={canvas}
        aria-hidden
        style={{ opacity: prefs.danmakuOpacity / 100 }}
      />
      <div
        ref={caption}
        className="caption"
        style={{
          color: prefs.captionColor,
          fontSize: 'clamp(12px,' + prefs.captionSize * 0.12 + 'cqw,' + prefs.captionSize * 1.5 + 'px)',
          bottom: prefs.captionPosition + '%',
        }}
      />
    </>
  )
}
type Series = { animeId: number | string; animeTitle: string; source?: string }
type SeriesInfo = { bangumi?: DanSeries; errorMessage?: string }
type Capabilities = { danmaku: boolean; danmakuSource?: string; danmakuProviders?: string[] }
const online = async (episode: number, convert: number, signal: AbortSignal, source?: string) => {
  const res = await request<{ comments?: unknown[]; xml?: string; errorMessage?: string; warning?: string }>(
    'danmaku',
    { episode, convert, source },
    signal,
  )
  if (res.xml) return { items: readDan(res.xml) }
  if (!res.comments) throw Error(res.errorMessage || '未能获取弹幕')
  return { items: comments(res), warning: res.warning }
}

// The episode catalog can arrive before the player knows if it has a single or a double episode.
function waitForMetadata(video: HTMLVideoElement, signal: AbortSignal) {
  return new Promise<void>(resolve => {
    const done = () => {
      video.removeEventListener('loadedmetadata', done)
      video.removeEventListener('error', done)
      signal.removeEventListener('abort', done)
      resolve()
    }
    video.addEventListener('loadedmetadata', done)
    video.addEventListener('error', done)
    signal.addEventListener('abort', done)
  })
}

export function useCaptions(media: Playback | undefined, video: VideoRef) {
  const prefs = usePrefs()
  const [captions, caption] = useState<Cue[]>([]),
    [dots, dan] = useState<Dan[]>([])
  const [name, rename] = useState(''),
    [status, report] = useState('')
  const requestRef = useRef<AbortController | null>(null)
  const manual = useRef(false)
  const [missingTrack, setMissingTrack] = useState<string>()
  const key = media && watchKey(media.show.id, media.entry)
  const id = media?.show.id,
    episode = media?.order?.episode ?? media?.entry.episode ?? 0
  useEffect(() => {
    manual.current = false
    setMissingTrack(undefined)
    caption([])
    rename('')
    dan([])
    report('')
    let active = true
    if (media?.trackId)
      void storedTracks(media.trackId).then(
        (tracks) => {
          if (!active) return
          caption(tracks.captions)
          rename(tracks.name)
          if (manual.current) return
          if (!tracks.dots.length) setMissingTrack(media.trackId)
          dan(tracks.dots)
          if (tracks.dots.length) report('离线弹幕')
        },
        (e) => {
          if (active) {
            notify(message(e))
            setMissingTrack(media.trackId)
          }
        },
      )
    return () => {
      active = false
      requestRef.current?.abort()
    }
  }, [key, media?.trackId])
  const label = media?.entry.label ?? ''
  const allowOnline = media?.via !== '离线缓存' || (cloud && (!media.trackId || missingTrack === media.trackId))
  const needDots = prefs.danmakuAuto && (prefs.danmaku || prefs.heatBar)
  const auto = !!media && needDots && allowOnline && !media.entry.special
  // Keep capabilities stable across the short gap while a new episode is resolving.
  const capability = useData<Capabilities>('capabilities', {}, cloud && needDots)
  const ready = !cloud || capability.data?.danmaku === true
  useEffect(() => {
    if (cloud && auto && id && id > 0 && !capability.loading && !ready)
      report(capability.error ? '暂时无法确认在线弹幕源，可稍后重试。' : '服务器尚未启用在线弹幕源。')
  }, [auto, id, ready, capability.loading, capability.error])
  useEffect(() => {
    if (!auto || !ready || !id || id < 1 || manual.current) return
    const target = episodeTarget(label, episode)
    if (!target) {
      report('这条视频可能是特典、预告或合并集，请手动选集。')
      return
    }
    const ac = new AbortController()
    requestRef.current = ac
    report('正在匹配弹幕…')
    const providers = capability.data?.danmakuProviders ?? [undefined]
    const lookup = new Map(providers.map(source => {
      const number = source && source !== 'DanDanPlay' ? target.number : undefined
      return [source, request<SeriesInfo>('danmaku', { bgm: id, source, number }, ac.signal)]
    }))
    const results = new Map<string | undefined, Dan[]>()
    const notes: string[] = []
    let pending = providers.length
    const match = async (source: string | undefined, reply: Promise<SeriesInfo>) => {
      try {
        const r = await reply
        if (ac.signal.aborted) return
        if (!r.bangumi) {
          if (!source && r.errorMessage) notes.push(r.errorMessage)
          return
        }
        const series = r.bangumi
        // Most platforms can start immediately. Consult the existing Bangumi request
        // only for possible numbering conflicts or two-in-one releases.
        const reference = needsReference(series, target)
          ? await lookup.get('Animeko')?.then(info => info.bangumi, () => undefined) : undefined
        if (ac.signal.aborted) return
        const v = video.current
        if (v && !v.readyState && !v.error && (pairedSeries(series) || series.source === 'Animeko')) {
          await waitForMetadata(v, ac.signal)
          if (ac.signal.aborted) return
        }
        const selected = resolveDanmaku(series, target, reference, v?.duration)
        if (!selected) {
          if (pairedSeries(series)) notes.push('合并集分界不明，可手动选集')
          return
        }
        const res = await online(selected.episodeId, prefs.danmakuCh, ac.signal, source)
        if (ac.signal.aborted) return
        const items = alignDanmaku(res.items, selected)
        if (res.warning) notes.push(res.warning)
        if (items.length) {
          if (selected.window) notes.push('已按时长估算合并集分界')
          results.set(source, items)
          dan(providers.flatMap(name => results.get(name) ?? []).sort((a, b) => a.time - b.time))
        }
      } catch (e) {
        notes.push(source ? source + ' 暂不可用' : message(e))
      } finally {
        if (!ac.signal.aborted) {
          pending--
          const counts = [...results].map(([name, items]) => (name ? name + ' ' : '') + items.length + ' 条')
          report([...counts, ...notes, pending ? '正在匹配…' : !counts.length ? '暂无匹配弹幕，可手动选集' : '']
            .filter(Boolean).join(' · '))
        }
      }
    }
    for (const [source, reply] of lookup) void match(source, reply)
    return () => ac.abort()
  }, [id, episode, label, key, auto, ready, prefs.danmakuCh, capability.data, video])
  async function importFile(file: File, kind: string) {
    if (cloud && kind !== '字幕') return
    try {
      const text = await readText(file)
      if (kind === '字幕') {
        caption(cues(text))
        rename(file.name)
      } else {
        const items = readDan(text)
        if (!items.length) throw Error('没有读到有效的弹幕')
        requestRef.current?.abort()
        manual.current = true
        dan(items)
        report(file.name)
        updatePrefs({ danmaku: true })
      }
      notify(kind + '已加载')
    } catch (e) {
      notify(message(e))
    }
  }
  async function load(ep: DanEpisode, source?: string) {
    manual.current = true
    requestRef.current?.abort()
    const ac = new AbortController()
    requestRef.current = ac
    report('正在加载…')
    try {
      const { items, warning } = await online(ep.episodeId, prefs.danmakuCh, ac.signal, source)
      if (ac.signal.aborted) return
      dan(items)
      report([source, ep.episodeTitle, items.length + ' 条', warning].filter(Boolean).join(' · '))
      updatePrefs({ danmaku: true })
    } catch (e) {
      if (!ac.signal.aborted) report(message(e))
    }
  }
  const visibleDots = useMemo(() => filterDan(dots, prefs), [dots, prefs])
  return {
    visibleDots,
    captions,
    dots,
    status,
    name,
    load,
    importFile,
    clear: (sub: boolean) => {
      if (sub) {
        caption([])
        rename('')
      } else {
        requestRef.current?.abort()
        dan([])
        report('')
      }
    },
  }
}
export function DanmakuList({ dots, video, onJump }: { dots: Dan[]; video: VideoRef; onJump: () => void }) {
  const { danmakuOffset } = usePrefs()
  const [limit, more] = useState(80)
  if (!dots.length) return <p className="hint">暂无可显示的弹幕，可在视频下方打开弹幕设置，检查匹配和屏蔽规则。</p>
  return (
    <div className="dan-list">
      <p>共 {dots.length} 条 · 点击跳转到对应时间</p>
      {dots.slice(0, limit).map((d, i) => {
        const at = Math.max(0, d.time + danmakuOffset)
        return (
          <button key={i} onClick={() => {
            if (video.current) move(video.current, at)
            onJump()
          }}>
            <time>{prettyTime(at)}</time>
            <span>{d.text}</span>
            <small>{d.source}</small>
          </button>
        )
      })}
      {limit < dots.length && <button className="link" onClick={() => more(limit + 80)}>加载更多</button>}
    </div>
  )
}

export function sendNote(text: string, echo: (note: LiveNote) => void, room?: RoomSession) {
  if (!text || text.length > 100) return false
  if (room && !room.post(text)) {
    notify('房间已断开，弹幕没有发出')
    return false
  }
  if (!room) echo({ text })
  updatePrefs({ danmaku: true })
  return true
}

export function TextDialog({
  kind,
  close,
  tracks,
  title,
  session,
  echo,
}: {
  kind: string
  title: string
  close: () => void
  tracks: ReturnType<typeof useCaptions>
  session?: RoomSession
  echo: (note: LiveNote) => void
}) {
  const sub = kind === '字幕'
  const allowImport = sub || !cloud
  const [tab, set] = useState(allowImport ? '导入' : '在线匹配')
  const [draft, write] = useState('')
  const text = draft.trim()
  function post(toRoom: boolean) {
    if (toRoom && !session) return
    if (sendNote(text, echo, toRoom ? session : undefined)) close()
  }
  const [q, search] = useState('')
  const [series, choose] = useState<Series>()
  const [filter, setFilter] = useState('')
  const [start, page] = useState(1)
  const cap = useData<Capabilities>('capabilities', {}, !sub)
  const multi = !!cap.data?.danmakuProviders
  const [signed, setSigned] = useState(false)
  const results = useData<{ animes: Series[]; errorMessage?: string }>('danmaku',
    { q, aggregate: multi && !signed || undefined }, !!q)
  const episodes = useData<SeriesInfo>('danmaku',
    { series: series?.animeId, source: series?.source, number: series?.source ? start : undefined }, !!series)
  const list = episodes.data?.bangumi
  const step = list?.pageSize ?? 0
  const total = list?.total ?? 0
  const count = (sub ? tracks.captions : tracks.dots).length
  function save() {
    const comments = tracks.dots.map((d) => ({
      m: d.text,
      p: [d.time, d.type, parseInt(d.color.slice(1), 16), d.source].join(','),
    }))
    saveFile(JSON.stringify({ comments }), title + '.json')
  }
  return (
    <Modal title={kind} close={close}>
      {!sub && <Tabs values={allowImport ? ['导入', '写弹幕', '在线匹配', '显示设置'] : ['在线匹配', '显示设置', '写弹幕']} value={tab} change={set} />}
      {tab === '写弹幕' ? (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            post(false)
          }}
        >
          <label className="row source-input">
            <input
              aria-label="弹幕内容"
              value={draft}
              placeholder="写一条弹幕"
              maxLength={100}
              onChange={(e) => write(e.target.value)}
              required
            />
            <small>{draft.length}/100</small>
          </label>
          <p className="hint">
            自己可见的弹幕仅在当前画面短暂显示，不会上传或存入缓存。
            {session
              ? '房间消息会发给「' + session.room + '」里的所有成员。'
              : !hosted && '加入「一起看」后，还可以发给房间里的同伴。'}
          </p>
          <div className="row space">
            <button type="submit" className="btn primary" disabled={!text}>
              仅自己可见
            </button>
            {session && (
              <button className="btn secondary" type="button" disabled={!text} onClick={() => post(true)}>
                发到房间
              </button>
            )}
          </div>
        </form>
      ) : (
        <p className="hint">
          {sub
            ? tracks.name
            : tracks.status ||
              (!cap.data?.danmaku && !cap.loading
                ? (cloud ? '服务器尚未启用在线弹幕源。' : '在线弹幕需要配置弹弹play凭据，也可导入弹幕文件。')
                : '')}
        </p>
      )}
      {allowImport && tab === '导入' && (
        <>
          <label className="file row btn secondary">
            <FileUp size={18} />
            选择{kind}文件
            <input
              aria-label={'导入' + kind}
              type="file"
              accept={sub ? '.srt,.ass,.ssa,.vtt' : '.xml,.json'}
              onChange={(e) => {
                const f = e.target.files?.[0]
                if (f) void tracks.importFile(f, kind)
                e.target.value = ''
              }}
            />
          </label>
          <p className="hint">
            {sub
              ? 'SRT / WebVTT / ASS / SSA · 按时间轴显示纯文本'
              : '哔哩哔哩 XML 或弹弹play JSON · 最多 20 MB'}
          </p>
          {!!count && (
            <div className="row space">
              <span>{count} 条</span>
              {!sub && (
                <button className="link" onClick={save}>
                  <Download size={16} />
                  导出
                </button>
              )}
              <button className="subtle" onClick={() => tracks.clear(sub)}>
                <Trash2 size={16} />
                移除
              </button>
            </div>
          )}
          {sub && <CaptionOptions />}
        </>
      )}
      {tab === '显示设置' && <DanmakuOptions />}
      {tab === '在线匹配' && cap.data?.danmaku && (
        <>
          {multi ? (
            <>
              <p className="hint">自动合并各来源，手动选集仅加载所选来源。可搜索片名、Bangumi 编号或 md 号。</p>
              {cap.data.danmakuProviders?.includes('DanDanPlay') && (
                <button className="link" onClick={() => { setSigned(!signed); choose(undefined); search('') }}>
                  {signed ? '返回多源搜索' : '搜索弹弹play'}
                </button>
              )}
            </>
          ) : cap.data.danmakuSource === 'Bilibili' && (
            <p className="hint">Bilibili 弹幕 · 可搜索片名或输入媒体编号（如 md134932）</p>
          )}
          <form
            className="row source-input"
            onSubmit={(e) => {
              e.preventDefault()
              choose(undefined)
              setFilter('')
              search(String(new FormData(e.currentTarget).get('q')).trim())
            }}
          >
            <input name="q" aria-label="匹配弹幕" required defaultValue={title} />
            <button className="icon" aria-label="搜索弹幕">
              <Search />
            </button>
          </form>
          <div className="choices">
            {series ? (
              <>
                <button className="link" onClick={() => choose(undefined)}>
                  返回搜索结果
                </button>
                <Load {...episodes}>
                  {series.source && <small>{series.animeTitle}</small>}
                  {step > 0 && total > step && (
                    <div className="row space">
                      <button className="link" disabled={start <= 1} onClick={() => { page(start - step); setFilter('') }}>上一页</button>
                      <span>{start}–{Math.min(start + step - 1, total)} / {total}</span>
                      <button className="link" disabled={start + step > total} onClick={() => { page(start + step); setFilter('') }}>下一页</button>
                    </div>
                  )}
                  {(episodes.data?.bangumi?.episodes.length || 0) > 25 && (
                    <input aria-label="筛选弹幕剧集" placeholder="输入集号或标题" type="search"
                      value={filter} onChange={(e) => setFilter(e.target.value)} />
                  )}
                  {episodes.data?.bangumi?.episodes.filter((ep, i) => !filter.trim() ||
                    (ep.number ?? i + 1).toString() === filter.trim() || ep.seasonNumber?.toString() === filter.trim() ||
                    ep.episodeTitle.toLowerCase().includes(filter.trim().toLowerCase())).map((ep) => (
                    <button key={ep.episodeId} onClick={() => tracks.load(ep, series.source)}>
                      {ep.episodeTitle}
                    </button>
                  )) || episodes.data?.errorMessage}
                </Load>
              </>
            ) : (
              <Load {...results}>
                {results.data?.animes?.length
                  ? results.data.animes.map((a) => (
                      <button key={(a.source ?? '') + a.animeId} onClick={() => { setFilter(''); page(1); choose(a) }}>
                        {a.animeTitle}
                      </button>
                    ))
                  : q && '没有匹配结果'}
              </Load>
            )}
          </div>
        </>
      )}
    </Modal>
  )
}
