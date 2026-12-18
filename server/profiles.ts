import { createHash, randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { lstat, mkdir, open, rename, unlink } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { blank, decodeSnapshot, type Snapshot } from '../src/data/sync.ts'
import { validPersonal, type Personal } from '../src/data/personal.ts'
import { ServiceError } from './metadata.ts'

const maxBackups = 5
const maxBytes = 8 * 1024 * 1024
type Version = { scope: string; revision: number; generation: number }
type Profile = Version & { personal?: Personal; data: Snapshot; backups: { at: number; data: Snapshot }[] }
type Result = Version & (
  | { unchanged: true }
  | { unchanged?: false; personal?: Personal; data: Snapshot; backups: number[] }
)

// Only the server-authenticated principal selects the file. A scope is a cache key, not a login.
export function profileScope(principal: string) {
  if (typeof principal !== 'string' || !principal.trim())
    throw new ServiceError('请先登录', 403)
  return createHash('sha256').update('fanying/profile/v1\0').update(principal).digest('hex')
}

function fields(value: unknown, allowed: string[]): asserts value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Object.keys(value).some((name) => !allowed.includes(name)))
    throw new ServiceError('资料字段无效')
}
const counter = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0

function checkSource(source: string) {
  const url = new URL(source, 'https://example.invalid/')
  if (url.username || url.password || url.hash ||
      [...url.searchParams.keys()].some((key) =>
        /^(?:access_token|token|password|passwd|key|api_key|auth|authorization|signature|sign|session|cookie)$/i.test(key)))
    throw new ServiceError('请勿在资料中保存私密链接')
}

// decodeSnapshot checks values and keys. Persist only the fields produced by the library.
function snapshot(input: unknown) {
  try {
    const data = decodeSnapshot(input as Snapshot)
    fields(data, ['schema', 'items', 'history', 'cleared', 'shield'])
    if (data.shield !== undefined) fields(data.shield, ['text', 'at'])
    for (const row of [...Object.values(data.items), ...Object.values(data.history)]) {
      fields(row.show, ['id', 'title', 'original', 'cover', 'tags', 'date', 'kind', 'eps', 'score', 'rank'])
      if (row.show.cover) checkSource(row.show.cover)
    }
    for (const item of Object.values(data.items))
      fields(item, ['show', 'status', 'favorite', 'watched', 'rating', 'note', 'at'])
    for (const watch of Object.values(data.history)) {
      fields(watch, ['show', 'entry', 'seconds', 'duration', 'complete', 'at', 'deleted'])
      fields(watch.entry, ['special', 'rule', 'source', 'title', 'road', 'episode', 'label'])
      if (watch.entry.special !== undefined) fields(watch.entry.special, ['kind', 'index', 'id'])
      checkSource(watch.entry.source)
    }
    return data
  } catch {
    throw new ServiceError('资料格式无效或包含不支持的字段')
  }
}

function parse(input: unknown, scope: string) {
  const op = (input as { op?: unknown } | null)?.op
  if (op !== 'read' && op !== 'write' && op !== 'edit' && op !== 'backup' && op !== 'restore' && op !== 'preview')
    throw new ServiceError('无效的资料操作')
  const point = op === 'restore' || op === 'preview'
  fields(input, ['op', 'scope', 'revision', ...(point ? ['backup'] : op === 'write' ? ['data'] : op === 'edit' ? ['personal'] : [])])
  if ((op !== 'read' || 'scope' in input) && input.scope !== scope)
    throw new ServiceError('当前账号已切换，请刷新页面', 403)
  if ((op !== 'read' || 'revision' in input) && !counter(input.revision))
    throw new ServiceError('资料版本无效')
  if (point && !counter(input.backup)) throw new ServiceError('恢复点无效')
  const data = op === 'write' ? snapshot(input.data) : undefined
  if (data && Buffer.byteLength(JSON.stringify(data)) > maxBytes)
    throw new ServiceError('资料超过 8 MB', 413)
  let personal: Personal | undefined
  if (op === 'edit') {
    if (!validPersonal(input.personal)) throw new ServiceError('个人资料格式无效')
    personal = input.personal
  }
  return { op, revision: input.revision, backup: input.backup, data, personal }
}

function decodeFile(text: string, scope: string): Profile {
  try {
    const profile: Profile = JSON.parse(text)
    fields(profile, ['scope', 'revision', 'generation', 'data', 'backups', 'personal'])
    if (profile.personal !== undefined && !validPersonal(profile.personal)) throw Error()
    const { revision, generation, backups } = profile
    if (profile.scope !== scope || !counter(revision) || !revision ||
        !counter(generation) || generation > revision ||
        !Array.isArray(backups) || backups.length > maxBackups) throw Error()
    snapshot(profile.data)
    let previous = Number.MAX_SAFE_INTEGER
    for (const point of backups) {
      fields(point, ['at', 'data'])
      if (!counter(point.at) || !point.at || point.at >= previous) throw Error()
      previous = point.at
      snapshot(point.data)
    }
    return profile
  } catch {
    throw new ServiceError('服务器资料损坏，已停止读写以保护原文件', 500)
  }
}

