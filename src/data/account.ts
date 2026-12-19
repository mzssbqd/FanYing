import { decodeSnapshot, merge, type Snapshot } from './sync.ts'
import { emptyPersonal, validPersonal, type Personal } from './personal.ts'

export type Profile = {
  unchanged?: false
  username?: string
  scope: string
  revision: number
  generation: number
  personal?: Personal
  data: Snapshot
  backups: number[]
}
export type Operation = 'read' | 'backup' | 'preview' | 'restore' | 'write' | 'edit'
export type Command = {
  op: Operation
  scope?: string
  revision?: number
  data?: Snapshot
  personal?: Personal
  backup?: number
}
type Reply = Profile | (Pick<Profile, 'scope' | 'revision' | 'generation'> & { unchanged: true })
export type Transport = (body: Command) => Promise<Reply>
export class ProfileError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

export const profileRequest: Transport = async (body) => {
  const response = await fetch('/api/profile', {
    method: 'POST', mode: 'same-origin', redirect: 'error', cache: 'no-store',
    // WebKit sends Origin: null for this same-origin POST under the page's no-referrer policy.
    referrerPolicy: 'same-origin',
    headers: { 'Content-Type': 'application/json', 'X-Kazumi': 'web' },
    body: JSON.stringify(body), signal: AbortSignal.timeout(12000),
  })
  if (!response.ok) throw new ProfileError(response.status, '无法同步服务器资料')
  if (!response.headers.get('content-type')?.includes('application/json')) throw Error('无法确认登录')
  const result = await response.json()
  if (!/^[a-f0-9]{64}$/.test(result?.scope) || !Number.isSafeInteger(result.revision) ||
      !Number.isSafeInteger(result.generation)) throw Error('资料版本无效')
  if (!result.unchanged) {
    decodeSnapshot(result.data)
    if (result.personal !== undefined && !validPersonal(result.personal)) throw Error('个人资料格式无效')
    if (!Array.isArray(result.backups) || !result.backups.every(Number.isSafeInteger))
      throw Error('备份版本无效')
  }
  return result
}

