import { siteName, siteTitle } from '../data/brand.ts'
import { cloud, hosted } from '../data/prefs.ts'
import { useState, useEffect, useLayoutEffect, useRef } from 'react'
import {
  ChevronRight,
  ChevronDown,
  Clapperboard,
  ExternalLink,
  HardDriveDownload,
  RefreshCw,
  Settings2,
  X,
} from 'lucide-react'
import { type Show, episodeKinds, index, sourceTitle } from '../data/model.ts'
import { getLibrary, getPrefs, getRules, useLibrary, watches, usePrefs } from '../data/store.ts'
import { useView } from '../data/navigation.ts'
import { useData, message } from '../data/request.ts'
import { type Match, type Rule } from '../rules/engine.ts'
import { Back, Load, Tabs, Favorite, Collect, href, Modal } from '../ui/shared.tsx'
import { Comments, type Ep } from '../ui/detail.tsx'
import { playSaved } from '../ui/downloads.tsx'
import { useArchive } from './archive.ts'
import {
  fromRule,
  fromSaved,
  episodeAt,
  entryAt,
  prepareMedia,
  standalone,
  startTime,
  type Channel,
  type Pick,
} from './source.ts'
import { Casting } from './cast.tsx'
import { Together, type LiveNote, type RoomSession } from './together.tsx'
import { useCaptions, DanmakuList } from './overlay.tsx'
import { Stage } from './stage.tsx'
import type { Playback, ScreenVideo } from './playback.ts'
import { episodeKey, mainEpisodeIndex } from './episode.ts'
import {
  addressKey, adjacentEpisode, alternateChoices, alternateSources, deadline, extraEpisode, firstEpisode, matchingSources,
  playbackBudget, roadChoices, unlabelledMovie, type SourceResults,
} from './failover.ts'
import { OpenFiles, Sources, EpisodeList } from './open.tsx'
import './watch.css'

// Leave time for other candidates if a matching catalog never returns its episodes.
function readChannel(rule: Rule, match: Match, signal: AbortSignal) {
  const limited = typeof AbortSignal.any === 'function'
    ? AbortSignal.any([signal, AbortSignal.timeout(4500)])
    : signal
  return fromRule(rule, match, limited)
}

