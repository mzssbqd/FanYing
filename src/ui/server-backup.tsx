import { useState, useSyncExternalStore } from 'react'
import { Cloud, RefreshCw, Archive, ArrowDownToLine } from 'lucide-react'
import { type AccountSync, profileRequest } from '../data/account.ts'
import { overview } from '../data/overview.ts'
import { Modal } from './shared.tsx'

const date = (at: number) => new Date(at).toLocaleString('zh-CN', { hour12: false })
export function ServerBackup({ sync }: { sync: AccountSync }) {
  const { label, busy, backups } = useSyncExternalStore(sync.subscribe, sync.snapshot)
  const [open, show] = useState(false)
  const [preview, set] = useState<{ at: number; revision: number; text: string }>()
  const [message, report] = useState('')
  const [reading, wait] = useState(false)
  async function inspect(at: number) {
    wait(true)
    report('')
    try {
      const { scope, revision } = sync.remote
      const response = await profileRequest({ op: 'preview', scope, revision, backup: at })
      if (response.unchanged || response.scope !== scope) throw Error()
      const stats = overview(response.data)
      set({ at, revision, text: stats.shows + ' 部作品，' + stats.episodes + ' 集观看记录，' +
        stats.following + ' 部追番，' + stats.favorites + ' 部喜欢。' })
    } catch {
      report('无法预览此备份，请同步后重试。')
    } finally {
      wait(false)
    }
  }
  async function save() {
    report(await sync.run('backup') ? '已创建备份。' : '备份未确认，请同步后核对。')
  }
  async function restore() {
    if (!preview) return
    set(undefined)
    if (preview.revision !== sync.remote.revision || !await sync.run('restore', preview.at))
      report('恢复未确认，资料可能已更新。请重新同步并预览。')
  }
  return (
    <section className="center-server" aria-label="账号同步">
      <div className="row">
        <Cloud aria-hidden size={20} />
        <span role="status">{label}</span>
      </div>
      <button className="subtle" disabled={busy} onClick={() => void sync.run()}>
        <RefreshCw size={16} />立即同步
      </button>
      <button className="subtle" aria-expanded={open} onClick={() => show(!open)}>
        <Archive size={16} />服务器备份
      </button>
      {open && (
        <div className="center-points">
          <p className="hint">在服务器保留最近 5 个恢复点。包含番单、观看历史和弹幕屏蔽词，不含视频、密码和视频源规则。</p>
          <button className="btn secondary" disabled={busy || reading} onClick={save}>创建服务器备份</button>
          {!backups.length && <p className="hint">还没有服务器备份</p>}
          {backups.map((at) => (
            <div className="row space" key={at}>
              <time dateTime={new Date(at).toISOString()}>{date(at)}</time>
              <button className="link" onClick={() => inspect(at)} disabled={reading || busy}>
                <ArrowDownToLine size={16} />预览恢复
              </button>
            </div>
          ))}
          <p role="status">{message}</p>
          {preview && (
            <Modal title="恢复服务器备份" close={() => set(undefined)}>
              <p>{date(preview.at)} · {preview.text}</p>
              <p className="hint">
                将先备份当前资料，再用所选版本替换本账号的资料。其他设备也会切换到恢复后的版本，尚未同步的修改不会自动合并。恢复不会写入 WebDAV。
              </p>
              <button className="btn primary" disabled={busy} onClick={restore}>确认恢复</button>
            </Modal>
          )}
        </div>
      )}
    </section>
  )
}
