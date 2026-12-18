import { Fragment, useState, type ReactNode } from 'react'

function Spoiler({ children }: { children: ReactNode }) {
  const [reveal, set] = useState(false)
  return reveal ? (
    <>{children}</>
  ) : (
    <button className="spoiler" onClick={() => set(true)}>
      点击查看隐藏内容
    </button>
  )
}
const stickers = [
  '(=A=)',
  '(=w=)',
  '(-w=)',
  '(S_S)',
  '(=v=)',
  '(@_@)',
  '(=W=)',
  '(TAT)',
  '(T_T)',
  "(='=)",
  '(=3=)',
  "(= =')",
  '(=///=)',
  '(=.,=)',
  '(:P)',
  '(LOL)',
]
function text(body: string) {
  return body.split(/(\((?:bgm\d{1,3}|musume_\d{1,3}|[^()\n]{2,6})\))/gi).map((value, i) => {
    const bgm = /^\(bgm(\d+)\)$/i.exec(value)
    const sticker = stickers.indexOf(value)
    let src = ''
    if (bgm) {
      const n = Number(bgm[1])
      src =
        'https://bangumi.tv/img/smiles/' +
        (n < 24
          ? 'bgm/' + n + ([11, 23].includes(n) ? '.gif' : '.png')
          : 'tv/' + String(n - 23).padStart(2, '0') + '.gif')
    } else if (/^\(musume_\d+\)$/.test(value))
      src = 'https://lain.bgm.tv/img/smiles/musume/' + value.slice(1, -1) + '.gif'
    else if (sticker >= 0) src = 'https://bangumi.tv/img/smiles/' + (sticker + 1) + '.gif'
    return src ? <img className="emote" loading="lazy" src={src} alt={value} key={i} /> : value
  })
}
function link(raw: string) {
  try {
    const url = new URL(raw.trim())
    if (['https:', 'http:'].includes(url.protocol) && !url.username && !url.password) return url.href
  } catch {
    return
  }
}
// Only the fixed tags below become elements. Unknown markup stays text.
// Linked pictures require a click so comments cannot embed arbitrary trackers.
function parse(body: string, depth = 0, inLink = false): ReactNode {
  if (depth >= 8) return body
  const tags =
    /\[(b|i|u|s|url|user|mask|quote|size|color|img|photo)(?:=([^\]\n]{1,2048}))?\]([\s\S]*?)\[\/\1\]/gi
  const parts: ReactNode[] = []
  let pos = 0
  for (const part of body.matchAll(tags)) {
    if (part.index > pos)
      parts.push(<Fragment key={'text' + pos}>{text(body.slice(pos, part.index))}</Fragment>)
    const tag = part[1].toLowerCase(),
      attr = part[2] || '',
      content = part[3]
    const linked = ['url', 'img', 'photo', 'user'].includes(tag)
    const children = parse(content, depth + 1, inLink || linked)
    const key = part.index
    if (linked) {
      const target =
        tag === 'user'
          ? 'https://bangumi.tv/user/' + encodeURIComponent(attr || content)
          : link(attr || content)
      parts.push(
        target && !inLink ? (
          <a className="link" key={key} target="_blank" rel="noreferrer" href={target}>
            {tag === 'img' || tag === 'photo' ? '查看图片' : children}
          </a>
        ) : (
          <Fragment key={key}>{children}</Fragment>
        ),
      )
    } else if (tag === 'mask') parts.push(<Spoiler key={key}>{children}</Spoiler>)
    else if (tag === 'quote')
      parts.push(
        <span className="quote" key={key}>
          {attr && <b>{attr}　</b>}
          {children}
        </span>,
      )
    else if (tag === 'size' || tag === 'color') {
      const color =
        tag === 'color' && /^(#[0-9a-f]{3}(?:[0-9a-f]{3})?|red|blue|orange|green|grey)$/i.test(attr)
          ? attr
          : undefined
      const fontSize =
        tag === 'size' && /^\d{1,2}$/.test(attr) ? Math.min(22, Math.max(13, Number(attr))) : undefined
      parts.push(
        <span key={key} style={{ color, fontSize }}>
          {children}
        </span>,
      )
    } else {
      const Tag = tag as 'b' | 'i' | 'u' | 's'
      parts.push(<Tag key={key}>{children}</Tag>)
    }
    pos = part.index + part[0].length
  }
  parts.push(<Fragment key={'text' + pos}>{text(body.slice(pos))}</Fragment>)
  return parts
}
export function BBCode({ content }: { content: string }) {
  return <>{parse(content.slice(0, 30000))}</>
}
