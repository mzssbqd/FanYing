import { speedRange } from '../player/playback.ts'
import { Picker } from './picker.tsx'
import { siteName } from '../data/brand.ts'
import { SearchMode } from './search.tsx'
import { useContext, useState, useEffect, type ReactNode } from 'react'
import {
  ArrowUpRight,
  Check,
  ChevronRight,
  Clapperboard,
  Cloud,
  Database,
  Globe,
  Info,
  Keyboard,
  MonitorPlay,
  Palette,
  Puzzle,
  RefreshCw,
  Sparkles,
  Subtitles,
} from 'lucide-react'
import { accents, cloud, defaults, hosted, keyName, shortcutLabels as keys, styles, type Shortcut } from '../data/prefs.ts'
import { usePrefs, notify, updatePrefs, setRecent, removeHistory } from '../data/store.ts'
import { clearLog, useLog } from '../data/diagnostics.ts'
import { message, useData, saveFile, request } from '../data/request.ts'
import { available, activateUpdate, checkUpdate } from '../data/offline.ts'
import { removeSaved, useArchive, bytesText } from '../player/archive.ts'
import {
  VideoOptions,
  Flag,
  Range,
  Choice,
  Option,
  DanmakuOptions,
  CaptionOptions,
} from './options.tsx'
import { Sync } from './sync.tsx'
import { Rules } from './rules.tsx'
import { PageHeading, confirmAction, Load, Modal } from './shared.tsx'
import './settings.css'

