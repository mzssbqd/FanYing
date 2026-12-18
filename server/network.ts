import type { LookupAddress } from 'node:dns'
import { lookup as resolve } from 'node:dns/promises'
import { Agent, fetch as netFetch } from 'undici'
import ipaddr from 'ipaddr.js'
import { fetchPublic, type Outbound } from './requests.ts'
export { publicURL, limited, documentRequest, webdav, type Outbound } from './requests.ts'

let usesTun: Promise<boolean> | undefined
export async function allowed(address: string) {
  const ip = ipaddr.process(address)
  if (ip.range() === 'unicast') return true
  // Some system DNS proxies synthesize 198.18/15 for public domains. Only
  // accept mapped domain lookups when the system resolver itself does this.
  if (ip.kind() === 'ipv4' && ip.match(ipaddr.parse('198.18.0.0'), 15)) {
    usesTun ??= resolve('api.bgm.tv', { family: 4 }).then(
      (r) => ipaddr.parse(r.address).match(ipaddr.parse('198.18.0.0'), 15),
      () => false,
    )
    return usesTun
  }
  return false
}
// Pass only the addresses we just checked to Node, including on each redirect.
export async function publicAddresses(records: LookupAddress[]) {
  if (
    !records.length ||
    !(await Promise.all(records.map(({ address }) => allowed(address)))).every(Boolean)
  )
    throw Error('已拒绝非公网地址')
  return records
}
const dispatcher = new Agent({
  connections: 6,
  connect: {
    timeout: 11000,
    // A source can have several public CDN addresses. Let Node retry TCP connection failures
    // within the existing deadline. This never retries an HTTP response or replays a POST.
    autoSelectFamily: true,
    autoSelectFamilyAttemptTimeout: 900,
    lookup(hostname, opts, cb) {
      const family = opts.family === 6 || opts.family === 'IPv6' ? 6 : 4
      resolve(hostname, { family, all: true })
        .then(publicAddresses)
        .then(
          (records) => (opts.all ? cb(null, records) : cb(null, records[0].address, records[0].family)),
          (error) => cb(error, '', 0),
        )
    },
  },
})
export function outgoing(url: string, opts: Outbound = {}, send = netFetch) {
  return fetchPublic(url, opts, async (dest, init) => {
    const load = () => send(dest, { ...init, dispatcher })
    try {
      return await load()
    } catch (e) {
      // Retry a dropped public GET once, using the same URL, redirect policy and deadline.
      const code = e instanceof TypeError ? (e.cause as NodeJS.ErrnoException | undefined)?.code : undefined
      if (
        init.method !== 'GET' ||
        opts.noRedirect ||
        init.headers.authorization ||
        init.signal.aborted ||
        (code !== 'UND_ERR_SOCKET' && code !== 'ECONNRESET' && code !== 'UND_ERR_CONNECT_TIMEOUT')
      )
        throw e
      return load()
    }
  })
}