// Conditional polling needs only the version while the same verified file is unchanged.
// Retain no viewing data in the cache. An atomic rename changes the inode.
type Stamp = Version & { inode: number; changed: number; size: number }
const stamps = new Map<string, Stamp>()
async function load(path: string, scope: string, revision?: unknown): Promise<Profile | (Version & { unchanged: true })> {
  let file
  try {
    file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    return { scope, revision: 0, generation: 0, data: structuredClone(blank), backups: [] }
  }
  try {
    const info = await file.stat()
    if (!info.isFile() || info.size > maxBytes * (maxBackups + 1) + 64 * 1024 + 4096 || (info.mode & 0o077))
      throw new ServiceError('服务器资料文件异常，已停止读写', 500)
    const known = stamps.get(path)
    if (known && known.revision === revision && known.inode === info.ino &&
        known.changed === info.ctimeMs && known.size === info.size)
      return { scope, revision: known.revision, generation: known.generation, unchanged: true }
    const profile = decodeFile(await file.readFile('utf8'), scope)
    if (stamps.size >= 128) stamps.delete(stamps.keys().next().value!)
    stamps.set(path, {
      scope, revision: profile.revision, generation: profile.generation,
      inode: info.ino, changed: info.ctimeMs, size: info.size,
    })
    return profile
  } finally {
    await file.close()
  }
}

// The data, backups and version counters are committed by the same atomic rename.
async function persist(path: string, profile: Profile) {
  const temporary = path + '.' + randomUUID() + '.tmp'
  const file = await open(temporary, 'wx', 0o600)
  try {
    try {
      await file.writeFile(JSON.stringify(profile))
      await file.sync()
    } finally {
      await file.close()
    }
    await rename(temporary, path)
    stamps.delete(path)
  } catch (error) {
    await unlink(temporary)
    throw error
  }
}

// A single Node process owns this directory. All instances share a queue per profile.
const pending = new Map<string, Promise<void>>()
export function profileStore(directory: string) {
  if (!directory.trim()) throw new ServiceError('请指定私有资料目录', 500)
  const root = resolve(directory)
  return async (principal: string, input: unknown): Promise<Result> => {
    const scope = profileScope(principal)
    const request = parse(input, scope)
    const path = join(root, scope + '.json')
    const previous = pending.get(path)
    let release!: () => void
    const lock = new Promise<void>((done) => { release = done })
    pending.set(path, lock)
    try {
      await previous
      await mkdir(root, { recursive: true, mode: 0o700 })
      const dir = await lstat(root)
      if (!dir.isDirectory() || (dir.mode & 0o077) || (process.getuid && dir.uid !== process.getuid()))
        throw new ServiceError('请为服务器配置私有资料目录', 500)
      const { op, revision, backup } = request
      const state = await load(path, scope, op === 'read' ? revision : undefined)
      if ('unchanged' in state) return state
      if (op === 'read' && revision === state.revision)
        return { scope, revision, generation: state.generation, unchanged: true }
      if (op !== 'read' && revision !== state.revision)
        throw new ServiceError('其他设备已更新资料，请重新读取', 409)
      let data = state.data
      if (op === 'restore' || op === 'preview') {
        const point = state.backups.find((b) => b.at === backup)
        if (!point) throw new ServiceError('未找到该恢复点', 404)
        data = point.data
      }
      if (op !== 'read' && op !== 'preview') {
        if (op === 'backup' || op === 'restore') {
          const at = Math.max(Date.now(), (state.backups[0]?.at ?? 0) + 1)
          state.backups.unshift({ at, data: state.data })
          state.backups.length = Math.min(state.backups.length, maxBackups)
        }
        if (op === 'restore') state.generation++
        // A library backup or restore never replaces a user's display profile.
        if (request.personal) state.personal = request.personal
        state.revision++
        data = request.data ?? data
        state.data = data
        await persist(path, state)
      }
      return {
        scope,
        revision: state.revision,
        generation: state.generation,
        ...(state.personal && { personal: state.personal }),
        data,
        backups: state.backups.map((b) => b.at),
      }
    } catch (error) {
      if (error instanceof ServiceError) throw error
      throw new ServiceError('服务器资料读写失败，请检查存储目录和权限', 500)
    } finally {
      release()
      if (pending.get(path) === lock) pending.delete(path)
    }
  }
}
