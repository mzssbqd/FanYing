import { randomBytes, timingSafeEqual } from 'node:crypto'
import { readFileSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { isIPv4 } from 'node:net'
import ipaddr from 'ipaddr.js'
import { ServiceError } from './metadata.ts'

export function privateAddress(host?: string) {
  return !!host && isIPv4(host) && ipaddr.parse(host).range() === 'private'
}

export function lanConfig(port: number) {
  const { KAZUMI_LAN: host, KAZUMI_CERT: cert, KAZUMI_KEY: key } = process.env
  if (!host || !privateAddress(host) || !cert || !key)
    throw Error(
      '局域网模式需要填写本机的私有 IPv4 地址 KAZUMI_LAN、可信 HTTPS 证书路径 KAZUMI_CERT 和私钥路径 KAZUMI_KEY',
    )
  return { host, tls: { cert: readFileSync(cert), key: readFileSync(key) }, pairing: pairing(host, port) }
}
function equal(a: string, b: string) {
  const bytes = Buffer.from(a)
  return bytes.length === Buffer.byteLength(b) && timingSafeEqual(bytes, Buffer.from(b))
}
const cookie = '__Host-kazumi'
const lifetime = 12 * 3600
export type Pairing = ReturnType<typeof pairing>
// The pairing code is printed locally at startup. It is never part of a URL,
// storage snapshot or request log. Restarting the service revokes every cookie.
export function pairing(host: string, port: number) {
  const origin = 'https://' + host + (port === 443 ? '' : ':' + port)
  const code = randomBytes(8).toString('hex')
  let session = randomBytes(32).toString('hex')
  let expires = Date.now() + lifetime * 1000
  const validHost = (req: IncomingMessage) => {
    const peer = req.socket.remoteAddress
    return (privateAddress(peer) || peer === '127.0.0.1') && 'https://' + req.headers.host === origin
  }
  const paired = (req: IncomingMessage) =>
    validHost(req) &&
    Date.now() < expires &&
    !!req.headers.cookie?.split(';').some((s) => equal(s.trim(), cookie + '=' + session))
  async function gate(req: IncomingMessage, res: ServerResponse, path: string) {
    if (!validHost(req)) throw new ServiceError('只接受指定的本地网络地址', 403)
    if (paired(req)) return false
    // Native form posts need the same-origin Origin header to validate pairing.
    res.setHeader('Referrer-Policy', 'same-origin')
    res.setHeader('cache-control', 'no-store')
    let error = false
    if (req.method === 'POST' && path === '/pair') {
      if (
        req.headers.origin !== origin ||
        !req.headers['content-type']?.startsWith('application/x-www-form-urlencoded')
      )
        throw new ServiceError('无效配对请求', 403)
      let data = ''
      for await (const bytes of req) {
        data += bytes
        if (data.length > 250) throw new ServiceError('配对码过长', 413)
      }
      const entered = (new URLSearchParams(data).get('code') || '').toLowerCase().replace(/[-\s]/g, '')
      if (equal(entered, code)) {
        if (Date.now() >= expires) {
          session = randomBytes(32).toString('hex')
          expires = Date.now() + lifetime * 1000
        }
        res.setHeader(
          'Set-Cookie',
          cookie +
            '=' +
            session +
            '; Secure; HttpOnly; Path=/; SameSite=Strict; Max-Age=' +
            Math.max(1, Math.floor((expires - Date.now()) / 1000)),
        )
        res.writeHead(303, { location: '/' })
        res.end()
        return true
      }
      error = true
    } else if (req.method !== 'GET' || (path !== '/' && path !== '/index.html')) {
      throw new ServiceError('请刷新网页，输入本机终端显示的配对码', 401)
    }
    res.writeHead(401, {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Security-Policy':
        "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
    })
    res.end(`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>配对 · 番映</title>
      <style>body{background:#101113;color:#fafafa;font:16px/1.6 system-ui;margin:14vh max(7vw,(100vw - 440px)/2)}
      b{font-size:28px;letter-spacing:-1px;color:#ff7956}h1{font-size:38px;margin:56px 0 16px}label{color:#bfc1c5}input{box-sizing:border-box;display:block;font:22px monospace;width:100%;border:none;background:transparent;color:#fff;border-bottom:1px solid #777;padding:16px 0;margin:18px 0}
      p{color:#ff9277}button{padding:13px 24px;background:#ff7956;border:none;border-radius:9px;color:#221611;font:bold 16px system-ui}</style>
      <b>番映</b><h1>连接你的电脑</h1><form method="post" action="/pair"><label>输入电脑上启动 番映 时显示的配对码。只在你信任的设备上使用。<input name="code" placeholder="xxxx xxxx xxxx xxxx" autocomplete="off" autocorrect="off" spellcheck="false" autocapitalize="none" maxlength="24" required></label>${error ? '<p role="alert">配对码不匹配，请核对后重试。</p>' : ''}<button>配对并打开</button></form></html>`)
    return true
  }
  return { origin, code, gate, paired }
}