// One serialized queue per tab. A newer local change during a request stays pending.
// The server is authoritative on equal timestamps and after a deliberate restore.
export class AccountSync {
  remote: Profile
  private send: Transport
  private current: () => Snapshot
  private apply: (snapshot: Snapshot) => boolean
  private reset: (reason: 'session' | 'restore') => void
  private tail: Promise<void> = Promise.resolve()
  private stopped = false
  private failures = 0
  private synced?: Snapshot
  private timer?: ReturnType<typeof setTimeout>
  private listeners = new Set<() => void>()
  private status = { label: '正在同步', backups: [] as number[], busy: false }
  subscribe = (f: () => void) => {
    this.listeners.add(f)
    return () => { this.listeners.delete(f) }
  }
  snapshot = () => this.status
  personal = () => this.remote.personal ?? emptyPersonal
  constructor(initial: Profile, current: () => Snapshot, apply: (value: Snapshot) => boolean,
    reset: (reason: 'session' | 'restore') => void, send: Transport = profileRequest) {
    this.remote = initial
    this.current = current
    this.apply = apply
    this.reset = reset
    this.send = send
  }
  private report(label: string, busy = false) {
    this.status = { label, backups: this.remote.backups, busy }
    for (const listener of this.listeners) listener()
  }
  private schedule(ms: number) {
    clearTimeout(this.timer)
    if (!this.stopped) this.timer = setTimeout(() => {
      if (typeof document !== 'undefined' && document.hidden && this.synced === this.current()) return
      void this.run()
    }, ms)
  }
  changed() {
    if (this.stopped) return
    this.report('本地已保存，待同步')
    this.schedule(150)
  }
  stop() {
    this.stopped = true
    clearTimeout(this.timer)
  }
  private accept(result: Reply) {
    if (result.scope !== this.remote.scope) throw new ProfileError(403, '账号已切换')
    if (result.generation !== this.remote.generation) {
      this.stop()
      this.reset('restore')
      return
    }
    if (!result.unchanged) this.remote = result
  }
  private async exchange(check: boolean) {
    if (check) {
      const { scope, revision } = this.remote
      this.accept(await this.send({ op: 'read', scope, revision }))
    }
    if (this.synced === this.current() && this.synced === this.remote.data) return
    for (let attempt = 0; attempt < 4 && !this.stopped; attempt++) {
      const { scope, revision, data } = this.remote
      const local = this.current()
      const combined = merge(data, local)
      const merged = JSON.stringify(combined)
      if (JSON.stringify(local) !== merged && !this.apply(combined))
        throw new ProfileError(507, '本地空间不足，已暂停同步')
      if (JSON.stringify(data) === merged) {
        this.synced = this.current()
        this.remote.data = this.synced
        return
      }
      try {
        this.accept(await this.send({ op: 'write', scope, revision, data: combined }))
      } catch (e) {
        if (!(e instanceof ProfileError) || e.status !== 409) throw e
        this.accept(await this.send({ op: 'read', scope }))
      }
    }
    if (!this.stopped) throw new ProfileError(409, '资料正在变更，稍后重试')
  }
  run(op: 'read' | 'backup' | 'restore' | { original: Personal; personal: Personal } = 'read',
    backup?: number, initial = false) {
    const revisionAtConfirmation = this.remote.revision
    const job = this.tail.then(async () => {
      if (this.stopped) return false
      const silent = op === 'read' && !this.failures && this.synced === this.current()
      if (!silent) this.report('正在同步', true)
      try {
        await this.exchange(!initial)
        if (this.stopped) return false
        if (op !== 'read') {
          const { scope, revision } = this.remote
          if (op === 'restore' && revision !== revisionAtConfirmation)
            throw new ProfileError(409, '资料已更新，请重新确认恢复')
          if (typeof op === 'object') {
            const current = this.personal()
            if (current.nickname !== op.original.nickname || current.bio !== op.original.bio ||
                current.avatar !== op.original.avatar)
              throw new ProfileError(409, '个人资料已更新，请重新编辑')
            this.accept(await this.send({ op: 'edit', scope, revision, personal: op.personal }))
          } else this.accept(await this.send({ op, scope, revision, backup }))
        }
        this.failures = 0
        if (!silent || this.status.backups !== this.remote.backups || this.status.busy)
          this.report(op === 'backup' ? '已创建服务器备份' : '已同步至服务器')
        return true
      } catch (e) {
        if (e instanceof ProfileError && [401, 403].includes(e.status)) {
          this.stop()
          this.reset('session')
          return false
        }
        this.failures++
        this.report(e instanceof ProfileError && e.status === 409 ? '版本冲突，请重新核对'
          : e instanceof ProfileError && e.status === 507 ? e.message
          : e instanceof ProfileError && e.status < 500 ? '服务器未接受资料，请检查格式或大小'
          : '连接中断，保留本地记录并自动重试')
        return false
      } finally {
        if (!this.stopped) this.schedule(this.failures ? Math.min(30000, 1000 * 2 ** Math.min(this.failures - 1, 5)) : 1000)
      }
    })
    this.tail = job.then(() => {})
    return job
  }
}

export let firstProfile: Profile | undefined
export let account: AccountSync | undefined
export async function identify() {
  const reply = await profileRequest({ op: 'read' })
  if (reply.unchanged) throw Error('缺少服务器资料')
  firstProfile = reply
}

export function connect(current: () => Snapshot, apply: (value: Snapshot) => boolean) {
  if (!firstProfile) return
  const sync = new AccountSync(firstProfile, current, apply, (reason) => {
    document.documentElement.hidden = true
    // Sync may notice logout before the form handler. Never carry the old account's route into login.
    if (reason === 'session') location.replace('/login')
    else location.reload()
  })
  account = sync
  void sync.run('read', undefined, true)
  window.addEventListener('online', () => void sync.run())
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) void sync.run()
  })
}
