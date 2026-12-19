import { useContext, useEffect, useRef, useState } from 'react'
import { ArrowUp, ChevronDown, ChevronRight, MessageCirclePlus, Play, Sparkles, Square, Star, X } from 'lucide-react'
import type { Answer } from '../../server/ask/answer.ts'
import type { Series } from '../../server/ask/series.ts'
import type { Show } from '../data/model.ts'
import { usePrefs } from '../data/store.ts'
import type { Turn } from '../../server/ask-api.ts'
import { useView } from '../data/navigation.ts'
import { request, message, useData } from '../data/request.ts'
import { Back, Cover, href } from './shared.tsx'
import { SearchMode } from './search.tsx'
import mascot from './xiaoying.webp'
import './ask.css'

const examples = [
  '女孩躲在纸箱里弹吉他，是哪部番？',
  '想看轻松一点的校园番，有什么推荐？',
  '《摇曳露营》还有下一季吗？',
]
type Exchange = { question: string; answer: Answer }
function historyOf(turns: Exchange[]): Turn[] {
  const day = new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10)
  return turns.slice(-3).map(({ question, answer }) => {
    // After a series overview, “next season” refers to the latest season that has started.
    const latest = !answer.query?.season && answer.series?.main.findLast(r => r.show.date && r.show.date <= day)
    return {
      question, reply: answer.reply,
      items: (latest ? [latest] : answer.items).map(({ show }) => ({ id: show.id, title: show.title.slice(0, 128) })),
    }
  })
}

function SeriesGuide({ series, day, select }: { series: Series; day: string; select: (title: string) => void }) {
  const { main, seasonCount, extras } = series
  const { ratings } = usePrefs()
  const started = main.filter(({ show }) => show.date && show.date <= day)
  const aired = seasonCount ? new Set(started.map(row => row.season)).size : started.length
  const unit = seasonCount ? '季' : '部'
  const count = seasonCount || main.length
  const title = main[0].show.title
  function entry(show: Show, season = 0) {
    const canPlay = !!show.date && show.date <= day
    const date = !show.date ? '日期待定' : canPlay ? show.date.slice(0, 7).replace('-', '.') : show.date + ' 预计'
    const split = season && main.filter(r => r.season === season).length > 1
    const part = split && show.title.match(/part\.?\s*\d+|完结篇.*|完結編.*/i)?.[0]
    const label = season ? '第 ' + season + ' 季' + (part ? ' · ' + part : '') : show.title
    return <div className="ask-installment" key={show.id}>
      <a className="ask-poster" href={href(show)} aria-label={show.title + ' 详情'}><Cover show={show} /></a>
      <div>
        <a className="ask-name" href={href(show)} title={show.title}>{label}</a>
        <small>{[date, show.eps > 0 && show.eps + ' 集', ratings && canPlay && !!show.score && '★ ' + show.score.toFixed(1)]
          .filter(Boolean).join(' · ')}</small>
        <div className="ask-actions">
          {canPlay && <a href={'#/play/' + show.id} aria-label={'播放 ' + show.title}><Play size={11} fill="currentColor" />播放</a>}
          <a href={href(show)}>详情</a>
          <button onClick={() => select(show.title)}>{season ? '问这季' : '问这部'}</button>
        </div>
      </div>
    </div>
  }
  return <section className="ask-series" aria-label="系列指南">
    <header>
      <strong>{title}</strong>
      <span>{series.partial ? '查到 ' : '正篇 '}{count} {unit}{aired > 0 && aired < count && ' · 已开播 ' + aired + ' ' + unit}</span>
    </header>
    <div className="ask-season-grid">{main.map(({ show, season }) => entry(show, season))}</div>
    {!!extras.length && <details>
      <summary>其他相关作品 · {extras.length} 部</summary>
      <div className="ask-season-grid">{extras.map(show => entry(show))}</div>
    </details>}
  </section>
}

