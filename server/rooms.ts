import type { Server, IncomingMessage } from 'node:http'
import { WebSocket, WebSocketServer } from 'ws'
import {
  type PartyEvent,
  type PartyCommand,
  type Join,
  type Position,
  validPosition,
  elapsed,
} from '../src/data/party.ts'
import { syncplay } from './syncplay.ts'

type Member = { name: string; send: (e: PartyEvent) => void }
type Room = { people: Set<Member>; position: Position; at: number; by: string }
type Session = { close: () => void; chat: (text: string) => void; update: (p: Position) => void }
function join(rooms: Map<string, Room>, data: Join, send: Member['send']): Session {
  const { room, name } = data
  const existing = rooms.get(room)
  const group = existing || { people: new Set<Member>(), position: data.position, by: name, at: Date.now() }
  if (group.people.size >= 24) throw Error('房间已满')
  if ([...group.people].some((p) => p.name === name)) throw Error('昵称已被使用')
  const me = { name, send }
  group.people.add(me)
  rooms.set(room, group)
  const members = () =>
    group.people.forEach((person) =>
      person.send({ kind: 'members', names: [...group.people].map((p) => p.name) }),
    )
  send({ kind: 'joined', room, name })
  members()
  if (existing) send({ kind: 'state', position: elapsed(group.position, group.at), name: group.by })
  return {
    close: () => {
      group.people.delete(me)
      members()
      if (!group.people.size) rooms.delete(room)
    },
    chat: (text) => group.people.forEach((p) => p.send({ kind: 'chat', text, name })),
    update: (position) => {
      group.position = position
      group.at = Date.now()
      group.by = name
      for (const p of group.people) if (p !== me) p.send({ kind: 'state', position, name })
    },
  }
}
export function attachRooms(server: Server, allow: (req: IncomingMessage) => boolean) {
  const ws = new WebSocketServer({ noServer: true, maxPayload: 8192 })
  const rooms = new Map<string, Room>()
  server.on('upgrade', (req, sock, head) => {
    if (req.url !== '/together' || !allow(req)) {
      sock.destroy()
      return
    }
    ws.handleUpgrade(req, sock, head, (client) => ws.emit('connection', client, req))
  })
  ws.on('connection', (client) => {
    let session: Session | undefined
    const emit = (value: PartyEvent) => {
      if (client.readyState === WebSocket.OPEN) client.send(JSON.stringify(value))
    }
    function fail(text: string) {
      emit({ kind: 'error', text })
      client.close()
    }
    const timer = setTimeout(() => fail('加入超时'), 12000)
    client.on('message', (chunk) => {
      try {
        const data = JSON.parse(chunk.toString()) as PartyCommand
        if (
          data.kind === 'join' &&
          !session &&
          validPosition(data.position) &&
          typeof data.room === 'string' &&
          typeof data.name === 'string'
        ) {
          if (
            !data.room.trim() ||
            !data.name.trim() ||
            data.room.length > 64 ||
            data.name.length > 32 ||
            /[\u0000-\u001f]/.test(data.name + data.room)
          )
            throw Error('昵称或房间名无效')
          clearTimeout(timer)
          session = data.endpoint ? syncplay(data, emit, fail) : join(rooms, data, emit)
        } else if (
          data.kind === 'chat' &&
          session &&
          typeof data.text === 'string' &&
          data.text.length <= 500 &&
          data.text.trim()
        )
          session.chat(data.text.trim())
        else if (data.kind === 'state' && session && validPosition(data.position))
          session.update(data.position)
        else fail('房间消息无效')
      } catch (e) {
        fail(e instanceof Error && !(e instanceof SyntaxError) ? e.message : '消息格式错误')
      }
    })
    client.on('error', () => client.terminate())
    client.once('close', () => {
      clearTimeout(timer)
      session?.close()
    })
  })
  return ws
}