const groups = [
  ['appearance', '外观与首页', Palette],
  ['ai', 'AI 设置', Sparkles],
  ['rules', '视频源', Puzzle],
  ['player', '播放与手势', MonitorPlay],
  ['overlay', '字幕与弹幕', Subtitles],
  ['keys', '键盘快捷键', Keyboard],
  ['network', '网络与图片', Globe],
  ['sync', '同步与备份', Cloud],
  ['storage', '缓存与隐私', Database],
  ['about', '关于与更新', Info],
] as const
function Appearance() {
  const p = usePrefs()
  return (
    <>
      <h2>外观</h2>
      <Choice
        label="主题"
        name="theme"
        values={[
          ['dark', '深色'],
          ['light', '浅色'],
          ['system', '跟随系统'],
        ]}
      />
      <div className="appearance-group" role="group" aria-label="界面风格">
        <span>界面风格</span>
        <div className="style-options">
          {styles.map(([id, name]) => (
            <button key={id} aria-pressed={p.appearance === id} onClick={() => updatePrefs({ appearance: id })}>
              <span aria-hidden="true" className="style-preview" data-appearance={id}>
                <span className="sample-poster" />
                <span className="sample-title" />
                <span className="sample-button" />
              </span>
              {name}
            </button>
          ))}
        </div>
      </div>
      <div className="appearance-group" role="group" aria-label="主题色">
        <span>主题色</span>
        <div className="accents">
          {accents.map(([value, name, color]) => (
            <button key={value} aria-pressed={value === p.accent} onClick={() => updatePrefs({ accent: value })}>
              <span style={{ background: value, color }}>
                {value === p.accent && <Check size={17} />}
              </span>
              {name}
            </button>
          ))}
        </div>
      </div>
      <Flag label="纯黑背景" hint="仅在深色主题生效" name="oled" />
      <Flag label="紧凑海报" name="dense" />
      <Flag label="显示作品评分" name="ratings" />
      <Flag label="减弱动效" name="avoidMotion" />
      <h2>首页与清单</h2>
      <Choice
        name="startup"
        label="启动页面"
        values={[
          ['home', '发现'],
          ['calendar', '时间表'],
          ['shelf', cloud ? '我的番单' : '我的清单'],
          ...(cloud ? [['my', '个人中心'] as const] : []),
          ['history', '观看历史'],
          ['downloads', '离线缓存'],
          ['open', '打开视频'],
        ]}
      />
      <Flag label="清单使用列表视图" name="listView" />
      <Flag label="隐藏已看内容" name="hideWatched" hint="从首页片单精选和选集面板隐藏已看内容" />
      <h2>放送时间表</h2>
      <Flag label="默认只看在看作品" name="onlyWatching" />
      <Flag label="排除已看过的作品" name="excludeWatched" />
      <Flag label="排除已抛弃的作品" name="excludeDropped" />
    </>
  )
}
function Player() {
  return (
    <>
      <h2>播放</h2>
      <Flag label="打开剧集后自动播放" name="autoplay" hint="部分移动浏览器需要先轻触播放" />
      <VideoOptions />
      <Flag label="允许后台播放" name="background" hint="受系统省电和浏览器策略限制" />
      <Flag label="切到后台时尝试画中画" name="pip" hint="部分设备仅支持从播放器手动开启" />
      <Flag label="显示外部播放器入口" name="showExternal" />
      <Flag label="低内存模式" name="lowMemory" hint="减少 hls.js 预加载和历史缓冲" />
      <Flag label="显示调试信息" name="debug" />
      <h2>手势与控制</h2>
      <Flag
        label="启用播放手势"
        name="gestures"
        hint="双击两侧快进或快退，长按倍速，横滑定位，纵滑调节亮度与音量。部分手机需使用系统音量键。"
      />
      <Range label="长按倍速" name="holdSpeed" {...speedRange} unit="×" />
      <Range label="快进与快退" name="seek" min={1} max={90} unit=" 秒" />
      <Range label="隐藏控制栏" name="controls" min={1} max={12} unit=" 秒" />
      <Range label="默认音量" name="volume" min={0} max={1} step={0.05} />
      <Flag label="静音" name="muted" />
    </>
  )
}
function Shortcuts() {
  const p = usePrefs()
  const [binding, select] = useState<Shortcut>()
  useEffect(() => {
    if (!binding) return
    const listener = (e: KeyboardEvent) => {
      if (e.metaKey || e.altKey || e.ctrlKey || e.shiftKey || !e.code || e.code === 'Tab') return
      e.preventDefault()
      if (e.code !== 'Escape') {
        const found = (Object.keys(p.shortcuts) as Shortcut[]).find(
          (k) => p.shortcuts[k] === e.code && k !== binding,
        )
        if (found) {
          notify('此键已用于「' + keys[found] + '」')
          return
        }
        updatePrefs({ shortcuts: { ...p.shortcuts, [binding]: e.code } })
      }
      select(undefined)
    }
    window.addEventListener('keydown', listener)
    return () => window.removeEventListener('keydown', listener)
  }, [binding, p.shortcuts])
  return (
    <>
      <div className="row space">
        <h2>键盘快捷键</h2>
        <button
          className="subtle"
          onClick={() => {
            select(undefined)
            updatePrefs({ shortcuts: defaults.shortcuts })
          }}
        >
          恢复默认
        </button>
      </div>
      <p className="hint">点击键位并按下新的单键，按 Esc 取消。快捷键只在播放页生效。</p>
      {(Object.keys(keys) as Shortcut[]).map((k) => (
        <button
          className="option shortcut"
          key={k}
          onClick={() => select(k)}
          onBlur={() => select(undefined)}
        >
          {keys[k]}
          <kbd>{binding === k ? '请按键…' : keyName(p.shortcuts[k])}</kbd>
        </button>
      ))}
    </>
  )
}

