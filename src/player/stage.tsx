import { Picker } from '../ui/picker.tsx'
import { siteName } from '../data/brand.ts'
import { canRelay, cloud, hosted, keyName, shortcutLabels, type Shortcut } from '../data/prefs.ts'
import { useEffect, useState, useRef, type CSSProperties, type ReactNode } from 'react'
import {
  Captions,
  Cast,
  ChevronRight,
  CircleAlert,
  Download,
  Ellipsis,
  ExternalLink,
  FastForward,
  HardDriveDownload,
  LoaderCircle,
  Keyboard,
  Lightbulb,
  RectangleHorizontal,
  SendHorizontal,
  Maximize2,
  Minimize2,
  Pause,
  PictureInPicture2,
  Play,
  Settings,
  SkipBack,
  SkipForward,
  Subtitles,
  Users,
  Volume2,
  VolumeX,
} from 'lucide-react'
import { prettyTime, type Show } from '../data/model.ts'
import { usePrefs, updatePrefs, notify } from '../data/store.ts'
import { episodeAt, type Pick } from './source.ts'
import { isMedia } from '../rules/engine.ts'
import { usePlayback, move, type Playback, type VideoRef } from './playback.ts'
import { usePreviewCache } from './preview.ts'
import { Scrubber } from './scrub.tsx'
import { useInteraction } from './controls.ts'
import { type useCaptions, Overlays, TextDialog, sendNote } from './overlay.tsx'
import type { LiveNote, RoomSession } from './together.tsx'
import { Upscale } from './upscale.tsx'
import { PlayingOptions, External, DownloadDialog } from './actions.tsx'
import { confirmAction, Modal } from '../ui/shared.tsx'
import { SpeedControl, videoLevels } from '../ui/options.tsx'
function PlaybackFeedback({ info }: { info: ReturnType<typeof useInteraction>['info'] }) {
  if (typeof info === 'string') return <output className="hud">{info}</output>
  const rewind = 'seek' in info && info.seek < 0
  const label = 'rate' in info ? '播放倍速' : rewind ? '快退' : '快进'
  return (
    <output className="playback-feedback" aria-label={label} data-rewind={rewind} data-seek={'seek' in info}>
      <svg viewBox="0 0 42 22" aria-hidden="true">
        {[0, 13, 26].map(x => (
          <path key={x} transform={`translate(${x} 0)`} d="M0 1h7l9 10-9 10H0l9-10Z" />
        ))}
      </svg>
      <strong>
        {'rate' in info ? info.rate : Math.abs(info.seek)}
        <small>{'rate' in info ? '×' : '秒'}</small>
      </strong>
    </output>
  )
}

