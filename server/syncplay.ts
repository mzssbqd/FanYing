import { connect, type Socket } from 'node:net'
import { connect as tls } from 'node:tls'
import { lookup } from 'node:dns/promises'
import { type PartyEvent, type Join, type Position, elapsed } from '../src/data/party.ts'
import { allowed, publicURL } from './network.ts'
import { ServiceError } from './metadata.ts'

export function parseEndpoint(endpoint: string) {
  const match = /^([a-zA-Z0-9.-]+):(\d{4,5})$/.exec(endpoint)
  if (!match || Number(match[2]) > 65535 || Number(match[2]) < 1024)
    throw new ServiceError('请输入域名与 Syncplay 端口')
  const host = publicURL('https://' + match[1]).hostname
  return { host, port: Number(match[2]) }
}
type Update = {
  ping?: { latencyCalculation?: number; clientLatencyCalculation?: number }
  ignoringOnTheFly?: { server?: number; client?: number }
  playstate?: { paused: boolean; position: number; doSeek?: boolean; setBy?: string }
}
type Packet = {
  Hello?: { username: string; room?: { name: string } }
  State?: Update
  List?: Record<string, object>
  Set?: {
    user?: Record<string, { file?: { name?: string }; room?: { name: string }; event?: { left?: boolean } }>
  }
  Chat?: { username: string; message: string }
  Error?: { message?: string }
}
// Only an episode number is shared, never the media URL or local filename.
export function syncplayPeer(
  join: Join,
  emit: (event: PartyEvent) => void,
  send: (packet: unknown) => void,
) {
  let joined = false
  let name = join.name,
    position = { ...join.position },
    at = Date.now(),
    ack = 0,
    ping: Update['ping']
  const members = new Set<string>()
  function sendFile() {
    send({
      Set: { file: { name: 'Kazumi EP ' + (position.episode + 1), duration: position.duration, size: 0 } },
    })
  }
  function state(changed = false, server?: number) {
    if (changed) ack++
    const now = Date.now() / 1000
    const clientRtt = ping?.clientLatencyCalculation ? Math.max(0, now - ping.clientLatencyCalculation) : 0
    send({
      State: {
        ping: { clientRtt, clientLatencyCalculation: now, latencyCalculation: ping?.latencyCalculation },
        ...(ack || server ? { ignoringOnTheFly: { client: ack || undefined, server } } : {}),
        playstate: {
          position: elapsed(position, at).time,
          paused: position.paused,
          doSeek: changed,
          setBy: name,
        },
      },
    })
  }
  function receive(packet: Packet) {
    if (packet.Error) throw Error('Syncplay 拒绝连接')
    if (packet.Hello) {
      if (packet.Hello.room?.name !== join.room) throw Error('房间不匹配')
      name = packet.Hello.username
      joined = true
      emit({ kind: 'joined', name, room: join.room })
      members.add(name)
      send({ Set: { ready: { isReady: true, manuallyInitiated: false } } })
      sendFile()
      send({ List: null })
    }
    if (!joined) return
    if (packet.List) {
      members.clear()
      for (const who of Object.keys(packet.List[join.room] || {})) members.add(who)
      members.add(name)
    }
    if (packet.Set?.user) {
      for (const [who, change] of Object.entries(packet.Set.user)) {
        if (change.event?.left || (change.room && change.room.name !== join.room)) {
          members.delete(who)
          continue
        }
        if (change.room?.name === join.room) members.add(who)
        const number = /^Kazumi EP (\d{1,6})$/.exec(change.file?.name || '')
        if (number && members.has(who) && who !== name && Number(number[1]) > 0)
          position = { ...position, episode: Number(number[1]) - 1 }
      }
    }
    if (packet.Set?.user || packet.List) emit({ kind: 'members', names: [...members].slice(0, 150) })
    if (packet.Chat?.message)
      emit({
        kind: 'chat',
        name: String(packet.Chat.username),
        text: String(packet.Chat.message).slice(0, 500),
      })
    if (packet.State) {
      const { playstate: next, ignoringOnTheFly: correction } = packet.State
      ping = packet.State.ping
      if (correction?.server || correction?.client === ack) ack = 0
      if (!ack && next && Number.isFinite(next.position) && next.position >= 0) {
        const latency = ping?.clientLatencyCalculation
          ? Math.min(1, Math.max(0, Date.now() / 1000 - ping.clientLatencyCalculation) / 2)
          : 0
        position = {
          ...position,
          time: next.position + (next.paused ? 0 : latency),
          paused: !!next.paused,
          rate: 1,
        }
        at = Date.now()
        emit({ kind: 'state', position, name: next.setBy || '' })
      }
      state(false, correction?.server)
    }
  }

  return {
    receive,
    hello() {
      send({
        Hello: {
          username: name,
          room: { name: join.room },
          version: '1.7.0',
          features: {
            chat: true,
            featureList: true,
            readiness: true,
            managedRooms: false,
            sharedPlaylists: false,
          },
        },
      })
    },
    chat: (text: string) => {
      if (joined) send({ Chat: text })
    },
    update: (p: Position) => {
      if (!joined) return
      const change = p.episode !== position.episode
      position = { ...p, rate: 1 }
      at = Date.now()
      if (change) sendFile()
      state(true)
    },
  }
}