function ProxyOption() {
  const prefs = usePrefs()
  const cap = useData<{ proxy: boolean }>('capabilities')
  const [checking, wait] = useState(false)
  return (
    <>
      <Option
        label="资料请求使用本机代理"
        hint={
          cap.data?.proxy
            ? '仅用于番剧资料与规则仓库，视频直连使用当前设备的网络设置。'
            : '在运行服务的电脑配置 KAZUMI_HTTP_PROXY 后可用。'
        }
      >
        <input
          type="checkbox"
          role="switch"
          checked={prefs.catalogProxy}
          disabled={checking || (!prefs.catalogProxy && !cap.data?.proxy)}
          onChange={async (e) => {
            if (!e.target.checked) {
              updatePrefs({ catalogProxy: false })
              return
            }
            wait(true)
            try {
              await request('proxy-test')
              if (updatePrefs({ catalogProxy: true })) notify('已通过代理读取 Bangumi 资料')
            } catch (err) {
              notify('代理连接失败 · ' + message(err))
            } finally {
              wait(false)
            }
          }}
        />
      </Option>
      {checking && <p className="hint">正在连接 Bangumi…</p>}
      {cap.error && <Load {...cap} />}
    </>
  )
}
function Network() {
  const p = usePrefs()
  return (
    <>
      <h2>播放连接</h2>
      {cloud ? (
        <p className="hint">
          默认由设备直连 HTTPS
          视频。遇到跨域限制时，可在播放器中选「服务器中转」。中转会消耗服务器流量。需要来源播放器时，请打开来源页。
        </p>
      ) : hosted ? (
        <p className="hint">
          线上版由浏览器直连 HTTPS
          视频源，也可直接打开本地文件。需要动态解析、本机中转、局域网投屏或一起看时，请使用本机版。
        </p>
      ) : (
        <>
          <Option label="首选播放方式">
            <Picker label="首选播放方式" value={p.directOnly ? 'direct' : 'relay'}
              options={[['direct', '设备直连'], ['relay', '本机中转']]}
              onChange={value => updatePrefs({ directOnly: value === 'direct' })} />
          </Option>
          <p className="hint">
            直连时，设备直接向视频源请求视频。中转时，本机服务代为拉取并转发，会消耗运行服务的机器的上下行带宽。两种方式都会使用观看设备的网络流量。
          </p>
          <Flag
            label="允许动态解析"
            name="webResolver"
            hint="静态解析失败时，在本机临时的独立 Chromium 中打开来源页面，获取可公开播放的媒体地址。仅对可信来源启用。"
          />
        </>
      )}
      <h2>数据与图片</h2>
      {cloud && (
        <p className="hint">公开资料由 Bangumi 或其镜像提供，热播榜来自 Kazumi。番映账号与 Bangumi 账户分别使用。</p>
      )}
      {!hosted && <ProxyOption />}
      {!cloud && <Flag label="使用 Kazumi 热播数据" name="bgmMirror" hint="关闭时由 Bangumi 提供热播榜" />}
      <Flag label="规则仓库使用 GitCode 镜像" name="ruleMirror" />
      <Flag label="检查已安装规则的新版本" name="ruleCheck" hint="打开视频源时显示可用更新，保留手动编辑" />
      <Flag
        label="通过图片镜像读取封面"
        name="imageMirror"
        hint="将公开封面地址发送至 wsrv.nl，失败后回退至原图"
      />
      {!hosted && (
        <>
          <h2>一起看</h2>
          <RoomSettings />
        </>
      )}
    </>
  )
}
export function RoomSettings() {
  const p = usePrefs()
  return (
    <>
      <label className="form-field">
        昵称
        <input
          placeholder="在加入房间时填写"
          maxLength={32}
          value={p.userName}
          onChange={(e) => updatePrefs({ userName: e.target.value })}
        />
      </label>
      <label className="form-field">
        Syncplay 服务器
        <input
          value={p.syncEndpoint}
          onChange={(e) => updatePrefs({ syncEndpoint: e.target.value })}
          placeholder="syncplay.pl:8996"
          maxLength={200}
        />
      </label>
    </>
  )
}

