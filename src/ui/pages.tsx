import { lazy, Suspense } from 'react'
import { Settings } from './settings.tsx'
import { Downloads } from './downloads.tsx'
import { Detail } from './detail.tsx'
import { WatchPage } from '../player/watch.tsx'
import { Back, Empty } from './shared.tsx'
import { History, Shelf } from './collection.tsx'
import { Search, Calendar } from './search.tsx'

const Ask = import.meta.env.MODE !== 'sites' ? lazy(() => import('./ask.tsx')) : null
const Center = import.meta.env.MODE === 'cloud' ? lazy(() => import('./center.tsx')) : null

export function Pages({ page, id, params, ai }: { ai?: boolean; page: string; id: number; params: URLSearchParams }) {
  if (page === 'my' && Center)
    return (
      <Suspense fallback={<p className="wrap">正在打开个人中心…</p>}>
        <Center />
      </Suspense>
    )
  switch (page) {
    case 'shelf':
      return <Shelf params={params} />
    case 'play':
      return <WatchPage id={id} params={params} />
    case 'open':
      return <WatchPage id={0} params={params} />
    case 'show':
      return <Detail id={id} />
    case 'settings':
      return <Settings params={params} />
    case 'downloads':
      return <Downloads />
    case 'rules':
      // Bookmarks and previous player versions still use #/rules.
      return <Settings params={new URLSearchParams([['tab', 'rules'], ...params])} />
    case 'history':
      return <History />
    case 'ask':
      if (ai === undefined) return <p className="wrap">正在检查检索服务…</p>
      if (Ask && ai)
        return <Suspense fallback={<p className="wrap">正在打开 AI 检索…</p>}><Ask /></Suspense>
      return <div className="wrap"><Empty title="AI 检索未启用"><a className="btn secondary" href="#/search">普通搜索</a></Empty></div>
    case 'search':
      return <Search params={params} ai={ai} />
    case 'calendar':
      return <Calendar />
    default:
      return (
        <div className="wrap">
          <Back />
          <Empty title="找不到这个页面">
            <a className="btn primary" href="#/home">
              回到首页
            </a>
          </Empty>
        </div>
      )
  }
}
