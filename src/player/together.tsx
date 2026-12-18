import { Picker } from '../ui/picker.tsx'
import { useEffect, useRef, useState } from 'react'
import { LogOut, Send, Users } from 'lucide-react'
import { getPrefs, notify, updatePrefs } from '../data/store.ts'
import { type PartyCommand, type PartyEvent, type Position } from '../data/party.ts'
import { Modal, Tabs } from '../ui/shared.tsx'
import { move, play, type Playback, type VideoRef } from './playback.ts'

type Chat = Extract<PartyEvent, { kind: 'chat' }>
type Connection = Extract<PartyEvent, { kind: 'joined' }>
export type RoomSession = { room: string; post: (text: string) => boolean }
export type LiveNote = { text: string; name?: string }
type Props = {
  open: boolean
  close: () => void
  video: VideoRef
  media?: Playback
  goTo: (episode: number) => boolean
  onConnected: (room?: RoomSession) => void
  onChat: (message: LiveNote) => void
}
export function Together({ open, close, video, media, goTo, onConnected, onChat }: Props) {
  const [room, enter] = useState(''),
    [nick, rename] = useState(getPrefs().userName)
  const [endpoint, server] = useState(getPrefs().syncEndpoint),
    [mode, change] = useState('本机房间')
  const [joined, set] = useState<Connection>(),
    [messages, append] = useState<Chat[]>([]),
    [names, list] = useState<string[]>([])
  const [waiting, wait] = useState(false),
    [error, report] = useState(''),
    [input, edit] = useState('')
  const last = useRef<HTMLDivElement>(null)
  const socket = useRef<WebSocket | null>(null)
  const remote = useRef<Position | null>(null)
  const ignoreUntil = useRef(0)
  const latest = useRef({ media, goTo, open })
  latest.current = { media, goTo, open }
  const online = mode === 'Syncplay'
  function position(): Position {
    const v = video.current!
    return {
      time: v.currentTime,
      duration: Number.isFinite(v.duration) ? v.duration : 0,
      paused: v.paused,
      rate: online ? 1 : v.playbackRate,
      episode: latest.current.media?.order?.episode ?? latest.current.media?.entry.episode ?? 0,
    }
  }
  function send(data: PartyCommand) {
    if (socket.current?.readyState === WebSocket.OPEN) socket.current.send(JSON.stringify(data))
  }
  function apply(p: Position) {
    const v = video.current
    if (!v) return
    const current = latest.current.media
    if (!current || !v.readyState) {
      remote.current = p
      return
    }
    if (p.episode !== (current.order?.episode ?? current.entry.episode)) {
      if (!latest.current.goTo(p.episode)) {
        notify('当前线路缺少同伴选择的第 ' + (p.episode + 1) + ' 集')
        return
      }
      remote.current = p
      return
    }
    remote.current = null
    const adjust = Math.abs(v.currentTime - p.time) > (p.paused ? 0.18 : online ? 1.5 : 0.4)
    if (!adjust && v.paused === p.paused && v.playbackRate === p.rate) return
    ignoreUntil.current = performance.now() + 420
    if (adjust) move(v, p.time)
    if (v.playbackRate !== p.rate) v.playbackRate = p.rate
    if (v.paused !== p.paused) {
      if (p.paused) v.pause()
      else play(v)
    }
  }
  useEffect(() => {
    const v = video.current
    if (!joined || !v) return
    const publish = () => {
      if (
        !latest.current.media ||
        !v.readyState ||
        performance.now() < ignoreUntil.current ||
        remote.current
      )
        return
      send({ kind: 'state', position: position() })
    }
    const onLoad = () => {
      if (remote.current) apply(remote.current)
      else publish()
    }
    const events = ['seeked', 'play', 'pause', 'ratechange']
    events.forEach((k) => v.addEventListener(k, publish))
    v.addEventListener('loadeddata', onLoad)
    return () => {
      events.forEach((k) => v.removeEventListener(k, publish))
      v.removeEventListener('loadeddata', onLoad)
    }
  }, [joined, video, mode, media])
  useEffect(
    () => () => {
      const ws = socket.current
      socket.current = null
      ws?.close()
    },
    [],
  )
  useEffect(() => {
    if (last.current) last.current.scrollTop = last.current.scrollHeight
  }, [messages, open])
  function leave() {
    const ws = socket.current
    socket.current = null
    remote.current = null
    ws?.close()
    wait(false)
    set(undefined)
    onConnected()
    edit('')
    list([])
    append([])
  }
  function join() {
    if (!media || !video.current?.readyState) {
      report('请先准备好要同步播放的视频')
      return
    }
    if (!nick.trim() || !room.trim()) {
      report('请输入昵称与房间名')
      return
    }
    report('')
    wait(true)
    const ws = new WebSocket(
      (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/together',
    )
    socket.current = ws
    let problem = ''
    ws.onopen = () => {
      if (ws !== socket.current) return
      send({
        kind: 'join',
        name: nick.trim(),
        room: room.trim(),
        endpoint: online ? endpoint : undefined,
        position: position(),
      })
    }
    ws.onmessage = (e) => {
      if (ws !== socket.current) return
      const event = JSON.parse(e.data) as PartyEvent
      switch (event.kind) {
        case 'joined':
          set(event)
          wait(false)
          onConnected({
            room: event.room,
            post: (text) => {
              if (socket.current !== ws || ws.readyState !== WebSocket.OPEN) return false
              send({ kind: 'chat', text })
              return true
            },
          })
          if (!getPrefs().privateMode)
            updatePrefs({ userName: nick.trim(), ...(online && { syncEndpoint: endpoint }) })
          break
        case 'members':
          list(event.names)
          break
        case 'error':
          problem = event.text
          report(problem)
          break
        case 'chat':
          append((old) => [...old.slice(-149), event])
          if (!latest.current.open) {
            const prefs = getPrefs()
            const muted = prefs.muteWords
              .toLowerCase()
              .split(/\r?\n/)
              .map((s) => s.trim())
              .filter(Boolean)
            if (!muted.some((s) => event.text.toLowerCase().includes(s))) {
              if (prefs.danmaku) onChat({ name: event.name, text: event.text })
              else notify(event.name + ' · ' + event.text.slice(0, 65))
            }
          }
          break
        case 'state':
          apply(event.position)
          break
      }
    }
    ws.onerror = () => {
      problem = '无法连接本机房间服务'
    }
    ws.onclose = () => {
      if (socket.current !== ws) return
      leave()
      report(problem || '已与房间断开')
      if (!latest.current.open) notify(problem || '已与房间断开')
    }
  }
  if (!open) return null
  return (
    <Modal title={joined ? '一起看 · ' + joined.room : '一起看'} close={close}>
      {joined ? (
        <>
          <div className="row space party-names">
            <span>
              {names.length} 人　{names.join('、')}
            </span>
            <button className="subtle" onClick={leave}>
              <LogOut size={16} />
              离开
            </button>
          </div>
          <div className="party-log" ref={last} aria-live="polite">
            {!messages.length && (
              <p className="hint">已加入，播放、暂停和定位会同步给同伴。双方需要各自打开同一版本的视频。</p>
            )}
            {messages.map((v, i) => (
              <p key={i}>
                <b>{v.name}</b>　{v.text}
              </p>
            ))}
          </div>
          <form
            className="source-input row"
            onSubmit={(e) => {
              e.preventDefault()
              if (input.trim()) {
                send({ kind: 'chat', text: input.trim() })
                edit('')
              }
            }}
          >
            <input
              aria-label="房间消息"
              value={input}
              onChange={(e) => edit(e.target.value)}
              maxLength={500}
              placeholder="发一条消息"
            />
            <button className="icon" aria-label="发送" disabled={!input.trim()}>
              <Send size={18} />
            </button>
          </form>
        </>
      ) : (
        <>
          {!waiting && <Tabs values={['本机房间', 'Syncplay']} value={mode} change={change} />}
          <p className="hint">
            {online
              ? '将昵称、房间名、集号、播放状态和聊天内容发送给指定的 Syncplay 服务器。公开房间里的其他成员可见。请使用原速播放。'
              : '在此服务上用不同浏览器或标签页进入同名房间。只同步进度、集号、倍速和聊天内容，视频由各自设备播放。'}
          </p>
          <form
            onSubmit={(e) => {
              e.preventDefault()
              join()
            }}
          >
            <label className="form-field">
              昵称
              <input
                disabled={waiting}
                required
                maxLength={32}
                value={nick}
                onChange={(e) => rename(e.target.value)}
              />
            </label>
            <label className="form-field">
              房间名
              <input
                disabled={waiting}
                required
                maxLength={64}
                value={room}
                onChange={(e) => enter(e.target.value)}
              />
            </label>
            {online && (
              <label className="form-field">
                服务器 · 仅 TLS
                <input
                  disabled={waiting}
                  value={endpoint}
                  onChange={(e) => server(e.target.value)}
                  required
                  autoComplete="off"
                />
                </label>
            )}
            {online && (
              <label className="option">
                常用服务器
                <Picker label="常用服务器" value={endpoint} placeholder="自定义" disabled={waiting}
                  options={[8995, 8996, 8997, 8998, 8999].map(port => {
                    const host = 'syncplay.pl:' + port
                    return [host, host]
                  })} onChange={server} />
              </label>
            )}
            <p className="hint" role="alert">
              {error}
            </p>
            <div className="row space">
              <button className="btn primary" disabled={waiting}>
                <Users />
                {waiting ? '正在连接…' : '加入房间'}
              </button>
              {waiting && (
                <button type="button" className="subtle" onClick={leave}>
                  取消连接
                </button>
              )}
            </div>
          </form>
        </>
      )}
    </Modal>
  )
}
