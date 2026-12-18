import { useEffect, useRef, useState } from 'react'
import {
  ArrowDown,
  ArrowDownToLine,
  ArrowUp,
  ArrowUpFromLine,
  Check,
  Clipboard,
  FileCode,
  FlaskConical,
  MoreHorizontal,
  Pencil,
  Plus,
  RefreshCw,
  Share2,
  Trash2,
} from 'lucide-react'
import { getRules, notify, saveRules, usePrefs, useRules } from '../data/store.ts'
import { message, request, saveFile, useData } from '../data/request.ts'
import { type Rule, type Match, parseImport, shareRule, validateRule } from '../rules/engine.ts'
import { queryRule, type DocumentResult } from '../rules/extract.ts'
import { confirmAction, Empty, Load, Modal, Tabs } from './shared.tsx'
import { SearchField } from './collection.tsx'

export type CatalogItem = {
  name: string
  version: string
  author?: string
  lastUpdate?: number
  antiCrawlerEnabled?: boolean
}
export const enabled = (rules: Rule[]) => rules.filter((r) => !r.disabled)
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()
const template: Rule = {
  name: '',
  version: '1.0',
  api: '9',
  type: 'anime',
  baseURL: '',
  searchURL: '',
  searchList: '',
  searchName: '',
  searchResult: '',
  chapterRoads: '',
  chapterResult: '',
  muliSources: true,
  usePost: false,
  searchMode: 'xpath',
  chapterMode: 'xpath',
  referer: '',
}
const fields = [
  ['name', '名称', '我的视频源'],
  ['baseURL', '站点地址', 'https://example.org'],
  ['version', '版本', '1.0'],
  ['searchURL', '搜索地址', 'https://example.org/search?q=@keyword'],
  ['searchList', '结果列表', '//li'],
  ['searchName', '片名', '//a/text()'],
  ['searchResult', '详情页链接', '//a'],
  ['chapterRoads', '播放线路', "//ul[@class='episodes']"],
  ['chapterResult', '分集链接', '//li/a'],
  ['referer', 'Referer', '可选'],
  ['userAgent', 'User-Agent', '可选'],
] as const
function Editor({ rule, close }: { rule?: Rule; close: () => void }) {
  const [code, edit] = useState(JSON.stringify(rule || template, null, 2))
  const [json, toggle] = useState(rule?.searchMode === 'api' || rule?.chapterMode === 'api')
  const [error, setError] = useState('')
  const [q, set] = useState('')
  const [report, show] = useState('')
  const [matches, found] = useState<Match[]>([])
  const [busy, running] = useState(false)
  const cancel = useRef<AbortController | undefined>(undefined)
  useEffect(() => () => cancel.current?.abort(), [])
  const form: Rule = json ? template : JSON.parse(code)
  function change(v: Partial<Rule>) {
    edit(JSON.stringify({ ...form, ...v }, null, 2))
    setError('')
    found([])
    show('')
  }
  async function test(source?: string) {
    running(true)
    setError('')
    show('')
    const ac = new AbortController()
    cancel.current = ac
    try {
      const r = validateRule(JSON.parse(code))
      const res = await queryRule(r, source ? 'chapter' : 'search', source || q, ac.signal)
      if (!source) found(res.matches)
      show(
        '响应 ' +
          res.length +
          ' 字符 · ' +
          (source
            ? res.roads.length +
              ' 条线路' +
              res.roads
                .map(
                  (p) =>
                    '\n' +
                    p.name +
                    ' · ' +
                    p.episodes.length +
                    ' 集 · ' +
                    p.episodes
                      .slice(0, 4)
                      .map((e) => e.label)
                      .join('、'),
                )
                .join('')
            : res.matches.length + ' 个结果'),
      )
    } catch (e) {
      setError(message(e))
    } finally {
      running(false)
    }
  }
  function submit() {
    try {
      const value = validateRule(JSON.parse(code))
      const current = getRules()
      if (current.some((s) => s.name !== rule?.name && same(s.name, value.name)))
        throw Error('已有同名规则，请更改名称')
      if (saveRules(rule ? current.map((r) => (r.name === rule.name ? value : r)) : [...current, value]))
        close()
    } catch (e) {
      setError(message(e))
    }
  }
  return (
    <Modal title={rule ? '编辑与测试' : '新建规则'} close={close} large>
      <div className="row space">
        <Tabs
          label="编辑方式"
          values={['表单', 'JSON']}
          value={json ? 'JSON' : '表单'}
          change={(v) => {
            if (v === 'JSON') {
              toggle(true)
              return
            }
            try {
              const data = JSON.parse(code)
              if (!data || typeof data !== 'object' || Array.isArray(data))
                throw Error('请填写单个规则对象')
              toggle(false)
              setError('')
            } catch (e) {
              setError(message(e))
            }
          }}
        />
        <button className="btn primary" onClick={submit}>
          保存规则
        </button>
      </div>
      {json ? (
        <textarea
          className="code"
          aria-label="规则 JSON"
          spellCheck={false}
          value={code}
          onChange={(e) => {
            edit(e.target.value)
            found([])
            show('')
          }}
        />
      ) : (
        <>
          <div className="form-grid">
            {fields
              .filter(
                ([k]) =>
                  !(
                    (form.searchMode === 'api' && k.startsWith('search')) ||
                    (form.chapterMode === 'api' && k.startsWith('chapter'))
                  ),
              )
              .map(([k, l, h]) => (
                <label key={k} className="form-field">
                  {l}
                  <input
                    autoComplete="off"
                    spellCheck={false}
                    value={form[k] || ''}
                    placeholder={h}
                    onChange={(e) => change({ [k]: e.target.value })}
                  />
                </label>
              ))}
          </div>
          <div className="row wrap-row">
            {(
              [
                ['usePost', 'POST 搜索'],
                ['muliSources', '多线路'],
                ['adBlocker', '过滤标记广告'],
              ] as const
            ).map(([k, l]) => (
              <label className="row" key={k}>
                <input
                  type="checkbox"
                  checked={!!form[k]}
                  onChange={(e) => change({ [k]: e.target.checked })}
                />
                {l}
              </label>
            ))}
          </div>
          <p className="hint">基础规则使用 XPath。API 搜索、JSONPath 和剧集模板可切换到 JSON 编辑。</p>
        </>
      )}
      <div className="row test-rule">
        <input
          className="line-input"
          placeholder="测试片名"
          value={q}
          onChange={(e) => set(e.target.value)}
        />
        <button className="btn secondary" disabled={busy || !q.trim()} onClick={() => test()}>
          <FlaskConical />
          测试
        </button>
      </div>
      <Load error={error} loading={busy} />
      {report && <p style={{ whiteSpace: 'pre-line' }}>{report}</p>}
      <div className="choices">
        {matches.map((m, i) => (
          <button key={i} onClick={() => test(m.src)} disabled={busy}>
            {m.name} <small>测试分集</small>
          </button>
        ))}
      </div>
    </Modal>
  )
}
function ImportRules({ close }: { close: () => void }) {
  const [text, write] = useState(''),
    [error, set] = useState(''),
    [busy, run] = useState(false)
  const [parsed, review] = useState<ReturnType<typeof parseImport>>()
  async function parse() {
    run(true)
    set('')
    try {
      const val = text.trim()
      const input = /^https?:\/\//i.test(val)
        ? (await request<DocumentResult>('document', { url: val })).content
        : val
      review(parseImport(input))
    } catch (e) {
      set(message(e))
    } finally {
      run(false)
    }
  }
  function install() {
    if (!parsed) return
    const next = getRules().slice()
    for (const r of parsed.rules) {
      const i = next.findIndex((v) => same(r.name, v.name))
      if (i < 0) next.push(r)
      else next[i] = { ...r, disabled: next[i].disabled }
    }
    if (saveRules(next)) {
      notify('已导入 ' + parsed.rules.length + ' 条规则')
      close()
    }
  }
  return (
    <Modal title="导入规则" close={close}>
      <p className="hint">支持单条或多条 JSON、kazumi:// 链接和规则文件网址。导入前请核对来源。</p>
      <textarea
        className="code short"
        value={text}
        placeholder="粘贴规则或链接"
        onChange={(e) => {
          write(e.target.value)
          review(undefined)
        }}
      />
      <label className="file link">
        <FileCode size={17} />
        选择文件
        <input
          type="file"
          accept=".json,.txt"
          onChange={async (e) => {
            const file = e.target.files?.[0]
            if (file) {
              write(await file.text())
              review(undefined)
            }
          }}
        />
      </label>
      <Load loading={busy} error={error} />
      {parsed ? (
        <div>
          {parsed.rules.map((r) => (
            <p key={r.name} className="review-source">
              {r.name} · {new URL(r.baseURL).host}{' '}
              {getRules().some((x) => same(x.name, r.name)) && '（替换同名规则）'}
            </p>
          ))}
          {parsed.duplicates > 0 && <p>合并了 {parsed.duplicates} 条重复规则</p>}
          {parsed.errors.map((e) => (
            <div className="danger" key={e}>
              {e}
            </div>
          ))}
          <button className="btn primary block" onClick={install} disabled={!parsed.rules.length}>
            导入 {parsed.rules.length} 条
          </button>
        </div>
      ) : (
        <button className="btn primary block" onClick={parse} disabled={busy || !text.trim()}>
          检查规则
        </button>
      )}
    </Modal>
  )
}
function Share({ rule, close }: { rule: Rule; close: () => void }) {
  const value = shareRule(rule)
  return (
    <Modal title={'分享 · ' + rule.name} close={close}>
      <p className="hint">链接包含完整规则。分享前请检查是否有私人网址或凭据。</p>
      <textarea className="code short" readOnly value={value} onClick={(e) => e.currentTarget.select()} />
      <button
        className="btn secondary"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(value)
            close()
            notify('规则链接已复制')
          } catch {
            notify('无法访问剪贴板，请手动复制')
          }
        }}
      >
        <Clipboard />
        复制链接
      </button>
      <button className="btn" onClick={() => saveFile(JSON.stringify(rule, null, 2), rule.name + '.json')}>
        下载 JSON
      </button>
    </Modal>
  )
}
export function Rules() {
  const rules = useRules(),
    prefs = usePrefs()
  const [tab, choose] = useState(rules.length ? '已安装' : '规则仓库'),
    [q, set] = useState('')
  const [editor, edit] = useState<Rule | null>(),
    [share, copy] = useState<Rule>(),
    [adding, open] = useState(false)
  const [busy, buy] = useState(''),
    [error, setError] = useState('')
  const [focus, select] = useState<Rule>()
  const shop = useData<CatalogItem[]>(
    'catalog',
    { mirror: prefs.ruleMirror },
    tab === '规则仓库' || prefs.ruleCheck,
  )
  function reorder(offset: number) {
    const next = rules.slice(),
      i = next.indexOf(focus!)
    if (i !== -1) {
      next.splice(i + offset, 0, ...next.splice(i, 1))
      saveRules(next)
    }
    select(undefined)
  }
  async function install(s: CatalogItem) {
    buy(s.name)
    setError('')
    try {
      const r = validateRule(await request('plugin', { name: s.name, mirror: prefs.ruleMirror }))
      if (!same(r.name, s.name)) throw Error('规则名称和仓库不匹配')
      const current = getRules()
      const has = current.find((v) => same(v.name, r.name))
      if (has && !await confirmAction('用仓库中的版本替换 ' + r.name + '？本地编辑会被替换。', '替换规则')) return
      if (
        saveRules(
          has ? current.map((v) => (v === has ? { ...r, disabled: v.disabled } : v)) : [...current, r],
        )
      )
        notify(r.name + ' 已' + (has ? '更新' : '安装'))
    } catch (e) {
      setError(s.name + ' · ' + message(e))
    } finally {
      buy('')
    }
  }
  const matches = (r: { name: string }) => r.name.toLowerCase().includes(q.toLowerCase())
  return (
    <>
      <div className="page-title">
        <div>
          <h2>视频源</h2>
          <p>
            已启用 {enabled(rules).length} / {rules.length} 个源
          </p>
        </div>
        <div className="rule-actions row">
          <button
            className="icon"
            title="导出所有规则"
            aria-label="导出所有规则"
            disabled={!rules.length}
            onClick={() => saveFile(JSON.stringify(rules, null, 2), 'KazumiRules.json')}
          >
            <ArrowDownToLine />
          </button>
          <button className="btn secondary" onClick={() => open(true)}>
            <ArrowUpFromLine />
            导入
          </button>
          <button className="btn primary" onClick={() => edit(null)}>
            <Plus />
            新建
          </button>
        </div>
      </div>
      <div className="shelf-tools">
        <Tabs
          values={['已安装', '规则仓库']}
          value={tab}
          change={(v) => {
            choose(v)
            set('')
            setError('')
          }}
        />
        <SearchField q={q} onChange={set} placeholder="查找视频源" />
      </div>
      {tab === '已安装' && rules.length > 0 && (
        <p className="hint">播放时会向已启用的视频源发送片名并自动匹配剧集。可在下方停用或调整顺序。</p>
      )}
      <Load error={error} />
      {tab === '已安装' ? (
        <>
          {rules.filter(matches).map((r) => {
            const latest = shop.data?.find((v) => same(v.name, r.name) && v.version !== r.version)
            return (
              <div className="rule-row" key={r.name}>
                <button className="rule-name" onClick={() => edit(r)}>
                  <b>
                    {r.name} <small>{r.version}</small>
                  </b>
                  <p>{new URL(r.baseURL).host}</p>
                </button>
                {latest && (
                  <button className="link" onClick={() => install(latest)} disabled={!!busy}>
                    更新
                  </button>
                )}
                <button
                  role="switch"
                  aria-checked={!r.disabled}
                  aria-label={'启用 ' + r.name}
                  className="switch"
                  onClick={() =>
                    saveRules(rules.map((v) => (v === r ? { ...v, disabled: !v.disabled } : v)))
                  }
                />
                <button aria-label={r.name + ' 操作'} className="icon" onClick={() => select(r)}>
                  <MoreHorizontal />
                </button>
              </div>
            )
          })}
          {!rules.length && (
            <Empty title="还没有安装视频源">
              <button className="btn primary" onClick={() => choose('规则仓库')}>
                浏览规则仓库
              </button>
            </Empty>
          )}
        </>
      ) : (
        <>
          <div className="row space intro-row">
            <p className="hint">KazumiRules · 仅启用你信任并有权访问的来源。</p>
            <button aria-label="刷新仓库" className="icon" onClick={shop.retry}>
              <RefreshCw size={17} />
            </button>
          </div>
          <Load {...shop}>
            {shop.data?.filter(matches).map((r) => {
              const local = rules.find((s) => same(s.name, r.name))
              return (
                <div className="rule-row" key={r.name}>
                  <div className="rule-name">
                    <b>
                      {r.name} <small>{r.version}</small>
                    </b>
                    <p>
                      {[
                        r.author,
                        r.lastUpdate ? new Date(r.lastUpdate).toLocaleDateString() : '',
                        r.antiCrawlerEnabled ? '可能需要验证' : '',
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </p>
                  </div>
                  {local?.version === r.version ? (
                    <span className="muted">
                      <Check size={17} />
                      已安装
                    </span>
                  ) : (
                    <button className="btn secondary" disabled={!!busy} onClick={() => install(r)}>
                      {busy === r.name ? '读取中…' : local ? '更新' : '安装'}
                    </button>
                  )}
                </div>
              )
            })}
          </Load>
        </>
      )}
      <a className="btn secondary rule-open" href="#/open">
        打开视频
      </a>
      {editor !== undefined && <Editor rule={editor || undefined} close={() => edit(undefined)} />}
      {share && <Share rule={share} close={() => copy(undefined)} />}
      {adding && <ImportRules close={() => open(false)} />}
      {focus && (
        <Modal title={focus.name} close={() => select(undefined)}>
          <div className="choices">
            <button
              onClick={() => {
                edit(focus)
                select(undefined)
              }}
            >
              <Pencil size={18} />
              编辑与测试
            </button>
            <button
              onClick={() => {
                copy(focus)
                select(undefined)
              }}
            >
              <Share2 size={18} />
              分享规则
            </button>
            <button disabled={rules[0] === focus} onClick={() => reorder(-1)}>
              <ArrowUp size={18} />
              上移
            </button>
            <button disabled={rules.at(-1) === focus} onClick={() => reorder(1)}>
              <ArrowDown size={18} />
              下移
            </button>
            <button
              className="danger"
              onClick={async () => {
                if (await confirmAction('删除 ' + focus.name + '？', '删除规则') && saveRules(rules.filter((r) => r !== focus)))
                  select(undefined)
              }}
            >
              <Trash2 size={18} />
              删除
            </button>
          </div>
        </Modal>
      )}
    </>
  )
}
