export function isPlaylist(url: string, contentType = '') {
  return /mpegurl/i.test(contentType) || /\.m3u8(?:[?#]|$)/i.test(url)
}
function attr(line: string, key: string) {
  const match = new RegExp('(?:[:,])' + key + '=(?:"([^"]+)"|([^,\\s]+))').exec(line)
  return match?.[1] ?? match?.[2]
}
// Select one rendition, preserving its associated audio and subtitle groups.
export function offlineList(
  text: string,
  base: string,
  save: (url: string, playlist: boolean) => string,
  preferredHeight = 0,
) {
  const lines = text
    .trim()
    .split(/\r?\n/)
    .map((x) => x.trim())
  if (lines[0] !== '#EXTM3U') throw Error('无效的 HLS 播放列表')
  if (lines.some((l) => /^#EXT-X-(SESSION-)?KEY:/.test(l) && attr(l, 'METHOD') !== 'NONE'))
    throw Error('受保护或加密的播放列表不支持离线缓存')
  const tracks = lines.flatMap((line, i) => {
    if (!line.startsWith('#EXT-X-STREAM-INF:')) return []
    return [
      {
        line,
        url: lines[i + 1],
        height: Number(attr(line, 'RESOLUTION')?.split('x')[1] || 0),
        bitrate: Number(attr(line, 'BANDWIDTH') || 0),
      },
    ]
  })
  const child = (url: string, list: boolean) => {
    const absolute = new URL(url, base)
    if (!/^https?:$/.test(absolute.protocol) || absolute.username || absolute.password)
      throw Error('播放列表包含不支持的地址')
    return save(absolute.href, list)
  }
  const replace = (line: string, list: boolean) =>
    line.replace(/URI="([^"]+)"/g, (_, url) => 'URI="' + child(url, list) + '"')
  if (tracks.length) {
    const best = tracks.sort((a, b) => b.bitrate - a.bitrate)
    const chosen = best.find((t) => preferredHeight && t.height === preferredHeight) || best[0]
    const media = lines.filter(
      (l) =>
        l.startsWith('#EXT-X-MEDIA:') && attr(l, 'GROUP-ID') === attr(chosen.line, attr(l, 'TYPE') || ''),
    )
    if (!chosen.url || chosen.url.startsWith('#')) throw Error('HLS 画质信息不完整')
    return [
      '#EXTM3U',
      ...lines.filter((l) => l.startsWith('#EXT-X-VERSION:')),
      ...media.map((l) => replace(l, true)),
      chosen.line,
      child(chosen.url, true),
      '',
    ].join('\n')
  }
  if (!lines.some((l) => l === '#EXT-X-ENDLIST')) throw Error('直播或未结束的播放列表无法缓存')
  if (!lines.some((l) => l && !l.startsWith('#'))) throw Error('播放列表为空')
  return (
    lines
      .map((line) => {
        if (!line.startsWith('#')) return line ? child(line, false) : line
        if (/^#EXT-X-(PRELOAD-HINT|PART|RENDITION-REPORT|SERVER-CONTROL):/.test(line)) return ''
        if (/^#EXT-X-(MAP|KEY):/.test(line)) return replace(line, false)
        if (line.includes('URI=')) throw Error('播放列表有不支持的外部依赖')
        return line
      })
      .join('\n') + '\n'
  )
}
