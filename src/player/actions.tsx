import { Picker } from '../ui/picker.tsx'
import { useState } from 'react'
import {
  ArrowUpRight,
  Check,
  Copy,
  Download,
  HardDriveDownload,
  PictureInPicture2,
  Camera,
  MonitorPlay,
} from 'lucide-react'
import { notify, usePrefs, updatePrefs } from '../data/store.ts'
import { message } from '../data/request.ts'
import { Modal } from '../ui/shared.tsx'
import { VideoOptions, Flag, Option, videoLevels } from '../ui/options.tsx'
import { type Media, type Pick, prepareMedia } from './source.ts'
import { queue, type SavedTracks } from './archive.ts'
import { screenShot, pip, type VideoRef, type usePlayback } from './playback.ts'

export function DownloadDialog({
  media,
  close,
  pick,
  height,
  tracks,
}: {
  tracks: SavedTracks
  media: Media
  close: () => void
  pick: Pick
  height?: number
}) {
  const [include, setInclude] = useState(true)
  const hasText = !!(tracks.captions.length || tracks.dots.length)
  const [chosen, set] = useState([pick.episode]),
    [running, busy] = useState(false),
    [error, warn] = useState('')
  const list = pick.channel.roads[pick.road].episodes
  async function save() {
    const ac = new AbortController()
    busy(true)
    warn('')
    const failures: string[] = []
    for (const i of chosen) {
      try {
        const item =
          pick.episode === i ? media : await prepareMedia(media.show, { ...pick, episode: i }, ac.signal)
        const saved =
          include && hasText && item === media
            ? { dots: tracks.dots, captions: tracks.captions, name: tracks.name }
            : undefined
        queue({ ...item, height, tracks: saved })
        if (item !== media && item.file) URL.revokeObjectURL(item.url)
      } catch (e) {
        failures.push(list[i].label + ' · ' + message(e))
      }
    }
    busy(false)
    if (failures.length) warn(failures.join('\n'))
    else close()
  }
  return (
    <Modal
      title="离线缓存"
      close={() => {
        if (!running) close()
      }}
    >
      <p className="hint">
        仅保存有权下载的内容。保存在当前浏览器，关闭页面将中止下载。
        {media.via === '中转' ? '视频数据将经过中转服务。' : ''}
        {media.hls ? '不支持直播或加密流。' : ''}
      </p>
      {list.length > 1 && (
        <>
          <div className="row space">
            <b>选择剧集</b>
            <button
              className="link"
              onClick={() => set(chosen.length === list.length ? [] : list.map((_, i) => i))}
            >
              {chosen.length === list.length ? '取消全部' : '全选'}
            </button>
          </div>
          <div className="chapter-list save-list">
            {list.map(({ label }, i) => (
              <button
                key={i}
                aria-pressed={chosen.includes(i)}
                disabled={running}
                onClick={() => set(chosen.includes(i) ? chosen.filter((t) => t !== i) : [...chosen, i])}
              >
                {chosen.includes(i) && <Check size={13} />}
                {label}
              </button>
            ))}
          </div>
        </>
      )}
      {hasText && chosen.includes(pick.episode) && (
        <Option
          label="一并保存本集字幕和弹幕"
          hint={[
            tracks.captions.length ? '字幕 ' + tracks.captions.length + ' 条' : '',
            tracks.dots.length ? '弹幕 ' + tracks.dots.length + ' 条' : '',
          ]
            .filter(Boolean)
            .join(' · ')}
        >
          <input
            type="checkbox"
            role="switch"
            checked={include}
            disabled={running}
            onChange={(e) => setInclude(e.target.checked)}
          />
        </Option>
      )}
      {error && (
        <p className="hint" role="alert">
          {error}
        </p>
      )}
      <div className="row space">
        <button className="btn primary" disabled={running || !chosen.length} onClick={save}>
          <HardDriveDownload />
          {running ? '正在解析' : '缓存 ' + chosen.length + ' 集'}
        </button>
        <a href="#/downloads" className="subtle">
          查看队列
          <ArrowUpRight size={17} />
        </a>
      </div>
      {!media.hls && media.direct && (
        <div className="choices">
          <a
            className="row"
            href={media.url}
            target="_blank"
            rel="noreferrer"
            download={media.show.title + '-' + media.entry.label + '.mp4'}
          >
            <Download size={17} />
            在浏览器中打开或另存文件
          </a>
        </div>
      )}
    </Modal>
  )
}
export function PlayingOptions({
  video,
  playback,
  heatHint,
  media,
  close,
  until,
  timer,
}: {
  until: number
  timer: (n: number) => void
  video: VideoRef
  playback: ReturnType<typeof usePlayback>
  heatHint: string
  media: Media
  close: () => void
}) {
  const p = usePrefs()
  const {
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
  } = playback
  const stats = video.current?.getVideoPlaybackQuality?.()
  const native = video.current?.webkitEnterFullscreen
  return (
    <Modal title="播放设置" close={close}>
      <p className="hint">
        {[
          media.hls ? 'HLS' : media.file?.type || '视频',
          playback.dimensions,
          media.via,
          nativeHls ? '原生画质切换' : '',
        ]
          .filter(Boolean)
          .join(' · ')}
      </p>
      <div className="row play-quick">
        <button className="subtle" onClick={() => screenShot(video.current!, media.show.title)}>
          <Camera size={18} />
          截图
        </button>
        <button
          className="subtle"
          onClick={() => {
            close()
            void pip(video.current!)
          }}
        >
          <PictureInPicture2 size={18} />
          画中画
        </button>
        {native && (
          <button
            className="subtle"
            onClick={() => {
              close()
              video.current?.webkitEnterFullscreen?.()
            }}
          >
            <MonitorPlay size={18} />
            系统全屏
          </button>
        )}
      </div>
      {qualities.length > 1 && (
        <Option label="画质">
          <Picker label="画质" value={quality} options={videoLevels(qualities)} onChange={changeLevel} />
        </Option>
      )}
      {!!tracks.length && (
        <Option label="音轨">
          <Picker label="音轨" value={track} options={tracks.map((n, i) => [i, n])} onChange={changeTrack} />
        </Option>
      )}
      {!!subtitles.length && (
        <Option label="内嵌字幕">
          <Picker label="内嵌字幕" value={subtitle} onChange={changeSub}
            options={[[-1, '关闭'], ...subtitles.map((n, i) => [i, n] as const)]} />
        </Option>
      )}
      <Option
        label="定时暂停"
        hint={
          until ? '将在 ' + new Date(until).toLocaleTimeString() + ' 暂停，换集仍有效' : '离开播放页后取消'
        }
      >
        <Picker label="定时暂停" value={until ? 'active' : 'off'}
          onChange={value => timer(value === 'off' ? 0 : Date.now() + Number(value) * 60000)}
          options={[
            ['off', '关闭'],
            ...(until ? [['active', '计时中'] as const] : []),
            ...[5, 10, 15, 20, 25, 30, 45, 60, 90, 120].map(n => [String(n), n + ' 分钟'] as const),
          ]} />
      </Option>
      <VideoOptions heatHint={p.heatBar ? heatHint : undefined} />
      <Flag label="调试信息" name="debug" />
      {p.debug && stats && (
        <p className="hint">
          已解码 {stats.totalVideoFrames} 帧，丢帧 {stats.droppedVideoFrames}。
        </p>
      )}
      <button
        className="link quick-reset"
        onClick={() => updatePrefs({ speed: 1, fit: 'contain', resolution: 'off', intro: 0, outro: 0 })}
      >
        恢复原速、原画与完整片头片尾
      </button>
    </Modal>
  )
}
export function External({ media, close }: { media: Media; close: () => void }) {
  const url = media.direct!
  const [copied, set] = useState(false)
  const encoded = encodeURIComponent(url)
  const links = [
    ['IINA', 'iina://weblink?url=' + encoded],
    ['VLC', 'vlc://' + url],
    ['Infuse', 'infuse://x-callback-url/play?url=' + encoded],
    ['PotPlayer', 'potplayer://' + url],
  ]
  async function copy() {
    try {
      await navigator.clipboard.writeText(url)
      set(true)
    } catch (e) {
      notify(message(e))
    }
  }
  return (
    <Modal title="外部播放" close={close}>
      <p className="hint">
        仅向选定的播放器传递直连地址，需要已安装对应应用。需要特定来源请求头的视频可能无法在外部打开。
      </p>
      <div className="choices">
        {links.map(([name, link]) => (
          <a className="row space" key={name} href={link}>
            {name}
            <ArrowUpRight size={18} />
          </a>
        ))}
        <a href={url} target="_blank" rel="noreferrer" className="row space">
          浏览器新窗口
          <ArrowUpRight size={18} />
        </a>
        <button onClick={copy}>
          {copied ? '地址已复制' : '复制播放地址'}
          {copied ? <Check size={18} /> : <Copy size={18} />}
        </button>
      </div>
    </Modal>
  )
}