// Newline-delimited JSON with a STARTTLS exchange before Hello.
export function syncplay(join: Join, emit: (event: PartyEvent) => void, abort: (error: string) => void) {
  const { host, port } = parseEndpoint(join.endpoint!)
  let socket: Socket | undefined,
    closed = false
  function send(value: unknown) {
    if (!closed && socket?.writable) socket.write(JSON.stringify(value) + '\r\n')
  }
  const peer = syncplayPeer(join, emit, send)
  function close() {
    closed = true
    socket?.destroy()
  }
  function fail(reason: string) {
    if (closed) return
    close()
    abort(reason)
  }
  function guard(s: Socket) {
    s.setTimeout(20000, () => fail('Syncplay 连接超时'))
    s.on('error', () => fail('无法连接 Syncplay 或证书无效'))
    s.once('close', () => fail('Syncplay 已断开'))
  }
  async function start() {
    const { address } = await lookup(host, { family: 4 })
    if (!(await allowed(address))) throw Error('仅允许连接公网 Syncplay 服务')
    if (closed) return
    const plain = connect({ host: address, port }, () => send({ TLS: { startTLS: 'send' } }))
    socket = plain
    guard(plain)
    let handshake = ''
    const read = (bytes: Buffer) => {
      handshake += bytes.toString('utf8')
      if (handshake.length > 2048) return fail('无效的 Syncplay 握手')
      if (!handshake.includes('\n')) return
      try {
        if (String(JSON.parse(handshake).TLS?.startTLS) !== 'true') return fail('服务器拒绝加密连接')
        plain.removeListener('data', read)
        const secure = tls({ socket: plain, servername: host, rejectUnauthorized: true }, () => {
          peer.hello()
        })
        socket = secure
        guard(secure)
        secure.setEncoding('utf8')
        let buffer = ''
        secure.on('data', (chunk: string) => {
          buffer += chunk
          if (buffer.length > 1024 * 1024) return fail('Syncplay 响应过大')
          const lines = buffer.split('\n')
          buffer = lines.pop()!
          try {
            for (const line of lines) if (line.trim()) peer.receive(JSON.parse(line))
          } catch {
            fail('Syncplay 消息无效或连接被拒绝')
          }
        })
      } catch {
        fail('与 Syncplay 协商加密连接失败')
      }
    }
    plain.on('data', read)
  }
  void start().catch(() => fail('无法解析 Syncplay 公网服务器'))
  return { close, chat: peer.chat, update: peer.update }
}
