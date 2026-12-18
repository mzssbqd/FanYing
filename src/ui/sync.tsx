import { Picker } from './picker.tsx'
import { cloud, hosted } from '../data/prefs.ts'
import { useState } from 'react'
import { ArrowDownToLine, ArrowUpFromLine, ArrowUpRight, Cloud, RefreshCw } from 'lucide-react'
import {
  backupFromFile,
  combine,
  allAreas,
  type Snapshot,
  type BgmItem,
  blank,
  fromBangumi,
  decodeSnapshot,
} from '../data/sync.ts'
import { getLibrary, onFollowChange, save, notify, useLibrary, watches } from '../data/store.ts'
import { message, request, saveFile } from '../data/request.ts'
import { replayHistory, deviceFiles } from '../data/native.ts'
import { statuses } from '../data/model.ts'
import { confirmAction, Modal } from './shared.tsx'
import { Option } from './options.tsx'

const summary = (data: Snapshot) =>
  Object.keys(data.items).length +
  ' 条清单记录，' +
  watches(data, false).length +
  ' 条分集进度，' +
  (data.shield?.text.split('\n').filter(Boolean).length || 0) +
  ' 个屏蔽词'
function FileBackup() {
  const [preview, read] = useState<Snapshot>()
  const data = useLibrary()
  const load = async (input: FileList | null) => {
    const files = Array.from(input || [])
    if (!files.length) return
    try {
      if (files.reduce((sum, f) => sum + f.size, 0) > 32 * 1024 * 1024) throw Error('备份总计超过 32 MB')
      const logs = files.filter((f) => /\.jsonl$/i.test(f.name))
      const docs = files.filter((f) => !logs.includes(f))
      if (docs.length > 1) throw Error('请只选择一份 JSON 备份，可同时选择多个原版历史 JSONL 文件')
      const data = docs.length ? JSON.parse(await docs[0].text()) : undefined
      const raw = logs.length ? replayHistory(data, await Promise.all(logs.map((f) => f.text()))) : data
      read(backupFromFile(raw, getLibrary(), cloud))
    } catch (e) {
      notify('读取备份失败 · ' + message(e))
    }
  }
  const merge = () => {
    if (save(combine(getLibrary(), preview!, allAreas))) {
      read(undefined)
      notify('已合并本地记录')
    }
  }
  return (
    <>
      <h2>本地备份</h2>
      <p className="hint">
        {summary(data)}。备份仅包含清单、观看进度与弹幕屏蔽词。视频和视频源规则需单独保存。
      </p>
      <div className="row backup-buttons">
        <button
          className="btn secondary"
          onClick={() =>
            saveFile(JSON.stringify(data), 'Kazumi-' + new Date().toISOString().slice(0, 10) + '.json')
          }
        >
          <ArrowDownToLine />
          导出备份
        </button>
        <label className="file btn secondary">
          <ArrowUpFromLine />
          导入备份
          <input
            type="file"
            accept=".json,.jsonl"
            multiple
            aria-label="导入备份"
            onChange={(e) => {
              void load(e.target.files)
              e.target.value = ''
            }}
          />
        </label>
      </div>
      <p className="hint">
        可导入网页备份、我的看番清单或弹幕屏蔽词 JSON。迁移原版历史时，可同时选择 snapshot.json
        和多份设备增量文件（.jsonl）。
      </p>
      {preview && (
        <Modal title="合并备份" close={() => read(undefined)}>
          <p>{summary(preview)}</p>
          <p className="hint">冲突时保留时间较新的版本。备份里较新的清除或删除操作也会生效。</p>
          {cloud && <p className="hint">合并的记录会自动同步至当前网站账号。</p>}
          <button onClick={merge} className="btn primary">
            合并到本地
          </button>
        </Modal>
      )}
    </>
  )
}
type DavCredentials = { url: string; name: string; password: string }
type NativeScope = { history: boolean; changes: boolean; shield: boolean }
async function nativeDav(credentials: DavCredentials, scope: NativeScope) {
  let size = 0
  async function readFiles(op: 'changes' | 'shield') {
    const listing = await request<{ missing?: boolean; text: string }>('webdav', { ...credentials, op })
    if (listing.missing) return []
    const files = deviceFiles(listing.text, op)
    const result: string[] = []
    for (const file of files) {
      const { text } = await request<{ text: string }>('webdav', { ...credentials, op, file })
      size += new Blob([text]).size
      if (size > 32 * 1024 * 1024) throw Error('原版设备备份超过 32 MB，请改用本地文件分批导入')
      result.push(text)
    }
    return result
  }
  let data = blank
  if (scope.history) {
    const result = await request<{ missing?: boolean; data?: unknown }>('webdav', {
      ...credentials,
      op: 'snapshot',
    })
    const events = scope.changes ? await readFiles('changes') : []
    if (result.missing && !events.length) throw Error('没有找到原版历史，请检查目录或取消勾选观看记录')
    data = backupFromFile(replayHistory(result.data, events), blank, cloud)
  }
  if (scope.shield) {
    const docs = await readFiles('shield')
    if (!docs.length) throw Error('没有找到原版弹幕屏蔽词文件，请检查目录或取消勾选屏蔽词')
    const entries = docs.flatMap((text) => {
      const doc = JSON.parse(text)
      if (doc?.version !== 1 || !Array.isArray(doc.entries)) throw Error('原版弹幕屏蔽词格式无效')
      return doc.entries
    })
    const { shield } = backupFromFile({ version: 1, entries }, getLibrary())
    data = { ...data, shield }
  }
  return data
}
export function Dav({ personal = false }: { personal?: boolean }) {
  const [url, server] = useState(''),
    [name, login] = useState(''),
    [password, secret] = useState('')
  const [areas, select] = useState(personal ? { ...allAreas, shield: false } : allAreas)
  const [native, original] = useState(false)
  const [scope, choose] = useState<NativeScope>({ history: true, changes: true, shield: false })
  const [working, busy] = useState(false),
    [status, report] = useState('')
  const [preview, read] = useState<{ missing: boolean; etag?: string; data: Snapshot }>()
  const fields = { items: '清单', history: '观看记录', shield: '弹幕屏蔽词' }
  async function publish(kind: 'changes' | 'shield') {
    if (import.meta.env.MODE !== 'cloud') return
    busy(true)
    report('')
    try {
      const { nativeExport } = await import('../data/native-export.ts')
      const { file, text, count, skipped } = nativeExport(getLibrary(), kind)
      const title = kind === 'changes' ? '分集进度' : '屏蔽词'
      if (!await confirmAction('在原版 WebDAV 目录新建独立设备文件，追加 ' + count + ' 条' + title +
        '，跳过 ' + skipped + ' 条。原版同步时可读取这些内容。不会覆盖旧文件或同步删除。确认创建？', '确认创建')) return
      await request('webdav', {
        op: kind === 'changes' ? 'exportChanges' : 'exportShield',
        url, name, password, file, text,
      })
      report('已创建原版设备文件 · ' + count + ' 条' + title)
    } catch (e) {
      report(message(e))
    } finally {
      secret('')
      busy(false)
    }
  }
  async function inspect() {
    busy(true)
    report('')
    try {
      if (native) {
        read({ missing: false, data: await nativeDav({ url, name, password }, scope) })
        return
      }
      const result = await request<{ data: Snapshot; missing?: boolean; etag?: string }>('webdav', {
        op: 'read',
        url,
        name,
        password,
      })
      read({
        missing: !!result.missing,
        etag: result.etag,
        data: result.missing ? blank : decodeSnapshot(result.data),
      })
    } catch (e) {
      if (cloud) secret('')
      report(message(e))
    } finally {
      busy(false)
    }
  }
  async function sync(upload: boolean) {
    if (!preview || (upload && native)) return
    busy(true)
    report('')
    try {
      const selected = native ? { items: false, history: scope.history, shield: scope.shield } : areas
      const local = getLibrary()
      const data = combine(preview.data, local, selected)
      if (cloud && !native) {
        // Each direction must converge. Do not overwrite two different edits with identical clocks.
        const other = combine(local, preview.data, selected)
        const same = (left: unknown, right: unknown) => JSON.stringify(left) === JSON.stringify(right)
        const conflict = <T,>(a: Record<string, T>, b: Record<string, T>) =>
          Object.keys(a).some((key) => !same(a[key], b[key]))
        if ((selected.items && conflict(data.items, other.items)) ||
            (selected.history && conflict(data.history, other.history)) ||
            (selected.shield && !same(data.shield, other.shield)))
          throw Error('两端有时间相同但内容不同的记录，请先核对并更新冲突记录。')
      }
      if (upload)
        await request('webdav', {
          op: 'write',
          url,
          name,
          password,
          data,
          etag: preview.etag,
          newFile: preview.missing,
        })
      if (!save(combine(getLibrary(), data, selected)))
        throw Error(upload && cloud ? 'WebDAV 已写入，本地未保存，请检查浏览器存储' : '无法写入本地，请检查浏览器存储')
      read(undefined)
      report(upload ? '已合并并同步至 WebDAV' : cloud ? '已合并，资料将参与网站账号同步' : '已合并到本地')
      secret('')
    } catch (e) {
      read(undefined)
      if (cloud) secret('')
      report(message(e))
    } finally {
      busy(false)
    }
  }
  return (
    <>
      <h2>WebDAV</h2>
      {personal && (
        <p className="hint">
          请使用外部 WebDAV 账号。先读取备份并预览，再选择合并方向。合并到本地后，个人中心会刷新。
          外部备份不会自动上传。合并到本地的记录会参与网站账号同步。
        </p>
      )}
      <Option label="同步文件">
        <Picker label="同步文件" value={native ? 'native' : 'web'} disabled={working}
          options={[['web', '网页备份'], ['native', '原版 Kazumi · 只读']]}
          onChange={value => {
            if (cloud) secret('')
            original(value === 'native')
            report('')
          }} />
      </Option>
      <p className="hint">
        {native
          ? '填写原版 WebDAV 根目录，读取选中的数据。若服务不支持列目录，取消勾选增量和屏蔽词可只读快照。'
          : '使用 HTTPS 目录中的独立文件 kazumi-web-v1.json。'}
        {personal && native && '如需向原版追加进度或屏蔽词，请切换到网页备份，展开“另存为原版设备文件”。'}
        {hosted && '账号和应用密码会经过本站服务转发到你指定的目录。'}
        账号密码仅用于本次操作。请使用你信任的服务。
        {cloud && !personal && '合并到本地的记录会参与网站账号同步。'}
      </p>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          void inspect()
        }}
      >
        <label className="form-field">
          目录地址
          <input
            disabled={working}
            type="url"
            value={url}
            onChange={(e) => { if (cloud) secret(''); server(e.target.value) }}
            placeholder="https://…"
            required
          />
        </label>
        <div className="form-grid">
          <label className="form-field">
            用户名
            <input
              disabled={working}
              value={name}
              onChange={(e) => { if (cloud) secret(''); login(e.target.value) }}
              autoComplete="off"
              required
            />
          </label>
          <label className="form-field">
            应用密码
            <input
              type="password"
              value={password}
              disabled={working}
              onChange={(e) => secret(e.target.value)}
              autoComplete="off"
              required
            />
          </label>
        </div>
        {native ? (
          <div className="check-row">
            <label className="row">
              <input
                type="checkbox"
                checked={scope.history}
                disabled={working}
                onChange={(e) => choose({ ...scope, history: e.target.checked })}
              />
              观看记录
            </label>
            <label className="row">
              <input
                type="checkbox"
                checked={scope.history && scope.changes}
                disabled={working || !scope.history}
                onChange={(e) => choose({ ...scope, changes: e.target.checked })}
              />
              包含增量
            </label>
            <label className="row">
              <input
                type="checkbox"
                checked={scope.shield}
                disabled={working}
                onChange={(e) => choose({ ...scope, shield: e.target.checked })}
              />
              弹幕屏蔽词
            </label>
          </div>
        ) : (
          <div className="check-row">
            {(Object.keys(areas) as (keyof typeof areas)[]).map((k) => (
              <label key={k} className="row">
                <input
                  type="checkbox"
                  disabled={working}
                  checked={areas[k]}
                  onChange={(e) => select({ ...areas, [k]: e.target.checked })}
                />
                {fields[k]}
              </label>
            ))}
          </div>
        )}
        <button
          className="btn secondary"
          disabled={
            working || (native ? !scope.history && !scope.shield : !Object.values(areas).some(Boolean))
          }
        >
          <Cloud />
          {working ? '同步中…' : native ? '读取原版备份' : '读取远程备份'}
        </button>
      </form>
      {import.meta.env.MODE === 'cloud' && personal && !native && (
        <details>
          <summary>另存为原版设备文件</summary>
          <p className="hint">
            使用上方填写的原版 WebDAV 根目录。仅在已有目录中新建文件，需单独确认。
            支持普通正片进度和当前屏蔽词。无法导出本地视频、特别篇、删除记录和原版 Hive 收藏。
          </p>
          <div className="row backup-buttons">
            <button className="btn secondary" disabled={working || !url || !name || !password}
              onClick={() => publish('changes')}>另存分集进度</button>
            <button className="btn secondary" disabled={working || !url || !name || !password}
              onClick={() => publish('shield')}>另存屏蔽词</button>
          </div>
        </details>
      )}
      <p role="status" className="hint">
        {status}
      </p>
      {preview && (
        <Modal
          title="WebDAV 同步"
          close={() => {
            if (!working) {
              read(undefined)
              if (cloud) secret('')
            }
          }}
        >
          <p>{preview.missing ? '还没有网页备份' : summary(preview.data)}</p>
          {import.meta.env.MODE === 'cloud' && personal && !native && (
            <p>本次同步：{Object.entries(fields).filter(([k]) => areas[k as keyof typeof areas]).map(([, label]) => label).join('、')}</p>
          )}
          <p className="hint">
            {native
              ? '只把选中的数据合并到本地。原版的历史删除与清空只影响本次导入内容，不会删除网页里的观看记录。'
              : '按记录更新时间合并，较新的删除操作也会生效。合并并上传会写入上述目录，仅同步已勾选的内容。'}
          </p>
          {cloud && <p className="hint">本地合并后会自动同步至当前网站账号。只有确认上传时才会写入 WebDAV。</p>}
          {!native && !preview.missing && !preview.etag && (
            <p className="hint">该服务未提供文件版本，暂时只能读取。</p>
          )}
          <div className="row backup-buttons">
            {!preview.missing && (
              <button className="btn secondary" disabled={working} onClick={() => void sync(false)}>
                {cloud ? '合并到网站账号' : '只合并到本地'}
              </button>
            )}
            {!native && (
              <button
                className="btn primary"
                disabled={working || (!preview.missing && !preview.etag)}
                onClick={() => void sync(true)}
              >
                {preview.missing ? '创建远程备份' : '合并并上传'}
              </button>
            )}
          </div>
        </Modal>
      )}
    </>
  )
}
// This lives only for the current tab. Imports, ratings, notes and marking an
// item as seen in the personal list must never cause a background upload.
let following: { name: string; controller: AbortController } | undefined
function stopFollowing() {
  following?.controller.abort()
  following = undefined
  onFollowChange()
}
function follow(name: string, token: string) {
  stopFollowing()
  const controller = new AbortController()
  following = { name, controller }
  let pending = Promise.resolve()
  onFollowChange((item) => {
    const type = statuses.indexOf(item.status)
    if (!type) {
      notify('已取消本地追番，保留 Bangumi 收藏')
      return
    }
    pending = pending
      .then(async () => {
        if (controller.signal.aborted) return
        await request('bgm-sync', { token, operation: 'push', id: item.show.id, type }, controller.signal)
        notify('已同步至 Bangumi · ' + item.status)
      })
      .catch((e) => {
        if (controller.signal.aborted) return
        stopFollowing()
        notify('仅保存到本地，已暂停自动同步 · ' + message(e))
      })
  })
}
window.addEventListener('pagehide', stopFollowing)
function Bangumi() {
  const [active, activate] = useState(following)
  const [token, secret] = useState(''),
    [priority, choose] = useState<'latest' | 'remote' | 'local'>('latest')
  const [working, busy] = useState(false),
    [status, report] = useState(''),
    [preview, set] = useState<{ name: string; rows: BgmItem[] }>()
  const [push, select] = useState<number[]>([])
  const library = useLibrary()
  const remote = new Map(preview?.rows.map((r) => [r.show.id, r]))
  const changes = Object.values(library.items).filter(
    (i) =>
      i.show.id > 0 &&
      i.status !== '未收藏' &&
      (!remote.has(i.show.id) ||
        remote.get(i.show.id)!.type !== statuses.indexOf(i.status) ||
        (i.rating && i.rating !== remote.get(i.show.id)!.rate)),
  )
  async function inspect() {
    busy(true)
    report('')
    select([])
    try {
      const rows: BgmItem[] = []
      let name = '',
        total = 0
      for (let offset = 0; offset <= 100000; offset += 50) {
        const result = await request<{ name: string; total: number; items: BgmItem[] }>('bgm-sync', {
          token,
          offset,
        })
        name = result.name
        total = result.total
        rows.push(...result.items)
        report('已读取 ' + rows.length + ' / ' + total)
        if (offset + 50 >= total) break
      }
      if (rows.length !== total) throw Error('远程收藏数量不完整，请稍后重试')
      set({ name, rows })
      report('')
    } catch (e) {
      report(message(e))
    } finally {
      busy(false)
    }
  }
  function pull() {
    if (!preview) return
    try {
      if (save(fromBangumi(preview.rows, getLibrary(), priority))) {
        report('已合并收藏至本地')
        set(undefined)
        secret('')
      }
    } catch (e) {
      report(message(e))
    }
  }
  async function upload() {
    if (
      !await confirmAction(
        '向 Bangumi 账号 ' + preview?.name + ' 写入这 ' + push.length + ' 部作品的追番状态和已有评分？', '写入 Bangumi')
    )
      return
    busy(true)
    let n = 0
    try {
      for (const v of changes.filter((v) => push.includes(v.show.id))) {
        await request('bgm-sync', {
          token,
          operation: 'push',
          id: v.show.id,
          type: statuses.indexOf(v.status),
          rate: v.rating,
        })
        n++
        report('已上传 ' + n + ' / ' + push.length)
        if (n < push.length) await new Promise<void>((ok) => setTimeout(ok, 650))
      }
      report('已上传 ' + n + ' 部作品')
      secret('')
    } catch (e) {
      report('已上传 ' + n + ' 部，后续写入停止 · ' + message(e))
    } finally {
      set(undefined)
      busy(false)
    }
  }
  return (
    <>
      <h2>Bangumi 收藏</h2>
      {active && following ? (
        <>
          <p className="hint">
            已连接 {active.name}
            。仅同步此标签页后续手动更改的追番状态。取消追番会保留远端收藏。刷新或关闭标签页后停止。
          </p>
          <button
            className="btn secondary"
            onClick={() => {
              stopFollowing()
              activate(undefined)
            }}
          >
            停止自动同步
          </button>
        </>
      ) : (
        <>
          <p className="hint">
            {hosted && '个人令牌将由本站服务转发给 Bangumi。'}
            连接后可拉取追番状态与评分，逐项选择要上传的记录，或为此标签页开启自动同步。不会上传喜欢、短评、播放地址和本地视频。
          </p>
          <form
            className="row credentials"
            onSubmit={(e) => {
              e.preventDefault()
              void inspect()
            }}
          >
            <input
              type="password"
              aria-label="Bangumi 个人令牌"
              autoComplete="off"
              className="line-input"
              placeholder="个人令牌 · 仅本次使用"
              value={token}
              disabled={working}
              onChange={(e) => secret(e.target.value)}
              required
            />
            <button className="btn secondary" disabled={working}>
              <RefreshCw />
              读取收藏
            </button>
          </form>
        </>
      )}
      <a href="https://next.bgm.tv/demo/access-token" target="_blank" rel="noreferrer" className="subtle">
        获取个人令牌
        <ArrowUpRight size={16} />
      </a>
      <p className="hint" role="status">
        {status}
      </p>
      {preview && (
        <Modal
          title={preview.name + ' · ' + preview.rows.length + ' 部收藏'}
          close={() => {
            if (!working) set(undefined)
          }}
        >
          <Option label="冲突时优先">
            <Picker label="冲突时优先" value={priority} onChange={choose}
              options={[['latest', '最近修改'], ['local', '本地记录'], ['remote', 'Bangumi']]} />
          </Option>
          <button className="btn primary" disabled={working} onClick={pull}>
            合并到本地
          </button>
          <button
            className="btn secondary"
            disabled={working}
            onClick={async () => {
              if (
                !await confirmAction(
                  '将本标签页此后手动修改的追番状态自动写入 ' +
                    preview.name +
                    '？这不会上传已有记录、评分、短评和本地标记。刷新后停止。', '开启自动同步')
              )
                return
              follow(preview.name, token)
              activate(following)
              secret('')
              set(undefined)
              report('')
            }}
          >
            开启本次自动同步
          </button>
          <p className="hint">以下作品可写入 Bangumi。勾选的作品会使用本地状态和已有评分。</p>
          {changes.map((v) => (
            <label className="option" key={v.show.id}>
              <span>
                {v.show.title}
                <small>
                  {statuses[remote.get(v.show.id)?.type || 0]} → {v.status}
                  {v.rating ? ' · ' + v.rating + ' 分' : ''}
                </small>
              </span>
              <input
                type="checkbox"
                checked={push.includes(v.show.id)}
                onChange={(e) =>
                  select(e.target.checked ? [...push, v.show.id] : push.filter((id) => id !== v.show.id))
                }
              />
            </label>
          ))}
          <p className="hint" role="status">
            {status}
          </p>
          <button className="btn secondary" disabled={working || !push.length} onClick={upload}>
            上传所选 {push.length} 部
          </button>
        </Modal>
      )}
    </>
  )
}
export function Sync() {
  return (
    <div className="backup">
      <FileBackup />
      <Dav />
      <Bangumi />
    </div>
  )
}