function Discussion({
  show,
  episode,
  type,
  episodeId,
}: {
  show: Show
  episode: number
  type: number
  episodeId?: number
}) {
  const list = useData<{ data: Ep[] }>(
    'episodes',
    { id: show.id, offset: episode, limit: 1, type },
    !episodeId,
  )
  const id = episodeId || list.data?.data[0]?.id
  const [scope, toggle] = useState('本集')
  return (
    <>
      <Tabs values={['本集', '全作']} value={scope} change={toggle} />
      {scope === '全作' ? (
        <Comments id={show.id} />
      ) : id ? (
        <Comments key={id} id={id} action="episode-comments" />
      ) : (
        <Load {...list}>没有对应的分集资料</Load>
      )}
    </>
  )
}
export function WatchPage({ id, params }: { id: number; params: URLSearchParams }) {
  const archive = useArchive()
  const existing = archive.saved.find((v) => v.id === params.get('cache') && v.show.id === id)
  const prefs = usePrefs()
  const lib = useLibrary()
  const [recent] = useState(() => {
    const items = watches(getLibrary(), false).filter((w) => w.show.id === id)
    return items.find((v) => v.at === Number(params.get('resume'))) || items[0]
  })
  const showInfo = useData<Show>('detail', { id }, id > 0 && !params.has('cache'), 10_000)
  const [custom, setCustom] = useState<Show>()
  const show =
    custom || existing?.show || showInfo.data || index.get(id) || lib.items[id]?.show || recent?.show
  const [media, screen] = useState<Playback>(),
    [pick, set] = useState<Pick>()
  // Keep the user's episode order even if a backup line is sorted differently.
  const sequence = media?.order ?? pick
  const [loading, wait] = useState(''),
    [error, fail] = useState('')
  const [tab, change] = useState(id > 0 ? '选集' : '视频源'),
    [quick, options] = useState(false)
  const [searchRound, refreshSources] = useState(0)
  const title = id > 0 && show ? sourceTitle(show) : ''
  const stage = useRef<ScreenVideo>(null)
  const tracks = useCaptions(media, stage)
  const [sheet, expand] = useState(false)
  const [wide, setWide] = useState(false)
  const [lightsOff, dim] = useState(false)
  const attempt = useRef(0)
  const side = useRef<HTMLElement>(null)
  const ac = useRef<AbortController | null>(null)
  const sources = useRef<SourceResults>(new Map())
  const [unconfirmed, suggest] = useState<Pick>()
  const indexEp = Math.min(100000, Math.max(0, Math.trunc(Number(params.get('ep')) || 0)))
  const type = Number(params.get('type'))
  const requested =
    episodeKinds[type] && type > 0
      ? { kind: type, index: indexEp, id: Number(params.get('episodeId')) || undefined }
      : undefined
  const [confirmEpisode, mapEpisode] = useState<Pick>()
  const [room, connect] = useState(false),
    [session, joined] = useState<RoomSession>(),
    [note, display] = useState<LiveNote>(),
    [cast, project] = useState(false)
  useEffect(() => {
    if (!note) return
    const timer = setTimeout(() => display(undefined), 5000)
    return () => clearTimeout(timer)
  }, [note])
  // Keep the selected episode and source in this tab only. The URL can still name the first episode.
  const [resumePoint] = useView('playback', useRef<{ pick: Pick; show: Show; playing?: boolean } | null>(null))
  const [returning] = useState(() => resumePoint.current)
  useLayoutEffect(() => {
    const video = stage.current
    return () => {
      if (!pick || !show) return
      const ready = media && video && video.readyState >= 1
      resumePoint.current = {
        pick: { ...pick, time: ready ? video.currentTime : pick.time },
        show,
        playing: ready ? !video.paused : undefined,
      }
    }
  }, [pick, show, media, resumePoint])
  const started = useRef(false)
  useEffect(() => {
    if (show) document.title = show.title + ' · ' + (media?.entry.label || '播放') + ' · ' + siteName
    return () => {
      document.title = siteTitle
    }
  }, [media, show])
  useEffect(
    () => () => {
      ac.current?.abort()
    },
    [],
  )
  useEffect(() => {
    if (!sheet) return
    const close = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !document.querySelector('dialog[open]')) expand(false)
    }
    const desktop = matchMedia('(min-width: 961px)')
    const resize = () => expand(false)
    desktop.addEventListener('change', resize)
    window.addEventListener('keydown', close)
    side.current?.querySelector<HTMLElement>('.tabs [aria-pressed=true]')?.focus({ preventScroll: true })
    return () => {
      desktop.removeEventListener('change', resize)
      window.removeEventListener('keydown', close)
    }
  }, [sheet])
  function showPanel(name: string) {
    dim(false)
    change(name)
    const narrow = matchMedia('(max-width: 960px)').matches
    if (media && narrow) expand(true)
    else if (narrow || wide)
      side.current?.scrollIntoView({ behavior: prefs.avoidMotion ? 'instant' : 'smooth', block: 'start' })
  }
  const sourceTab = () => {
    if (id <= 0 && tab === '视频源' && !media && !loading && !error) {
      options(true)
      return
    }
    showPanel('视频源')
  }
  function begin(status: string) {
    expand(false)
    started.current = true
    ac.current?.abort()
    const controller = new AbortController()
    ac.current = controller
    display(undefined)
    suggest(undefined)
    screen(undefined)
    wait(status)
    fail('')
    return controller.signal
  }
  function choose(value: Pick, item = show, preferred?: Pick, budget = playbackBudget(), playing?: boolean) {
    const choices = roadChoices(value, preferred?.channel === value.channel ? preferred.road : value.road)
    const attempted = new Set<string>()
    const special =
      requested ||
      (!params.has('ep') &&
      recent?.entry.source === value.channel.match.src &&
      recent.entry.episode === value.episode
        ? recent.entry.special
        : undefined)
    const alternatives = cloud && item && !special ? alternateSources(item, value, sources.current) : undefined
    const known = new Set<string>()
    function unseen(p: Pick) {
      const row = episodeAt(p)
      if (!row) return true
      const key = addressKey(row.direct || row.url)
      if (known.has(key)) return false
      known.add(key)
      return true
    }
    if (item && preferred?.channel.rule && alternatives?.pending.has(preferred.channel.rule)) {
      const working = alternateChoices(value, preferred.channel, item)
      const current = working.findIndex(p => p.road === preferred.road)
      if (current > 0) working.unshift(...working.splice(current, 1))
      choices.unshift(...working)
      alternatives.pending.delete(preferred.channel.rule)
    }
    for (const p of choices) unseen(p)
    let movie: Pick | undefined
    change('选集')
    async function tryRoad(index: number, time?: number, autoplay?: boolean) {
      const next = { ...choices[index], time }
      const name = next.channel.roads[next.road]?.name
      const signal = begin(index || next.channel !== value.channel
        ? '正在自动换源 · ' + next.channel.origin + ' · ' + name
        : '正在准备播放')
      set(next)
      if (!item) {
        wait('')
        fail('作品资料尚未加载')
        return
      }
      const currentShow = item
      async function failed(reason: string, at = next.time, play = autoplay) {
        if (signal.aborted) return
        budget.recover()
        if (index + 1 < choices.length && !budget.expired) {
          void tryRoad(index + 1, at, play)
          return
        }
        ac.current?.abort()
        function finish() {
          ac.current?.abort()
          set({ ...next, time: at })
          wait('')
          if (budget.expired) {
            fail('本集加载超时，已停止自动重试。请重试或换源。')
            return
          }
          if (movie) {
            suggest({ ...movie, time: at })
            fail('当前线路无法播放。另一个来源有同名影片，但未标明配音语言。')
            return
          }
          fail(next.channel.rule && episodeAt(next)
            ? '本集全部可用线路均已失败，请重试或手动换源。' + reason
            : reason)
        }
        if (!alternatives?.pending.size || budget.expired) return finish()
        const lookup = new AbortController()
        ac.current = lookup
        const stop = deadline(lookup.signal, finish, budget.remaining())
        wait('正在查找同一集的其他视频源')
        try {
          while (!lookup.signal.aborted) {
            const candidate = await alternatives.take(lookup.signal)
            if (lookup.signal.aborted) return
            if (!candidate) break
            wait('正在自动换源 · ' + candidate.rule.name)
            let channel: Channel
            try {
              channel = await readChannel(candidate.rule, candidate.match, lookup.signal)
            } catch (e) {
              if (lookup.signal.aborted) return
              reason = message(e)
              continue
            }
            if (lookup.signal.aborted) return
            const other = alternateChoices(value, channel, currentShow).filter(unseen)
            if (!other.length) {
              movie ??= unlabelledMovie(value, channel, currentShow)
              continue
            }
            choices.push(...other)
            void tryRoad(index + 1, at, play)
            return
          }
          if (!lookup.signal.aborted) finish()
        } finally {
          stop()
        }
      }
      const cancel = (next.channel.rule || next.channel.page)
        ? deadline(signal, () => failed('解析播放地址超时'),
          budget.remaining(next.channel.rule && hosted ? 6000 : 15_000))
        : undefined
      try {
        const prepared = await prepareMedia(item, next, signal, attempted)
        if (signal.aborted) {
          if (prepared.file) URL.revokeObjectURL(prepared.url)
          return
        }
        if (prepared.file)
          signal.addEventListener('abort', () => URL.revokeObjectURL(prepared.url), { once: true })
        if (special && !next.channel.cached) prepared.entry = { ...prepared.entry, special }
        screen({
          ...prepared,
          attempt: ++attempt.current,
          signal,
          autoplay,
          failed,
          budget: next.channel.rule ? budget : undefined,
          order: next.channel.rule ? value : undefined,
        })
        wait('')
      } catch (e) {
        failed(message(e))
      } finally {
        cancel?.()
      }
    }
    // If resolution fails, the next line must still resume at the original position.
    return tryRoad(0, item && episodeAt(value) ? startTime(item, value) : value.time, playing)
  }
  function open(channel: Channel) {
    const item = id > 0 && show ? show : standalone(channel)
    if (!id || id < 0) setCustom(item)
    const previous =
      !getPrefs().privateMode && recent?.entry.source === channel.match.src ? recent.entry.episode : 0
    const list = channel.roads[0]?.episodes || []
    const episode = list.length > 1 && params.has('ep') ? indexEp : previous
    const next = { channel, road: 0, episode, relay: !hosted && !getPrefs().directOnly && !channel.files }
    if (requested && list.length > 1) mapEpisode({ ...next, episode: -1 })
    else void choose(next, item)
  }
  const lastMatch = useRef<{ rule: Rule; match: Match; episode: number; time?: number } | undefined>(undefined)
  function currentTime() {
    return stage.current?.readyState ? stage.current.currentTime : pick?.time
  }
  function currentEpisode() {
    if (media) return mainEpisodeIndex(media.entry) ?? -1
    if (sequence && episodeAt(sequence)) return mainEpisodeIndex(entryAt(sequence)) ?? -1
    return indexEp
  }
  async function select(
    rule: Rule,
    match: Match,
    episode = id > 0 ? currentEpisode() : 0,
    time = id > 0 && sequence ? currentTime() : undefined,
  ) {
    const signal = begin('正在读取剧集')
    const cancel = deadline(signal, () => {
      ac.current?.abort()
      wait('')
      fail('读取剧集超时，请重试或手动换源')
    })
    lastMatch.current = { rule, match, episode, time }
    set(undefined)
    try {
      const channel = await fromRule(rule, match, signal)
      if (signal.aborted) return
      const item = id > 0 ? show : standalone(channel)
      if (id <= 0) setCustom(item)
      const relay = !hosted && !getPrefs().directOnly
      const series = !requested && item && item.id > 0 && item.eps !== 1
      const matched = series ? firstEpisode(channel, item, episode, relay) : undefined
      const next = {
        channel, relay, time,
        road: matched?.road ?? 0,
        // Do not silently play a special or another episode at the old list position.
        episode: series ? matched?.episode ?? -1 :
          item?.eps === 1 && channel.roads[0].episodes.length === 1 ? 0 : episode,
      }
      if (requested) {
        wait('')
        change('视频源')
        mapEpisode({ ...next, episode: -1 })
      } else if (next.episode < 0) {
        wait('')
        set(next)
        change('选集')
        fail('当前来源没有唯一对应的剧集，请手动选集')
      } else await choose(next, item)
    } catch (e) {
      if (!signal.aborted) {
        fail(message(e))
        wait('')
      }
    } finally {
      cancel()
    }
  }
  function reconnect(relay?: boolean) {
    if (!show && showInfo.error) return showInfo.retry()
    if (pick && pick.episode >= 0) {
      void choose({ ...pick, relay: relay ?? pick.relay, time: currentTime() })
      return
    }
    const m = lastMatch.current
    if (m) void select(m.rule, m.match, m.episode, m.time)
    else if (id > 0 && !params.has('cache')) {
      started.current = false
      refreshSources(n => n + 1)
    }
    else {
      fail('')
      sourceTab()
    }
  }
  async function startAutomatic(item: Show) {
    const signal = begin('正在匹配剧集')
    const budget = playbackBudget()
    const matches = matchingSources(item, sources.current)
    const resume = !requested && !params.has('ep') && (!prefs.privateMode || params.has('resume')) ? recent : undefined
    const relay = !hosted && !prefs.directOnly
    const finish = (reason: string) => {
      if (signal.aborted) return
      ac.current?.abort()
      wait('')
      fail(reason)
      change('视频源')
    }
    const cancel = deadline(signal, () => finish('匹配剧集超时，请重试或换源'), 11_000)
    try {
      const rule = resume && getRules().find(r => r.name === resume.entry.rule && !r.disabled)
      if (rule && resume.entry.source) {
        const { source: src, title: name, episode, road, label } = resume.entry
        try {
          const channel = await readChannel(rule, { name, src }, signal)
          if (signal.aborted) return
          if (channel.roads[road]?.episodes[episode]?.label === label)
            return void choose({ channel, road, episode, relay }, item, undefined, budget)
        } catch {
          if (signal.aborted) return
          // An old address can expire. Use the current search results below.
        }
      }
      const index = resume ? mainEpisodeIndex(resume.entry) : indexEp
      if (index == null) return finish('上次的分集已失效，请手动核对分集')
      const target = index
      let reason = sources.current.size ? '没有匹配到这部番剧，请重试或换源' : '请先启用视频源'
      // A slow chapter list should not block an already matched alternative.
      // Serialize the picks, overlap at most two lists and start only one video.
      let picking = Promise.resolve()
      let backup: Promise<void> | undefined
      async function loadNext(): Promise<void> {
        while (!signal.aborted) {
          const candidate = picking.then(() => matches.take(signal))
          picking = candidate.then(() => {})
          const hit = await candidate
          if (!hit || signal.aborted) return
          wait('正在读取剧集')
          const timer = !backup && matches.pending.size
            ? window.setTimeout(() => { backup = loadNext() }, 850)
            : undefined
          try {
            const channel = await readChannel(hit.rule, hit.match, signal)
            if (signal.aborted) return
            const next = requested
              ? extraEpisode(channel, requested.kind, Number(params.get('sort')), relay)
              : firstEpisode(channel, item, target, relay)
            if (next) {
              const time = resume && prefs.resume && !resume.complete ? resume.seconds : undefined
              return void choose({ ...next, time }, item, undefined, budget)
            }
            reason = requested
              ? '没有找到编号一致的' + episodeKinds[requested.kind] + '，请核对分集'
              : '没有找到对应的正片第 ' + (target + 1) + ' 集'
          } catch (e) {
            reason = message(e)
          } finally {
            window.clearTimeout(timer)
          }
        }
      }
      await loadNext()
      await backup
      finish(reason)
    } finally {
      cancel()
    }
  }
  useEffect(() => {
    if (started.current) return
    if (returning && resumePoint.current) {
      const point = returning
      const { channel, episode } = point.pick
      if (channel.cached && !archive.loaded) return
      resumePoint.current = null
      const cache = channel.cached?.[episode]
      const saved = cache && archive.saved.find(v => v.id === cache.id)
      const rule = channel.rule
      if ((!cache || saved) && (!rule || getRules().some(r => r.name === rule.name && !r.disabled))) {
        if (id <= 0) setCustom(point.show)
        const target = saved ? { ...fromSaved(saved, archive.saved), time: point.pick.time } : point.pick
        void choose(target, point.show, undefined, undefined, point.playing)
        return
      }
    }
    const entry = (!prefs.privateMode || params.has('resume')) && recent?.entry
    if (!archive.loaded && (params.has('cache') || (entry && !requested))) return
    if (params.has('cache')) {
      started.current = true
      if (existing) void choose(fromSaved(existing, archive.saved), existing.show)
      else {
        change('视频源')
        fail('找不到这段离线缓存，请重新选择来源')
      }
      return
    }
    if (!show || !id) return
    started.current = true
    if (requested && !Number(params.get('sort'))) {
      change('视频源')
      return
    }
    // A detail link carries a catalog index, not a position in the cached road.
    const cached = !requested && entry ? archive.saved.filter(({ show, entry: saved }) =>
      show.id === id && saved.rule === entry.rule && saved.source === entry.source && saved.road === entry.road &&
      (params.has('ep') ? mainEpisodeIndex(saved) === indexEp :
        saved.episode === entry.episode && episodeKey(saved.label) === episodeKey(entry.label)),
    ) : []
    if (cached.length === 1) {
      void choose(fromSaved(cached[0], archive.saved), show)
      return
    }
    void startAutomatic(show)
  }, [archive.loaded, show, searchRound])
  const special = media?.entry.special || requested
  const step = (delta: number) => {
    if (special || !sequence) return
    const target = adjacentEpisode(sequence, show, delta)
    if (target) return () => void choose(target, show, pick)
  }
  const ep = media && !special
    ? mainEpisodeIndex(media.entry) ?? media.entry.episode
    : pick?.episode ?? indexEp
  const tabs = [
    ...(pick || id > 0 ? ['选集'] : []),
    '视频源',
    ...(media || tab === '弹幕列表' ? ['弹幕列表'] : []),
    ...(show && show.id > 0 ? ['讨论'] : []),
  ]
  const switched = media?.order && pick &&
    (media.order.channel !== pick.channel || media.order.road !== pick.road)
  const saved = show ? archive.saved.filter((c) => c.show.id === show.id) : []
  const openStandalone = id <= 0
  return (
    <div className={'watch wrap' + (wide ? ' wide' : '') + (lightsOff ? ' lights-off' : '')}>
      {lightsOff && <button className="light-curtain" aria-label="恢复页面亮度" onClick={() => dim(false)} />}
      <header className="watch-top row" inert={sheet || lightsOff}>
        <Back fallback={id > 0 ? '#/show/' + id : '#/home'} />
        <a href="#/home" className="watch-brand">
          {siteName}
        </a>
        <ChevronRight size={16} className="watch-divider" />
        <h1 className="watch-crumbs">
          {show && show.id > 0 ? <a href={href(show)} title={show.title}>{show.title}</a> : show?.title || '打开视频'}
        </h1>
        {media && <span className="watch-episode">{media.entry.label}</span>}
        <span className="watch-spacer" />
        <a className="icon" aria-label="缓存列表" href="#/downloads">
          <HardDriveDownload />
        </a>
        <a className="icon" aria-label="播放器偏好" href="#/settings?tab=player">
          <Settings2 />
        </a>
      </header>
      <div className="watch-layout">
        <div className="watch-main" inert={sheet}>
          <Stage
            show={show}
            video={stage}
            media={media}
            openEpisodes={() => showPanel('选集')}
            tracks={tracks}
            wide={wide}
            toggleWide={() => setWide(!wide)}
            lightsOff={lightsOff}
            toggleLights={() => dim(!lightsOff)}
            pick={pick}
            prev={step(-1)}
            next={step(1)}
            select={sourceTab}
            suggestion={unconfirmed && (
              <button className="link" onClick={() => void choose(unconfirmed)}>
                尝试 {unconfirmed.channel.origin}
              </button>
            )}
            reconnect={reconnect}
            error={error || (!show && showInfo.error ? message(showInfo.error) : '')}
            loading={loading || (id > 0 && !started.current && !showInfo.error ? '正在读取作品' : '')}
            room={() => connect(true)}
            session={session}
            echo={display}
            cast={() => project(true)}
          >
            {note && media && prefs.danmaku && (
              <output className="live-note" style={{ opacity: prefs.danmakuOpacity / 100 }}>
                {note.name && <b>{note.name}　</b>}
                {note.text}
              </output>
            )}
            <Casting open={cast} close={() => project(false)} video={stage} media={media} />
            {!hosted && (
              <Together
                video={stage}
                open={room}
                close={() => connect(false)}
                media={media}
                onChat={display}
                onConnected={(room) => {
                  joined(room)
                  display(undefined)
                }}
                goTo={(episode) => {
                  if (!sequence) return false
                  const pos = sequence.channel.cached
                    ? sequence.channel.cached.findIndex((c) => c.entry.episode === episode)
                    : episode
                  const target = { ...sequence, episode: pos, time: 0 }
                  if (!episodeAt(target)) return false
                  void choose(target, show, pick)
                  return true
                }}
              />
            )}
          </Stage>
          {session && (
            <button className="link room-status" onClick={() => connect(true)}>
              一起看 · {session.room}
            </button>
          )}
          {confirmEpisode && requested && show && (
            <Modal
              title={'匹配' + episodeKinds[requested.kind] + ' · 第 ' + (requested.index + 1) + ' 集'}
              close={() => mapEpisode(undefined)}
            >
              <p className="hint">不同来源对特别内容的排序不一致。请从对应线路选择实际剧集。</p>
              <EpisodeList
                pick={confirmEpisode}
                show={show}
                choose={(p) => {
                  mapEpisode(undefined)
                  void choose(p)
                }}
              />
            </Modal>
          )}
          {quick && (
            <Modal close={() => options(false)} title="选择播放方式">
              {getRules().some((r) => !r.disabled) ? (
                <button
                  className="btn secondary"
                  onClick={() => {
                    options(false)
                    requestAnimationFrame(() => side.current?.querySelector('input')?.focus())
                  }}
                >
                  检索已安装视频源
                </button>
              ) : (
                <a className="btn secondary" href="#/settings?tab=rules">
                  安装视频源
                </a>
              )}
              <OpenFiles
                open={(channel) => {
                  options(false)
                  open(channel)
                }}
                show={show}
              />
            </Modal>
          )}
          <div className="video-about">
            <div>
              {media ? (
                <p className="episode-source">
                  <span className="playing-source">
                    <b>{media.entry.label}</b>
                    {switched && <span role="status" className="link">已自动换源</span>}
                    {media.entry.rule}
                  </span>
                  {media.page && (
                    <a
                      className="btn source-page"
                      href={media.page}
                      target="_blank"
                      rel="noopener noreferrer"
                      title="在新标签页打开来源网页"
                    >
                      打开来源网页 <ExternalLink aria-hidden="true" />
                    </a>
                  )}
                </p>
              ) : id > 0 ? (
                <p>{loading || (error ? '' : requested ? '请核对特别内容的分集。' : '正在准备播放')}</p>
              ) : (
                <p>{cloud ? '输入 MP4、WebM 或 HLS 播放地址。' : '支持多选本地视频，或输入 MP4、WebM、HLS 播放地址。'}</p>
              )}
            </div>
            {show && show.id > 0 && (
              <div className="row">
                <Collect show={show} />
                <Favorite show={show} />
              </div>
            )}
          </div>
          {media?.via === '中转' && (
            <p className="hint">当前视频经过{cloud ? '私人服务器' : '本机服务'}中转，会使用服务端带宽。</p>
          )}
          {show?.summary && (
            <details className="watch-intro">
              <summary>作品简介 <ChevronDown size={16} /></summary>
              <p>{show.summary}</p>
            </details>
          )}
          {showInfo.error && show && !existing && <Load {...showInfo} />}
          {!show && id > 0 && showInfo.loading && <Load {...showInfo} />}
        </div>
        {sheet && <button className="panel-shade" onClick={() => expand(false)} aria-label="收起面板" />}
        <aside ref={side} inert={lightsOff} aria-label="选集和播放信息" className={'watch-sources' + (sheet ? ' panel-sheet' : '')}>
          {sheet && <button className="icon panel-close" aria-label="关闭面板" onClick={() => expand(false)}><X /></button>}
          {tabs.length > 1 && <Tabs values={tabs} value={tab} change={change} label="播放面板" />}
          <div className="source-scroll">
            <div hidden={tab !== '视频源'}>
              {recent &&
                !prefs.privateMode &&
                !pick &&
                ['本地文件', '播放地址', '来源网页'].includes(recent.entry.rule) && (
                  <p className="hint">上次使用{recent.entry.rule}。重新选择相同视频后可接着看。</p>
                )}
              {!!saved.length && (
                <div className="saved-shortcuts">
                  {saved.map((v) => (
                    <a key={v.id} href={playSaved(v)} className="subtle">
                      <HardDriveDownload size={17} />
                      已缓存 · {v.entry.label}
                    </a>
                  ))}
                </div>
              )}
              {(!id || show) && (!params.has('cache') || tab === '视频源') && (
                <Sources
                  key={searchRound}
                  title={title}
                  sources={sources}
                  select={select}
                  selected={pick?.channel}
                  open={open}
                  show={openStandalone ? undefined : show}
                />
              )}
            </div>
            {tab === '选集' && !pick && (
              <p className="hint">{error || (!show && showInfo.error) ? '暂无可播放剧集'
                : requested && !loading ? '请核对特别内容的分集' : '正在加载剧集…'}</p>
            )}
            {tab === '选集' && pick && show && (
              <>
                <div className="row space channel">
                  <span>
                    <small>{pick.channel.origin}</small>
                    {pick.channel.match.name}
                  </span>
                  <button className="subtle" onClick={sourceTab}>
                    <RefreshCw size={16} />
                    换源
                  </button>
                </div>
                <EpisodeList
                  pick={pick}
                  choose={(p) =>
                    choose({
                      ...p,
                      time:
                        p.road !== pick.road && media &&
                        episodeKey(episodeAt(p).label) === episodeKey(media.entry.label)
                          ? currentTime()
                          : undefined,
                    })
                  }
                  show={show}
                />
              </>
            )}
            {tab === '弹幕列表' && (
              <DanmakuList key={media?.attempt} dots={tracks.visibleDots} video={stage} onJump={() => expand(false)} />
            )}
            {tab === '讨论' && show && (
              <Discussion
                show={show}
                episode={special?.index ?? ep}
                type={special?.kind || 0}
                episodeId={special?.id || (indexEp === ep ? Number(params.get('episodeId')) : undefined)}
              />
            )}
          </div>
        </aside>
      </div>
      {!media && openStandalone && (
        <p className="watch-note muted">
          <Clapperboard size={16} />
          可在作品详情页打开视频，让观看进度与清单关联。
        </p>
      )}
    </div>
  )
}
