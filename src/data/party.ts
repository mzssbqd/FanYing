export type Position = { time: number; paused: boolean; rate: number; episode: number; duration: number }
export type Join = { kind: 'join'; room: string; name: string; endpoint?: string; position: Position }
export type PartyCommand = Join | { kind: 'chat'; text: string } | { kind: 'state'; position: Position }
export type PartyEvent =
  | { kind: 'joined'; name: string; room: string }
  | { kind: 'members'; names: string[] }
  | { kind: 'chat'; text: string; name: string }
  | { kind: 'state'; position: Position; name: string }
  | { kind: 'error'; text: string }
export function validPosition(p: Position) {
  return (
    !!p &&
    typeof p.paused === 'boolean' &&
    Number.isFinite(p.time) &&
    p.time >= 0 &&
    Number.isFinite(p.duration) &&
    p.duration >= 0 &&
    Number.isFinite(p.rate) &&
    p.rate >= 0.25 &&
    p.rate <= 4 &&
    Number.isSafeInteger(p.episode) &&
    p.episode >= 0 &&
    p.episode < 1000000
  )
}
export function elapsed(p: Position, at: number, now = Date.now()) {
  const time = p.time + (p.paused ? 0 : Math.max(0, (now - at) / 1000) * p.rate)
  return { ...p, time: p.duration ? Math.min(p.duration, time) : time }
}