function ResponseBubble({ answer, select }: { answer: Answer; select: (title: string) => void }) {
  const { items, schedule, series } = answer
  const cards = answer.display !== 'text' && !series && items.length > 0
  const day = new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10)
  return <div className="ask-reply">
    <img className="ask-face" src={mascot} alt="小映" />
    <div className="ask-content">
      <div className="ask-bubble">
        <p>{answer.reply}</p>
        {schedule && <div className="ask-air">
          {schedule.latest && <span>最近放送　{schedule.latest}</span>}
          <span>下次放送　{schedule.next || '暂未查到日期'}</span>
        </div>}
        {answer.offline && <small>在线资料暂时不完整，稍后可以再查一次。</small>}
      </div>
      {series && <SeriesGuide series={series} day={day} select={select} />}
      {cards && <div className="ask-cards">
        {items.map(({ show }) => <article key={show.id}>
          <a className="ask-poster" href={href(show)} aria-label={show.title + ' 详情'}><Cover show={show} /></a>
          <div>
            <a className="ask-name" href={href(show)}>{show.title}</a>
            <p>{!!show.score && <b><Star size={12} fill="currentColor" /> {show.score.toFixed(1)}</b>}
              {[show.date?.slice(0, 4), show.kind, show.eps > 0 && show.eps + ' 集'].filter(Boolean).join(' · ')}</p>
            <div className="ask-actions">
              {show.date && show.date <= day &&
                <a href={'#/play/' + show.id}><Play size={12} fill="currentColor" />播放</a>}
              <a href={href(show)}>详情</a>
              {items.length > 1 && <button onClick={() => select(show.title)}>问这部</button>}
            </div>
          </div>
        </article>)}
      </div>}
      {cards && !answer.query?.title && !answer.query?.season && <details className="ask-proof">
        <summary>依据与检索过程</summary>
        {items.map(({ show, source, evidence }) => <div key={show.id}>
          <a href={href(show)}>{evidence} · {show.title} #{show.id}</a>
          {source.id !== show.id && <a href={href(source)}>系列简介 · {source.title}</a>}
          {source.summary && <p>{source.summary}</p>}
        </div>)}
        {answer.subject && <p>{answer.query.intent === 'similar' ? '站内相似题材' :
          answer.query.intent === 'airing' ? 'Bangumi 正片放送表' : 'Bangumi 关联条目'} · {answer.subject}</p>}
        <pre>{JSON.stringify({ searchAnime: answer.query, candidates: answer.candidates,
          selected: items.map(r => r.show.id), usage: answer.usage }, null, 2)}</pre>
      </details>}
    </div>
  </div>
}

