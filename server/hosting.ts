import type { IncomingMessage } from 'node:http'
import { fromSiteProxy } from './ingress.ts'
import { publicURL } from './requests.ts'
import { remote, ServiceError } from './metadata.ts'

// The TLS proxy authenticates the owner over a loopback or private Unix socket.
export function siteOrigin(value?: string) {
  const url = publicURL(value || '')
  if (url.protocol !== 'https:' || url.origin !== value)
    throw Error('KAZUMI_PUBLIC_ORIGIN 必须是无路径的 HTTPS 站点地址')
  return url.origin
}
export function checkSiteRequest(req: IncomingMessage, origin: string, unix = false) {
  if (!fromSiteProxy(req, origin, unix)) throw new ServiceError('仅接受本站 HTTPS 请求', 403)
}

// These mirrors handle public metadata only. Sync and private headers never go here.
export function publicCatalog(url: string, options?: RequestInit) {
  const target = new URL(url)
  if (target.origin === 'https://api.bgm.tv' || target.origin === 'https://next.bgm.tv') {
    if (Array.from(new Headers(options?.headers).keys()).some((key) => key !== 'content-type'))
      throw new ServiceError('公开资料查询不能携带个人凭据')
    if (process.env.KAZUMI_CATALOG !== 'official')
      target.host = target.hostname === 'api.bgm.tv' ? 'api.bgmapi.com' : 'api.kazumi.fyi'
  }
  return remote(target.href, options)
}
