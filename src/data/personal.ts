export const avatars = ['cat', 'rabbit', 'bird', 'ghost', 'orbit', 'fish'] as const
export type Personal = { nickname: string; bio: string; avatar: string }
export const emptyPersonal: Personal = { nickname: '', bio: '', avatar: 'cat' }

// The editor re-encodes a local image as a small JPEG. A profile must never load
// third-party URLs or executable image formats from another device.
export function validPersonal(value: unknown): value is Personal {
  if (!value || typeof value !== 'object' || Object.keys(value).length !== 3) return false
  const { nickname, bio, avatar } = value as Personal
  const line = (s: string, limit: number) => typeof s === 'string' && s.length <= limit &&
    s === s.trim() && !/[\x00-\x1f\x7f]/.test(s)
  return line(nickname, 24) && line(bio, 120) && typeof avatar === 'string' &&
    (avatars.some(id => avatar === id) ||
      (avatar.length <= 64 * 1024 && /^data:image\/jpeg;base64,\/9j\/[A-Za-z0-9+/]+={0,2}$/.test(avatar)))
}
