import { hosted } from '../data/prefs.ts'
import { useState } from 'react'
import { Airplay, Cast, Pause, Play, Square, Timer, ChevronRight } from 'lucide-react'
import { request, message } from '../data/request.ts'
import { Modal, Load } from '../ui/shared.tsx'
import type { VideoRef } from './playback.ts'
import type { Media } from './source.ts'

type TV = { id: string; name: string }
export function Casting({
  open,
  close,
  media,
  video,
}: {
  open: boolean
  close: () => void
  media?: Media
  video: VideoRef
}) {
  const [list, found] = useState<TV[]>(),
    [current, select] = useState<TV>()
  const [busy, wait] = useState(false),
    [notice, report] = useState('')
  if (!open) return null
  const v = video.current
  async function airplay() {
    try {
      if (v?.webkitShowPlaybackTargetPicker) v.webkitShowPlaybackTargetPicker()
      else if (v?.remote) await v.remote.prompt()
      else throw Error('此浏览器未提供无线播放接口')
    } catch (e) {
      if ((e as DOMException).name !== 'NotAllowedError') report(message(e))
    }
  }
  async function control(op: string, device = current) {
    wait(true)
    report('')
    try {
      const data = await request<{ list: TV[] }>('cast', {
        op,
        id: device?.id,
        ...(op === 'seek' && { time: v?.currentTime }),
        ...(op === 'start' && { url: media?.direct }),
      })
      if (op === 'discover') found(data.list)
      else if (op === 'stop') select(undefined)
      else if (op === 'start') {
        v?.pause()
        select(device)
        report('已将直连地址发送至 ' + device?.name)
      } else report('已发送控制指令')
    } catch (e) {
      report(message(e))
    } finally {
      wait(false)
    }
  }
  return (
    <Modal title="无线投屏" close={close}>
      {(v?.webkitShowPlaybackTargetPicker || v?.remote) && (
        <button className="btn secondary" onClick={airplay}>
          <Airplay />
          {v.webkitShowPlaybackTargetPicker ? 'AirPlay' : '系统投屏'}
        </button>
      )}
      {hosted ? (
        <p className="hint">
          {v?.webkitShowPlaybackTargetPicker || v?.remote
            ? '请从系统投屏菜单选择接收设备。'
            : '当前浏览器不支持系统投屏，可以使用支持 AirPlay 或远程播放的浏览器。'}
        </p>
      ) : (
        <>
          <p className="hint">
            DLNA 需要电视和运行本机服务的电脑在同一局域网。选中设备后会将直连网址交给电视播放。
          </p>
          {current && (
            <>
              <h3>已选 · {current.name}</h3>
              <div className="choices">
                <button disabled={busy} onClick={() => control('play')}>
                  继续播放
                  <Play size={16} />
                </button>
                <button disabled={busy} onClick={() => control('pause')}>
                  暂停电视
                  <Pause size={16} />
                </button>
                <button disabled={busy} onClick={() => control('seek')}>
                  定位到本机进度
                  <Timer size={16} />
                </button>
                <button disabled={busy} onClick={() => control('stop')}>
                  停止投屏
                  <Square size={16} />
                </button>
              </div>
            </>
          )}
          {media?.direct ? (
            <>
              <button className="btn secondary" disabled={busy} onClick={() => control('discover')}>
                <Cast />
                {list ? '重新搜索' : '搜索 DLNA 设备'}
              </button>
              <div className="choices">
                {list?.map((device) => (
                  <button key={device.id} disabled={busy} onClick={() => control('start', device)}>
                    {device.name}
                    <ChevronRight size={18} />
                  </button>
                ))}
              </div>
              {list && !list.length && !busy && (
                <p className="hint">没有发现可用电视，请确认设备的媒体接收功能已开启。</p>
              )}
            </>
          ) : (
            <p className="hint">本地文件和离线缓存无法交给电视直接获取。可尝试浏览器提供的系统投屏。</p>
          )}
        </>
      )}
      <Load loading={busy} />
      <p className="hint" role="status">
        {notice}
      </p>
    </Modal>
  )
}
