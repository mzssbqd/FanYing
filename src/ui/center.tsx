import { useEffect, useMemo, useState } from 'react'
import {
  ChevronRight, CirclePlay, Cloud, Film, HardDriveDownload, History, Library,
  Puzzle, Settings2, SlidersHorizontal,
} from 'lucide-react'
import { account } from '../data/account.ts'
import { ServerBackup } from './server-backup.tsx'
import { PersonalCard } from './personal.tsx'
import { siteTitle } from '../data/brand.ts'
import { bundledCover, prettyTime, type Watch } from '../data/model.ts'
import { overview } from '../data/overview.ts'
import { useLibrary, useLibraryBlocked, usePrefs } from '../data/store.ts'
import { PageHeading, resumeLink } from './shared.tsx'
import { Dav } from './sync.tsx'
import './center.css'

const shortcuts = [
  ['shelf', '我的番单', Library],
  ['downloads', '离线缓存', HardDriveDownload],
  ['settings?tab=rules', '视频源', Puzzle],
  ['settings?tab=sync', '同步与备份', Cloud],
  ['settings?tab=storage', '缓存与隐私', SlidersHorizontal],
  ['settings', '设置', Settings2],
] as const

function Recent({ watch }: { watch: Watch }) {
  const { show, entry, seconds, duration, complete } = watch
  // Opening the center should not disclose viewed titles to image hosts.
  const poster = bundledCover(show.id)
  return (
    <a className="center-record" href={resumeLink(watch)}>
      <span className="center-art">
        {poster ? <img alt="" src={poster} /> : <Film aria-hidden />}
      </span>
      <div>
        <h3>{show.title}</h3>
        <p>{entry.label} · {complete ? '已看完' : prettyTime(seconds) + (duration ? ' / ' + prettyTime(duration) : '')}</p>
        {!!duration && <progress aria-label="播放进度" max={duration} value={Math.min(seconds, duration)} />}
      </div>
      <CirclePlay aria-hidden size={25} />
    </a>
  )
}

export default function Center() {
  useEffect(() => {
    document.title = '个人中心 · ' + siteTitle
    return () => { document.title = siteTitle }
  }, [])
  const [showDav, toggleDav] = useState(false)
  const library = useLibrary()
  const blocked = useLibraryBlocked()
  const { privateMode } = usePrefs()
  const stats = useMemo(() => overview(library), [library])
  return (
    <div className="wrap viewing-center">
      <div className="page-title">
        <PageHeading>个人中心</PageHeading>
        <button
          className="btn secondary"
          aria-expanded={showDav && !blocked}
          disabled={blocked}
          onClick={() => toggleDav(!showDav)}
        >
          <Cloud aria-hidden />
          WebDAV 同步
        </button>
      </div>
      <PersonalCard />
      {!blocked && account && <ServerBackup sync={account} />}
      {showDav && !blocked && (
        <section className="center-dav panel-options backup" aria-label="外部 WebDAV">
          <Dav personal />
        </section>
      )}
      {blocked ? (
        <p role="alert">本地记录无法读取，暂时无法显示观看统计和最近观看。</p>
      ) : (
        <>
          <section className="center-stats" aria-label="观看统计">
            <div className="center-stamp" aria-hidden="true">
              <img src="/symbol.svg" alt="" />
            </div>
            <dl>
              <div><dt>观看作品</dt><dd>{privateMode ? '—' : stats.shows}</dd></div>
              <div><dt>观看集数</dt><dd>{privateMode ? '—' : stats.episodes}</dd></div>
              <div><dt>追番</dt><dd>{stats.following}</dd></div>
              <div><dt>喜欢</dt><dd>{stats.favorites}</dd></div>
            </dl>
          </section>
          <p className="hint center-caption">
            {privateMode
              ? '已开启无痕观看，观看统计和最近观看已隐藏。'
              : '观看作品包含标为看过的番剧和有播放记录的作品，同一部只计一次。观看集数按实际分集记录统计。'}
            暂不支持统计累计观看时长。
          </p>
        </>
      )}
      <div className="center-columns">
        <section>
          <div className="heading">
            <h2><History aria-hidden />最近观看</h2>
            <a className="subtle" href="#/history">观看历史<ChevronRight size={16} /></a>
          </div>
          {blocked ? <p className="hint">无法读取观看历史。</p> : privateMode ? (
            <a className="link" href="#/settings?tab=storage">管理无痕观看</a>
          ) : stats.recent.length ? (
            stats.recent.map((watch) => <Recent key={watch.show.id} watch={watch} />)
          ) : (
            <div className="center-empty">
              <Film size={34} aria-hidden />
              <h3>还没有观看记录</h3>
              <a className="btn secondary" href="#/home">去发现</a>
            </div>
          )}
        </section>
        <section>
          <div className="heading"><h2>常用功能</h2></div>
          <nav aria-label="个人中心常用功能" className="center-tools">
            {shortcuts.map(([path, label, Icon]) => (
              <a href={'#/' + path} key={path}>
                <Icon size={20} aria-hidden />{label}<ChevronRight size={17} aria-hidden />
              </a>
            ))}
          </nav>
          <p className="hint">
            同一网站账号自动同步番单、观看历史和弹幕屏蔽词。坚果云等 WebDAV 备份需手动操作。
            Bangumi 收藏需在<a className="link" href="#/settings?tab=sync">同步与备份</a>中单独连接。
          </p>
        </section>
      </div>
    </div>
  )
}