function SessionLog() {
  const [open, show] = useState(false)
  const logs = useLog()
  return (
    <>
      <Choice
        label="日志等级"
        name="logLevel"
        values={[
          ['off', '关闭'],
          ['error', '仅错误'],
          ['all', '全部'],
        ]}
      />
      <button className="option shortcut" onClick={() => show(true)}>
        查看日志 · {logs.length} 条<ChevronRight size={17} />
      </button>
      {open && (
        <Modal title="本次运行日志" close={() => show(false)} large>
          <p className="hint">本标签页最多保留 120 条操作状态。刷新后清空，无痕观看期间暂停记录。</p>
          {logs.length ? (
            <>
              <div className="row">
                <button
                  className="btn secondary"
                  onClick={() => saveFile(JSON.stringify(logs, null, 2), 'kazumi-log.json')}
                >
                  导出日志
                </button>
                <button className="subtle" onClick={clearLog}>
                  清空日志
                </button>
              </div>
              {logs.map((item, i) => (
                <div className="option" key={item.at + '-' + i}>
                  <span>
                    {item.operation}
                    <small>
                      {new Date(item.at).toLocaleTimeString()}
                      {item.ms ? ' · ' + item.ms + ' ms' : ''}
                    </small>
                  </span>
                  <span className={item.failed ? 'danger' : ''}>{item.result}</span>
                </div>
              ))}
            </>
          ) : (
            <p>暂无日志</p>
          )}
        </Modal>
      )}
    </>
  )
}
function Storage() {
  const { saved } = useArchive()
  async function purge() {
    if (!await confirmAction('移除此浏览器内的全部已完成视频缓存？', '移除视频缓存')) return
    try {
      for (const item of saved) await removeSaved(item.id)
      notify('已移除离线视频')
    } catch (e) {
      notify(message(e))
    }
  }
  return (
    <>
      <h2>下载</h2>
      <Range name="parallel" label="同时下载剧集" min={1} max={4} />
      <Range name="downloadThreads" label="每集并发分片" min={1} max={8} />
      <a className="option" href="#/downloads">
        离线缓存 · {bytesText(saved.reduce((n, r) => n + r.bytes, 0))}
        <ChevronRight size={16} />
      </a>
      <button className="option shortcut" onClick={purge} disabled={!saved.length}>
        清除已完成的视频缓存
      </button>
      <h2>海报</h2>
      <Flag
        label="离线保留浏览过的海报"
        name="cacheCovers"
        hint="在设备上保存最近加载的 180 张 Bangumi 海报，图片镜像和无痕观看除外。"
      />
      <button
        className="option shortcut"
        disabled={!available()}
        onClick={async () => {
          if (!await confirmAction('移除本网站保存的海报？视频缓存和清单不受影响。', '移除海报')) return
          try {
            await caches.delete('kazumi-posters-v1')
            notify('海报缓存已清空')
          } catch (e) {
            notify(message(e))
          }
        }}
      >
        清空海报缓存
      </button>
      <h2>诊断日志</h2>
      <SessionLog />
      <h2>隐私</h2>
      <Flag
        label="无痕观看"
        name="privateMode"
        hint="暂停搜索和观看记录，隐藏首页续播。手动收藏与下载仍会保留。"
      />
      <button
        className="option shortcut"
        onClick={async () => {
          if (await confirmAction('清除本地搜索记录？', '清空搜索记录')) {
            setRecent([])
            notify('已清空搜索记录')
          }
        }}
      >
        清空搜索记录
      </button>
      <button
        className="option shortcut"
        onClick={async () => {
          if (await confirmAction('清空观看历史？下次合并时会同步本次清除。', '清空观看记录') && removeHistory())
            notify('观看记录已清空')
        }}
      >
        清空观看记录
      </button>
      <button
        className="option shortcut"
        onClick={async () => {
          if (await confirmAction('恢复界面、网络与播放偏好？清单、规则、屏蔽词和观看记录会保留。', '恢复默认偏好')) {
            const { muteWords, ...rest } = defaults
            if (updatePrefs(rest)) notify('偏好已恢复')
          }
        }}
      >
        恢复默认偏好
      </button>
    </>
  )
}
function Diagnostics() {
  const [display, set] = useState('')
  const [decode, report] = useState('')
  useEffect(() => {
    let alive = true,
      frames = 0,
      start = 0
    function frame(t: number) {
      if (!alive) return
      if (!start) start = t
      if (t - start > 850) {
        set(Math.round((frames * 1000) / (t - start)) + ' 帧/秒')
        return
      }
      frames++
      requestAnimationFrame(frame)
    }
    requestAnimationFrame(frame)
    const missing = '由浏览器自动选择'
    if (!navigator.mediaCapabilities?.decodingInfo) report(missing)
    else
      navigator.mediaCapabilities
        .decodingInfo({
          type: 'file',
          video: {
            contentType: 'video/mp4; codecs="avc1.640028"',
            height: 1080,
            width: 1920,
            framerate: 24,
            bitrate: 6000000,
          },
        })
        .then(
          (info) => {
            if (alive)
              report(
                info.supported
                  ? info.powerEfficient
                    ? '支持 · 预测低功耗'
                    : info.smooth
                      ? '支持 · 预测流畅'
                      : '支持'
                  : '未报告支持',
              )
          },
          () => {
            if (alive) report(missing)
          },
        )
    return () => {
      alive = false
    }
  }, [])
  return (
    <>
      <div className="option">
        <span>浏览器画面刷新</span>
        <span>{display || '正在采样…'}</span>
      </div>
      <div className="option">
        <span>H.264 1080p 解码</span>
        <span>{decode}</span>
      </div>
      <p className="hint">
        采样来自当前页面，硬件加速和实际刷新率由系统与浏览器决定。低功耗预测不能确认实际使用的解码器。
      </p>
    </>
  )
}
function SourceLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a className="option" href={href} target="_blank" rel="noreferrer">
      {children}
      <ArrowUpRight size={17} />
    </a>
  )
}
function About() {
  const [native, ask] = useState(false),
    [found, ready] = useState(false),
    [checking, wait] = useState(false)
  const [version, set] = useState('')
  const [hash, setHash] = useState('')
  const loaded = document.querySelector<HTMLMetaElement>('meta[name="fanying-build"]')?.content
  const latest = useData<{ version: string; link: string }>('releases', {}, native)
  useEffect(() => {
    fetch('/version.json', { cache: 'no-store' })
      .then((r) => r.json())
      .then((v) => { set(v.version); setHash(v.hash) })
      .catch(() => set('离线'))
  }, [])
  async function check() {
    wait(true)
    try {
      const result = await checkUpdate()
      ready(result)
      if (!result) notify('当前已是最新版本')
    } catch (e) {
      notify(message(e))
    } finally {
      wait(false)
    }
  }
  return (
    <>
      <h2 className="row">
        <Clapperboard />
        {siteName} <small>{version}</small>
      </h2>
      {cloud && loaded && (
        <div className="hint build-info">
          当前页面 <code>{loaded}</code><br />
          服务器 <code>{hash || '暂未获取'}</code>
          {hash && hash !== loaded && (
            <button className="link" onClick={() => location.reload()}>刷新到服务器版本</button>
          )}
        </div>
      )}
      <p className="hint">
        {cloud
          ? '番映基于 Kazumi 原项目开发。番单和观看进度按网站账号自动同步。'
          : hosted
            ? '番映线上版。清单和播放进度保存在当前浏览器。'
            : '番映本机版。'}
        在 iOS 中可以从
        Safari 分享菜单添加到主屏幕。
      </p>
      <Flag name="autoUpdate" label="有新网页版本时提醒" />
      <button
        className="option shortcut"
        disabled={!available() || checking}
        onClick={() => (found ? activateUpdate() : check())}
      >
        {found ? '刷新并应用新版' : checking ? '正在检查…' : '检查网页更新'}
        <RefreshCw size={17} />
      </button>
      {!native ? (
        <button className="option shortcut" onClick={() => ask(true)}>
          查询 Kazumi 原版发布
          <ChevronRight size={17} />
        </button>
      ) : (
        <Load {...latest}>
          {latest.data && (
            <SourceLink href={latest.data.link}>原版客户端 · {latest.data.version}</SourceLink>
          )}
        </Load>
      )}
      <h2>播放环境</h2>
      <Diagnostics />
      <h2>项目与资料</h2>
      <SourceLink href="https://github.com/mzssbqd/FanYing">番映 FanYing</SourceLink>
      <SourceLink href="https://github.com/Predidit/Kazumi">Kazumi 原项目</SourceLink>
      <SourceLink href="https://github.com/Predidit/KazumiRules">KazumiRules</SourceLink>
      <SourceLink href="https://bgm.tv/">Bangumi 番组计划</SourceLink>
      <SourceLink href="https://github.com/bangumi-data/bangumi-data">
        Bangumi Data · 播放平台资料
      </SourceLink>
      {cloud && (
        <>
          <SourceLink href="https://www.npmjs.com/package/@wan0ge/bangumi-data">动画疯与爱奇艺条目索引 · CC BY 4.0</SourceLink>
          <SourceLink href="https://animeko.org/">Animeko 社区弹幕</SourceLink>
          <SourceLink href="https://ani.gamer.com.tw/">巴哈姆特动画疯</SourceLink>
          <SourceLink href="https://www.bilibili.com/">哔哩哔哩</SourceLink>
          <SourceLink href="https://www.iqiyi.com/">爱奇艺</SourceLink>
        </>
      )}
      <SourceLink href="https://www.dandanplay.com/">弹弹play</SourceLink>
      <SourceLink href="https://github.com/Rhilip/BangumiExtLinker">BangumiExtLinker · 作品编号映射 · CC BY 4.0</SourceLink>
      <SourceLink href="https://www.tvmaze.com/">TVmaze · 横图索引 · CC BY-SA</SourceLink>
      <SourceLink href="https://fanart.tv/">Fanart.tv · 作品背景图</SourceLink>
      <SourceLink href="https://www.themoviedb.org/">
        <img alt="TMDB" width="96" loading="lazy" referrerPolicy="no-referrer"
          src="https://www.themoviedb.org/assets/2/v4/logos/v2/blue_short-8e7b30f73a4020692ccca9c88bafe5dcb6f8a62a4c6bc55cd9ba82bb2cd95f6c.svg" />
      </SourceLink>
      <p className="hint">This product uses the TMDB API but is not endorsed or certified by TMDB.</p>
      <SourceLink href="https://trace.moe/">trace.moe</SourceLink>
      <SourceLink href="https://github.com/bloc97/Anime4K">Anime4K · © 2019 bloc97</SourceLink>
      <a href="/anime4k-license.txt" className="subtle" target="_blank" rel="noreferrer">
        查看 MIT 许可
      </a>
    </>
  )
}
function Overlay() {
  return (
    <>
      <h2>外挂字幕</h2>
      <CaptionOptions />
      <h2>弹幕</h2>
      <Flag name="pauseOnEdit" label="编辑弹幕时暂停播放" />
      <DanmakuOptions />
    </>
  )
}
type AIStatus = { configured: boolean; baseURL: string; model: string }
function AISettings() {
  const status = useData<AIStatus>('ask', { op: 'status' }, true, 6000)
  const [address, setAddress] = useState<string>()
  const [name, setName] = useState<string>()
  const [key, edit] = useState('')
  const [busy, wait] = useState('')
  const [error, fail] = useState('')
  const [result, report] = useState('')
  const saved = status.data
  const baseURL = address ?? saved?.baseURL ?? ''
  const model = name ?? saved?.model ?? ''
  const changed = saved?.configured && baseURL.trim().replace(/\/+$/, '') !== saved.baseURL
  const reuse = saved?.configured && !changed
  const disabled = !!busy || !saved || !model.trim() || !baseURL.trim() || (!reuse && !key.trim())
  function clearResult() {
    fail('')
    report('')
  }
  async function change(op: 'save' | 'delete' | 'test') {
    if (busy || (op !== 'delete' && disabled)) return
    if (op === 'delete' && !await confirmAction('移除后，重新配置才能使用 AI 检索。', '移除配置')) return
    wait(op)
    clearResult()
    try {
      const data = op === 'delete' ? { op } : { op, baseURL: baseURL.trim(), model: model.trim(), key: key.trim() }
      if (op === 'test') {
        const checked = await request<{ elapsed: number }>('ask', data, AbortSignal.timeout(18000))
        report('连接成功 · 工具调用正常 · ' + checked.elapsed + ' ms')
        return
      }
      await request('ask', data, AbortSignal.timeout(8000))
      edit('')
      setAddress(undefined)
      setName(undefined)
      status.retry()
      notify(op === 'save' ? '已保存 AI 设置' : '已移除 AI 配置')
    } catch (e) {
      fail(message(e))
    } finally {
      wait('')
    }
  }
  return <>
    <h2>AI 设置</h2>
    <form className="ai-settings" autoComplete="off" onChange={clearResult}
      onSubmit={e => { e.preventDefault(); void change('save') }}>
      <div className="ai-service">
        <Sparkles size={21} /><strong>模型服务</strong>
        <span>{status.loading ? '读取中…' : status.error ? '读取失败' : saved?.configured ? '已配置' : '未配置'}</span>
      </div>
      <p>支持兼容 OpenAI Chat Completions 的服务。请选择能调用工具并输出 JSON 的模型。</p>
      <label htmlFor="ai-address">API 地址</label>
      <input id="ai-address" type="url" autoComplete="off" spellCheck={false} autoCapitalize="none"
        placeholder="https://api.example.com/v1" maxLength={1024} disabled={!!busy || !saved}
        value={baseURL} onChange={e => setAddress(e.target.value)} />
      <p>填写公网 HTTPS 基础地址或完整的 /chat/completions 地址。仅使用你信任的服务。</p>
      <label htmlFor="ai-key">API Key</label>
      <input id="ai-key" type="password" autoComplete="off" spellCheck={false} autoCapitalize="none"
        placeholder={changed ? '地址已更改，请重新填写密钥' : reuse ? '已保存，留空沿用原密钥' : '粘贴服务商提供的密钥'}
        maxLength={2048} value={key} disabled={!!busy || !saved} onChange={e => edit(e.target.value)} />
      <label htmlFor="ai-model">模型名称</label>
      <input id="ai-model" type="text" autoComplete="off" spellCheck={false} autoCapitalize="none"
        placeholder="填写服务商提供的模型 ID" maxLength={160} value={model}
        disabled={!!busy || !saved} onChange={e => setName(e.target.value)} />
      <p>测试会向当前地址发送一条简短请求，可能产生少量费用。点击保存后，找番和追问才会使用新配置。</p>
      <div className="ai-controls">
        <button className="btn secondary" type="button" disabled={disabled} onClick={() => change('test')}>
          {busy === 'test' ? '正在测试…' : '测试连接'}
        </button>
        <button className="btn primary" disabled={disabled}>{busy === 'save' ? '保存中…' : '保存设置'}</button>
        {saved?.configured && <a href="#/ask">去找番 <ChevronRight size={16} /></a>}
      </div>
      {status.error && <p role="alert">{status.error} <button type="button" onClick={status.retry}>重试</button></p>}
      {error && <p role="alert">{error}</p>}
      {result && <p role="status"><Check size={16} />{result}</p>}
      <div className="ai-privacy">
        <p>{cloud ? '密钥按账号加密保存在服务器上，同一账号可跨设备使用。' : '密钥仅保留在本机服务内存中，重启后需重新填写。'}</p>
        {saved?.configured && <button type="button" disabled={!!busy} onClick={() => change('delete')}>移除配置</button>}
      </div>
    </form>
  </>
}
const sections = {
  ai: AISettings,
  appearance: Appearance,
  rules: Rules,
  player: Player,
  overlay: Overlay,
  keys: Shortcuts,
  network: Network,
  sync: Sync,
  storage: Storage,
  about: About,
}
export function Settings({ params }: { params: URLSearchParams }) {
  const mode = useContext(SearchMode)
  const visible = groups.filter(([id]) => id !== 'ai' || mode)
  const tab = visible.find(([key]) => key === params.get('tab'))?.[0] || 'appearance'
  const View = sections[tab]
  useEffect(() => {
    const el = document.querySelector<HTMLElement>('.pref-nav [aria-current]')
    if (el?.parentElement)
      el.parentElement.scrollLeft = Math.max(0, el.offsetLeft - el.parentElement.clientWidth / 2)
  }, [tab])
  return (
    <div className="wrap settings">
      <PageHeading>设置</PageHeading>
      <div className="settings-layout">
        <nav className="pref-nav" aria-label="设置分类">
          {visible.map(([key, label, Icon]) => (
            <a href={'#/settings?tab=' + key} aria-current={tab === key ? 'page' : undefined} key={key}>
              <Icon />
              {label}
            </a>
          ))}
        </nav>
        <section className="panel-options">
          <View />
        </section>
      </div>
    </div>
  )
}