type StageProps = {
  video: VideoRef
  tracks: ReturnType<typeof useCaptions>
  openEpisodes: () => void
  wide: boolean
  toggleWide: () => void
  lightsOff: boolean
  toggleLights: () => void
  show?: Show
  media?: Playback
  pick?: Pick
  prev?: () => void
  next?: () => void
  loading: string
  error: string
  reconnect: (relay?: boolean) => void
  select: () => void
  suggestion?: ReactNode
  children?: ReactNode
  session?: RoomSession
  echo: (note: LiveNote) => void
  room: () => void
  cast: () => void
}
export function Stage({
  tracks,
  openEpisodes,
  wide,
  toggleWide,
  lightsOff,
  toggleLights,
  video,
  show,
  media,
  pick,
  prev,
  next,
  loading,
  error,
  reconnect,
  select,
  suggestion,
  children,
  session,
  echo,
  room,
  cast,
}: StageProps) {
  const p = usePrefs()
  const s = usePlayback(video, media, next)
  const ui = useInteraction(video, show?.title || siteName, !!media, s.paused, next, prev)
  const [editing, edit] = useState(false)
  const hint = (key: Shortcut) => shortcutLabels[key] + ' (' + keyName(p.shortcuts[key]) + ')'
  const [dialog, showDialog] = useState('')
  const [until, timer] = useState(0)
  const pausedForEditor = useRef<string | null>(null)
  useEffect(() => {
    if (!until) return
    const timeout = window.setTimeout(
      () => {
        pausedForEditor.current = null
        video.current?.pause()
        timer(0)
        notify('定时播放结束')
      },
      Math.max(0, until - Date.now()),
    )
    return () => clearTimeout(timeout)
  }, [until, video])
  const close = () => showDialog('')
  useEffect(() => {
    const v = video.current
    if (!v || !media || session) {
      pausedForEditor.current = null
      return
    }
    // Only resume a pause we created. A room pause would also pause everyone else.
    if ((dialog === '弹幕' || editing) && p.pauseOnEdit) {
      if (!v.paused) {
        pausedForEditor.current = media.url
        v.pause()
      }
    } else if (pausedForEditor.current) {
      const same = pausedForEditor.current === media.url
      pausedForEditor.current = null
      if (same && !document.hidden && v.paused && v.readyState >= 2 && !v.ended)
        v.play().catch((e) => {
          if (e.name !== 'AbortError') notify(e.message)
        })
    }
  }, [dialog, editing, video, p.pauseOnEdit, session, media])
  const poster = show?.cover
  const title = media?.entry.label || ''
  const active = media && !error
  const source = pick?.channel.rule
  const sourcePage = pick && (source || pick.channel.page) ? episodeAt(pick)?.url : undefined
  const switchSource = async () => {
    if (ui.full) await ui.fullscreen()
    select()
  }
  const previewMedia = p.seekPreview ? media : undefined
  const previewCache = usePreviewCache(video, previewMedia, p.lowMemory)
  const [previewing, preview] = useState(false)
  const [choosing, setChoosing] = useState(false)
  const visible = choosing || ui.show || !!dialog || previewing
  const nextButton = (
    <button aria-label="下一集" title={hint('next')} className="icon next-episode" disabled={!next} onClick={next}>
      <SkipForward fill="currentColor" />
    </button>
  )
  const relay =
    canRelay &&
    !!pick &&
    !pick.channel.files &&
    !pick.channel.cached &&
    (!cloud || !!media?.direct || pick.relay)
  const [slow, setSlow] = useState(false)
  useEffect(() => {
    setSlow(false)
    if (!cloud || !s.busy || media?.via !== '直连' || error) return
    const timer = window.setTimeout(() => setSlow(true), 4000)
    return () => window.clearTimeout(timer)
  }, [media, s.busy, error])
  useEffect(() => {
    if (!media) {
      close()
      edit(false)
      preview(false)
    }
  }, [media])
  const toggleDanmaku = () => {
    if (!tracks.dots.length && !p.danmakuAuto && !p.danmaku) showDialog('弹幕')
    else ui.action('danmaku')
  }
  const danmakuTool = { label: '弹幕', Icon: Subtitles, run: () => showDialog('弹幕') }
  const tools = [
    { label: '字幕', Icon: Captions, run: () => showDialog('字幕') },
    ...(!hosted ? [{ label: '一起看', Icon: Users, run: room }] : []),
    { label: '快捷键', desktop: true, Icon: Keyboard, run: () => showDialog('快捷键') },
    { label: '投屏', Icon: Cast, run: cast },
    { label: '画中画', Icon: PictureInPicture2, run: () => ui.action('pip') },
    ...(media?.via === '离线缓存'
      ? [
          {
            label: '缓存列表',
            Icon: HardDriveDownload,
            run: () => {
              location.hash = '#/downloads'
            },
          },
        ]
      : [{ label: '缓存', Icon: Download, run: () => showDialog('离线缓存') }]),
    ...(media?.direct && p.showExternal
      ? [{ label: '外部播放', Icon: ExternalLink, run: () => showDialog('外部播放') }]
      : []),
  ]
  const retryRelay = async () => {
    if (cloud && !pick?.relay && !await confirmAction('视频将经过你的服务器，播放会消耗服务器流量。切换到中转？', '切换到中转'))
      return
    reconnect(!pick?.relay)
  }
  return (
    <>
      {lightsOff && <button className="restore-light" onClick={toggleLights}><Lightbulb size={16} />开灯</button>}
      <div
        ref={ui.stage}
        className={'stage' + (ui.full ? ' theater' : '') + (visible ? ' visible' : '')}
        style={{ '--fit': p.fit, '--light': ui.brightness } as React.CSSProperties}
        onMouseMove={() => ui.controls()}
      >
        <video
          key={media?.attempt}
          ref={video}
          playsInline
          preload={(media?.autoplay ?? p.autoplay) ? 'auto' : 'metadata'}
          aria-label={show?.title || '视频'}
          poster={poster}
        />
        <Upscale key={'scale-' + media?.attempt} video={video} src={media?.url || ''} />
        <Overlays
          key={'text-' + media?.attempt}
          video={video}
          captions={tracks.captions}
          dots={tracks.visibleDots}
        />
        {!media && !error && !loading && (
          <div className="stage-idle">
            {poster && <img src={poster} alt="" />}
            <button onClick={select} aria-label="选择播放来源">
              <Play fill="currentColor" />
              <span>{show ? '选择视频源' : '打开视频'}</span>
            </button>
          </div>
        )}
        {!!(loading || s.busy) && !error && (
          <div className="stage-busy" role="status">
            <LoaderCircle className="spin" />
            {loading || (s.time ? '正在缓冲' : '正在加载视频')}
            {slow && media?.order && <span>连接较慢，超时后将自动尝试其他线路</span>}
            {slow && !media?.order && relay && !pick?.relay && (
              <>
                <span>直连仍在缓冲，可继续等待或切换连接</span>
                <button className="link" onClick={retryRelay}>
                  服务器中转
                </button>
              </>
            )}
          </div>
        )}
        {error && (
          <div className="stage-error" role="alert">
            <CircleAlert />
            {source && pick && (
              <strong>
                {source.name} · {pick.channel.roads[pick.road]?.name}
              </strong>
            )}
            <p>{error}</p>
            <div className="row">
              {suggestion}
              <button onClick={() => reconnect()}>重试</button>
              {relay && (
                <button className="link" onClick={retryRelay}>
                  {pick?.relay ? '改用直连' : cloud ? '服务器中转' : '尝试中转'}
                </button>
              )}
              <button onClick={switchSource}>换源</button>
              {sourcePage?.startsWith('https://') && !isMedia(sourcePage) && (
                <a className="link" href={sourcePage} target="_blank" rel="noopener noreferrer">
                  打开来源页 <ExternalLink size={14} />
                </a>
              )}
            </div>
          </div>
        )}
        {active && (
          <>
            <div className="gesture-pad" {...ui.gestures} />
            {p.debug && (
              <div className="debug">
                {s.dimensions} · {media.via} · {s.rate}× ·{' '}
                {p.resolution === 'off' ? '原画' : 'Anime4K ' + p.resolution}
              </div>
            )}
            {ui.info && <PlaybackFeedback info={ui.info} />}
            {visible && (
              <>
                <div className="stage-top">
                  <span>
                    {show?.title}　{title}
                  </span>
                  {!ui.full && <button className="open-episodes" aria-label="打开选集面板" onClick={openEpisodes}>选集</button>}
                  <button className="icon" aria-label="播放器菜单" onClick={() => showDialog('更多')}>
                    <Ellipsis />
                  </button>
                </div>
                {!s.busy && (
                  <div className="transport">
                    <button aria-label="上一集" title={hint('previous')} className="icon" disabled={!prev} onClick={prev}>
                      <SkipBack fill="currentColor" />
                    </button>
                    <button
                      aria-label={s.paused ? '播放' : '暂停'}
                      className="center-play"
                      onClick={ui.toggle}
                    >
                      {s.paused ? <Play fill="currentColor" /> : <Pause fill="currentColor" />}
                    </button>
                    {nextButton}
                  </div>
                )}
                <div className="control-bar">
                  <Scrubber video={video} media={previewMedia} nativeHls={s.nativeHls}
                    cache={previewCache} lowMemory={p.lowMemory}
                    time={s.time} length={s.length}
                    preview={preview} density={p.heatBar ? tracks.visibleDots : undefined} offset={p.danmakuOffset}
                    buffer={s.buffer} controls={ui.controls} />
                  <div className="control-line">
                    <button
                      className="icon mini-play" title={hint('toggle')}
                      aria-label={s.paused ? '开始播放' : '暂停播放'}
                      onClick={ui.toggle}
                    >
                      {s.paused ? <Play fill="currentColor" /> : <Pause fill="currentColor" />}
                    </button>
                    {nextButton}
                    <button
                      className="icon"
                      title={hint('mute')}
                      aria-label={p.muted ? '解除静音' : '静音'}
                      onClick={() => ui.action('mute')}
                    >
                      {p.muted ? <VolumeX /> : <Volume2 />}
                    </button>
                    <input
                      className="volume-slider"
                      type="range"
                      aria-label="音量"
                      value={p.muted ? 0 : p.volume}
                      style={{ '--pos': (p.muted ? 0 : p.volume * 100) + '%' } as CSSProperties}
                      min="0"
                      max="1"
                      step=".01"
                      onChange={(e) => updatePrefs({ volume: +e.target.value, muted: false })}
                    />
                    <span className="clock">
                      {prettyTime(s.time)} <span>/ {prettyTime(s.length)}</span>
                    </span>
                    <button
                      aria-pressed={p.danmaku}
                      className={'bullet-btn ' + (p.danmaku ? 'active' : '')}
                      aria-label="弹幕开关"
                      title={hint('danmaku')}
                      onClick={toggleDanmaku}
                    >
                      弹
                    </button>
                    {s.qualities.length > 1 && (
                      <Picker quick="quality" label="切换画质" value={s.quality} onOpenChange={setChoosing}
                        options={videoLevels(s.qualities)} onChange={s.changeLevel} />
                    )}
                    <SpeedControl rate={s.rate} onOpenChange={setChoosing} />
                    <button className="icon" aria-label="播放设置" onClick={() => showDialog('播放设置')}>
                      <Settings />
                    </button>
                    {!ui.full && (
                      <button className="icon wide-toggle" onClick={toggleWide} aria-pressed={wide}
                        title={wide ? '退出宽屏' : '宽屏模式'} aria-label={wide ? '退出宽屏' : '宽屏模式'}>
                        <RectangleHorizontal />
                      </button>
                    )}
                    <button
                      className="icon"
                      title={hint('full')}
                      aria-label={ui.full ? '退出全屏' : '全屏'}
                      onClick={ui.fullscreen}
                    >
                      {ui.full ? <Minimize2 /> : <Maximize2 />}
                    </button>
                  </div>
                </div>
              </>
            )}
            {s.time < p.intro && p.intro < s.length && (
              <button className="skip-intro" onClick={() => move(video.current!, p.intro)}>
                <FastForward size={15} />
                跳过片头
              </button>
            )}
          </>
        )}
        {dialog === '快捷键' && (
          <Modal title="快捷键" close={close}>
            {(Object.keys(shortcutLabels) as Shortcut[]).map(key => (
              <div key={key} className="row space watch-key">
                {shortcutLabels[key]}<kbd>{keyName(p.shortcuts[key])}</kbd>
              </div>
            ))}
          </Modal>
        )}
        {dialog === '更多' && (
          <Modal title="更多" close={close}>
            <div className="choices">
              {[danmakuTool, ...tools].map(({ label, Icon, run }) => (
                <button
                  key={label}
                  onClick={() => {
                    close()
                    run()
                  }}
                >
                  <span className="row">
                    <Icon size={18} />
                    {label}
                  </span>
                  <ChevronRight size={16} />
                </button>
              ))}
            </div>
          </Modal>
        )}
        {dialog === '播放设置' && media && (
          <PlayingOptions
            until={until}
            timer={timer}
            video={video}
            media={media}
            playback={s}
            heatHint={tracks.visibleDots.length ? `根据筛选后的 ${tracks.visibleDots.length} 条弹幕显示密度`
              : tracks.dots.length ? '弹幕已全部过滤，请检查弹幕显示设置'
              : !p.danmakuAuto ? '暂无弹幕，可在弹幕设置中开启自动匹配或手动选集'
              : tracks.status || '暂无弹幕，匹配后显示密度'}
            close={close}
          />
        )}
        {(dialog === '字幕' || dialog === '弹幕') && (
          <TextDialog
            title={show?.title || ''}
            kind={dialog}
            close={close}
            tracks={tracks}
            session={session}
            echo={echo}
          />
        )}
        {dialog === '离线缓存' && media && pick && (
          <DownloadDialog
            tracks={tracks}
            media={media}
            pick={pick}
            height={s.qualities[s.quality]}
            close={close}
          />
        )}
        {dialog === '外部播放' && media?.direct && <External media={media} close={close} />}
        {children}
      </div>
      {media && (
        <div className="media-toolbar">
          <div className="row dan-bar">
            <button className="dan-switch" aria-pressed={p.danmaku} aria-label="显示弹幕"
              onClick={toggleDanmaku} title={hint('danmaku')}>弹</button>
            <button className="dan-options" title="弹幕设置" onClick={() => showDialog('弹幕')}>
              <Settings size={17} />弹幕{tracks.dots.length ? ' ' + tracks.dots.length : ''}
            </button>
            <form className="dan-compose" key={media.attempt} onSubmit={e => {
              e.preventDefault()
              const input = e.currentTarget.querySelector('input')!
              if (sendNote(input.value.trim(), echo)) {
                input.value = ''
                input.blur()
              }
            }}>
              <input aria-label="写一条仅自己可见的弹幕" placeholder="发条弹幕，仅自己可见" maxLength={100}
                onFocus={() => edit(true)} onBlur={() => edit(false)} required />
              <button title="仅自己可见" aria-label="发送仅自己可见的弹幕"><SendHorizontal size={16} /><span>发送</span></button>
            </form>
          </div>
          <div className="playback-tools">
            <button
              className="via"
              disabled={!relay}
              title={relay ? '切换连接方式' : ''}
              onClick={async () => {
                if (
                  cloud ||
                  pick?.relay ||
                  await confirmAction('中转会让整段视频经过本机服务，可能增加带宽消耗。切换到中转？', '切换到中转')
                )
                  retryRelay()
              }}
            >
              {media.via}
              {relay && <ChevronRight size={14} />}
            </button>
            <button className="subtle light-toggle" onClick={toggleLights} aria-pressed={lightsOff}>
              <Lightbulb size={18} />{lightsOff ? '开灯' : '关灯'}
            </button>
            {tools.map(({ label, Icon, run, desktop }) => (
              <button className={desktop ? 'subtle desktop-tool' : 'subtle'} key={label} onClick={run}>
                <Icon size={18} />{label}
              </button>
            ))}
          </div>
        </div>
      )}
    </>
  )
}