export default function Ask({ term }: { term?: string }) {
  const mode = useContext(SearchMode)
  const key = useData<{ configured: boolean }>('ask', { op: 'status' }, true, 6000)
  const ready = key.data?.configured
  const [turns, save] = useView<Exchange[]>('ask-turns', [])
  const [text, edit] = useView('ask-text', '')
  const [folded, fold] = useView('ask-folded', false)
  const [error, fail] = useState('')
  const [pending, wait] = useState('')
  const current = useRef<AbortController | null>(null)
  const field = useRef<HTMLInputElement>(null)
  const log = useRef<HTMLDivElement>(null)
  const last = turns.at(-1)?.answer
  const subject = last?.items.length === 1 && last.items[0].show
  useEffect(() => () => current.current?.abort(), [])
  useEffect(() => {
    if (!ready || !term || mode?.pending !== term) return
    mode.consume()
    fold(false)
    if (!turns.length && !current.current) void submit(term)
  }, [ready, term, mode?.pending])
  useEffect(() => {
    if (folded || !log.current) return
    const el = log.current
    const response = el.lastElementChild
    if (last?.series && !pending && response)
      el.scrollTop += response.getBoundingClientRect().top - el.getBoundingClientRect().top - 8
    else el.scrollTop = term && turns.length <= 1 && !pending ? 0 : el.scrollHeight
  }, [pending, turns.length, folded])
  function cancel() {
    current.current?.abort()
    current.current = null
    wait('')
  }
  async function submit(input: string) {
    const question = input.trim()
    if (!question || current.current) return
    if (question.length > 240) { fail('问题有点长，请精简到 240 字以内。'); return }
    const controller = new AbortController()
    current.current = controller
    wait(question)
    edit('')
    fail('')
    try {
      const answer = await request<Answer>('ask', { question, history: historyOf(turns) },
        AbortSignal.any([controller.signal, AbortSignal.timeout(18000)]))
      if (!controller.signal.aborted) save([...turns, { question, answer }].slice(-30))
    } catch (error) {
      if (!controller.signal.aborted) {
        fail(message(error))
        edit(question)
      }
    } finally {
      if (!controller.signal.aborted) cancel()
    }
  }
  function fill(question: string) {
    edit(question)
    field.current?.focus()
  }
  const welcome = !term && !turns.length && !pending
  return <section className={'ask-chat ' + (term ? 'ask-inline' : 'ask-room wrap')} aria-label={term ? 'AI 检索结果' : 'AI 找番'}>
    <header className="ask-head">
      {term ? <Sparkles size={17} /> : <Back />}
      <strong>{term ? 'AI 检索' : 'AI 找番'}</strong>
      <span>小映</span>
      {term ? <button aria-expanded={!folded} onClick={() => fold(!folded)}>
        {folded ? '展开' : '收起'}<ChevronDown size={16} />
      </button> : <button onClick={() => { cancel(); save([]); fill(''); fail('') }}>
        <MessageCirclePlus size={17} />新对话
      </button>}
    </header>
    {!folded && !ready && <div className={'ask-reply ask-setup' + (term ? '' : ' ask-welcome')}>
      <img className="ask-face" src={mascot} alt="小映" />
      <div className="ask-bubble">
        {key.loading ? '正在读取 AI 设置…' : key.error ? <>{key.error} <button onClick={key.retry}>重试</button></> :
          <>先设置好模型和密钥，就能和我一起找番啦。<a href="#/settings?tab=ai">去设置 <ChevronRight size={16} /></a></>}
      </div>
    </div>}
    {!folded && ready && <>
      <div className="ask-log" ref={log} role="log" aria-label="对话">
        {welcome && <div className="ask-welcome">
          <div className="ask-intro">
            <img src={mascot} alt="" />
            <div className="ask-greeting"><strong>嗨，我是小映！</strong>
              <p>记得一个镜头，也能一起找番。<br />剧情、续集都可以问我。</p>
            </div>
          </div>
          <div className="ask-examples">
            {examples.map(q => <button key={q} onClick={() => fill(q)}>{q}<ChevronRight size={16} /></button>)}
          </div>
        </div>}
        {term && !pending && !turns.length && !error && <button className="ask-retry" onClick={() => submit(term)}>让小映搜一下「{term}」</button>}
        {turns.map(({ question, answer }, i) => <div key={i}>
          {(!term || i > 0 || term !== question) && <div className="ask-user">{question}</div>}
          <ResponseBubble answer={answer} select={title => fill('《' + title + '》')} />
        </div>)}
        {pending && <>
          {pending !== term && <div className="ask-user">{pending}</div>}
          <div className="ask-reply">
            <img className="ask-face" src={mascot} alt="小映" />
            <div className="ask-bubble ask-loading">小映正在查资料<span>…</span></div>
          </div>
        </>}
        {error && <p role="alert">{error} <a href="#/settings?tab=ai">AI 设置</a></p>}
      </div>
      <div className="ask-compose">
        {!pending && subject && !text && <div className="ask-prompts">
          {['还有下一季吗？', '最新集什么时候更新？', '有类似的番吗？'].map(q =>
            <button key={q} onClick={() => submit(q)}>{q}</button>)}
        </div>}
        <form onSubmit={e => { e.preventDefault(); void submit(text) }}>
          <input ref={field} aria-label={term ? '继续提问' : '和小映聊天'} autoComplete="off" maxLength={240}
            placeholder={term || last ? '继续问小映…' : '聊聊你想看的番…'}
            readOnly={!!pending} value={text} onChange={e => edit(e.target.value)} />
          {text && <button type="button" aria-label="清空输入" onClick={() => fill('')}><X size={17} /></button>}
          {pending ? <button className="ask-send" type="button" aria-label="停止回答" onClick={() => { edit(pending); cancel() }}>
            <Square size={14} fill="currentColor" /></button> :
            <button className="ask-send" aria-label="发送" disabled={!text.trim()}><ArrowUp size={20} /></button>}
        </form>
        {!term && <small>会将本次问题和最近三轮对话发给你设置的模型，请勿填写个人信息。</small>}
      </div>
    </>}
  </section>
}
