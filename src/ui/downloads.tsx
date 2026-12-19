import { useState, useEffect } from 'react'
import { Download, Play, Trash2, X, RotateCcw } from 'lucide-react'
import { notify } from '../data/store.ts'
import { message } from '../data/request.ts'
import { available } from '../data/offline.ts'
import { bytesText, cancel, queue, removeSaved, useArchive, type Saved } from '../player/archive.ts'
import { PageHeading, confirmAction, Cover, Empty } from './shared.tsx'

export const playSaved = (v: Saved) => '#/play/' + v.show.id + '?cache=' + v.id
export function Downloads() {
  const { saved, tasks, loaded } = useArchive()
  const [space, set] = useState(0)
  const used = saved.reduce((sum, v) => sum + v.bytes, 0)
  useEffect(() => {
    navigator.storage?.estimate?.().then(
      ({ quota, usage }) => set((quota || 0) - (usage || 0)),
      () => set(0),
    )
  }, [used])
  const remove = async (v: Saved) => {
    if (!await confirmAction('移除离线缓存「' + v.show.title + ' · ' + v.entry.label + '」？', '移除缓存')) return
    try {
      await removeSaved(v.id)
    } catch (e) {
      notify(message(e))
    }
  }
  return (
    <div className="wrap downloads">
      <div className="page-title">
        <div>
          <PageHeading>离线缓存</PageHeading>
          <p>
            {saved.length} 个视频　已用 {bytesText(used)}
            {space > 0 ? '　浏览器可用约 ' + bytesText(space) : ''}
          </p>
        </div>
        <a className="btn secondary" href="#/open">
          打开视频
        </a>
      </div>
      {tasks.length > 0 && (
        <section>
          <h2>下载队列</h2>
          <p className="muted">请保持网页打开。关闭后，未完成的任务需要重新添加。</p>
          {tasks.map((t) => (
            <div key={t.id} className="download-item">
              <div className="download-main">
                <h3>
                  {t.source.show.title} · {t.source.entry.label}
                </h3>
                <p className="muted">
                  {t.error ||
                    (t.state === 'queued'
                      ? '等待中'
                      : '下载中　' + bytesText(t.bytes) + (t.total ? ' / ' + bytesText(t.total) : ''))}
                </p>
                {t.state === 'saving' && (
                  <progress value={t.total ? t.bytes : undefined} max={t.total || 1} />
                )}
              </div>
              {t.error && (
                <button
                  className="icon"
                  aria-label="重试"
                  onClick={() => {
                    cancel(t.id)
                    queue(t.source)
                  }}
                >
                  <RotateCcw />
                </button>
              )}
              <button className="icon" aria-label="取消下载" onClick={() => cancel(t.id)}>
                <X />
              </button>
            </div>
          ))}
        </section>
      )}
      {loaded && !available() ? (
        <Empty title="离线缓存不可用">需要通过 HTTPS 或本机地址访问，并允许网站使用存储空间。</Empty>
      ) : loaded && !saved.length && !tasks.length ? (
        <Empty title="还没有缓存的视频">
          在播放页打开「缓存」，可将有权保存的视频下载到此浏览器。
          <br />
          <a className="btn primary" href="#/shelf">
            去我的清单
          </a>
        </Empty>
      ) : null}
      {saved.length > 0 && (
        <section>
          <h2>已缓存</h2>
          {saved.map((v) => (
            <div className="download-item" key={v.id}>
              <a className="download-art" href={playSaved(v)}>
                <Cover show={v.show} />
              </a>
              <a className="download-main" href={playSaved(v)}>
                <h3>{v.show.title}</h3>
                <p>
                  {v.entry.label} · {v.entry.rule}
                </p>
                <small className="muted">
                  {bytesText(v.bytes)}
                  {v.tracks ? ' · 含字幕或弹幕' : ''} · {new Date(v.created).toLocaleDateString()}
                </small>
              </a>
              <a className="icon" href={playSaved(v)} aria-label="离线播放">
                <Play />
              </a>
              {!v.hls && (
                <a
                  className="icon"
                  aria-label="另存到文件"
                  download={
                    v.show.title +
                    '-' +
                    v.entry.label +
                    '.' +
                    (v.entry.label.match(/\.(webm|mov|mkv)$/i)?.[1] || 'mp4')
                  }
                  href={v.url}
                >
                  <Download />
                </a>
              )}
              <button className="icon" aria-label="移除缓存" onClick={() => remove(v)}>
                <Trash2 />
              </button>
            </div>
          ))}
        </section>
      )}
    </div>
  )
}
