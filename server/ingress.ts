import type { IncomingMessage } from 'node:http'

// Both private listeners accept only the local TLS proxy for the configured origin.
export function fromSiteProxy(req: IncomingMessage, origin: string, unix: boolean) {
  return (
    (unix ? req.socket.remoteAddress === undefined : req.socket.remoteAddress === '127.0.0.1') &&
    req.headers['x-forwarded-proto'] === 'https' &&
    'https://' + req.headers.host === origin &&
    (req.headers['sec-fetch-site'] !== 'cross-site' || req.method === 'GET')
  )
}
