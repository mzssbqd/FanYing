import { createSocket } from 'node:dgram'
import { randomUUID } from 'node:crypto'
import { isIPv4 } from 'node:net'
import ipaddr from 'ipaddr.js'
import { publicURL } from './network.ts'
import { ServiceError, type Params } from './metadata.ts'

type Target = { name: string; url: string; type: string }
const devices = new Map<string, Target & { until: number }>()
const escape = (s: string) =>
  s
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;')
function read(body: string, key: string) {
  const match = new RegExp(
    '<(?:[\\w-]+:)?' + key + '(?:\\s[^>]*)?>([^<]*)</(?:[\\w-]+:)?' + key + '>',
    'i',
  ).exec(body)
  return match?.[1].trim().replaceAll('&amp;', '&').replaceAll('&lt;', '<').replaceAll('&gt;', '>') || ''
}
function sameDevice(text: string, address: string, base?: string) {
  if (!isIPv4(address) || ipaddr.parse(address).range() !== 'private') return
  try {
    const u = new URL(text, base)
    if (u.protocol === 'http:' && u.hostname === address && !u.username && !u.password && !u.hash)
      return u.href
  } catch {
    return
  }
}
export function descriptionURL(reply: string, address: string) {
  if (!/^HTTP\/1\.[01] 200\b/i.test(reply) || !/MediaRenderer|AVTransport/i.test(reply)) return
  const location = reply.match(/^LOCATION:\s*(\S+)\s*$/im)?.[1]
  if (location) return sameDevice(location, address)
}
export function parseDevice(xml: string, location: string): Target | undefined {
  const host = new URL(location).hostname
  for (const m of xml.matchAll(/<(?:[\w-]+:)?service\b[^>]*>([\s\S]*?)<\/(?:[\w-]+:)?service>/gi)) {
    const type = read(m[1], 'serviceType')
    if (!/^urn:schemas-upnp-org:service:AVTransport:[1-3]$/.test(type)) continue
    const path = read(m[1], 'controlURL')
    const url = path && sameDevice(path, host, read(xml, 'URLBase') || location)
    if (url) return { type, url, name: (read(xml, 'friendlyName') || host).slice(0, 100) }
  }
}
const renderer = 'urn:schemas-upnp-org:device:MediaRenderer:1'
async function discover() {
  const endpoints = await new Promise<Set<string>>((ok, fail) => {
    const client = createSocket('udp4')
    const found = new Set<string>()
    const timer = setTimeout(() => {
      client.close()
      ok(found)
    }, 2600)
    client.once('error', () => {
      clearTimeout(timer)
      client.close()
      fail(new ServiceError('无法搜索投屏设备，请检查本地网络权限'))
    })
    client.on('message', (bytes, peer) => {
      if (bytes.length > 8192 || found.size >= 18) return
      const location = descriptionURL(bytes.toString(), peer.address)
      if (location) found.add(location)
    })
    client.bind(0, () => {
      client.setMulticastTTL(2)
      client.send(
        'M-SEARCH * HTTP/1.1\r\nHOST: 239.255.255.250:1900\r\nMAN: "ssdp:discover"\r\nMX: 2\r\nST: ' +
          renderer +
          '\r\n\r\n',
        1900,
        '239.255.255.250',
      )
    })
  })
  for (const [id, device] of devices) if (device.until < Date.now()) devices.delete(id)
  const results = await Promise.allSettled(
    [...endpoints].map(async (url) => {
      const res = await fetch(url, { signal: AbortSignal.timeout(2700), redirect: 'error' })
      if (!res.ok || !res.body) return
      const reader = res.body.getReader()
      let size = 0
      const buffers = []
      while (true) {
        const { value, done } = await reader.read()
        if (done) break
        if ((size += value.byteLength) > 300000) {
          await reader.cancel()
          return
        }
        buffers.push(value)
      }
      return parseDevice(Buffer.concat(buffers).toString(), url)
    }),
  )
  const list: { name: string; id: string }[] = []
  for (const r of results) {
    if (r.status !== 'fulfilled' || !r.value) continue
    const id = randomUUID()
    if (devices.size > 100) devices.delete(devices.keys().next().value!)
    devices.set(id, { ...r.value, until: Date.now() + 3 * 3600000 })
    list.push({ name: r.value.name, id })
  }
  if (endpoints.size && !list.length) throw new ServiceError('设备未提供可用的 DLNA 播放控制服务')
  return { list }
}
export function soap(type: string, action: string, args: Record<string, string>) {
  const fields = Object.entries({ InstanceID: '0', ...args })
    .map(([k, v]) => '<' + k + '>' + escape(v) + '</' + k + '>')
    .join('')
  return (
    '<?xml version="1.0" encoding="utf-8"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/"><s:Body><u:' +
    action +
    ' xmlns:u="' +
    type +
    '">' +
    fields +
    '</u:' +
    action +
    '></s:Body></s:Envelope>'
  )
}
export async function control(target: Target, p: Params, send: typeof fetch = fetch) {
  const invoke = async (name: string, args: Record<string, string> = {}) => {
    const r = await send(target.url, {
      method: 'POST',
      signal: AbortSignal.timeout(5000),
      redirect: 'error',
      headers: {
        'Content-Type': 'text/xml; charset="utf-8"',
        SOAPACTION: '"' + target.type + '#' + name + '"',
      },
      body: soap(target.type, name, args),
    })
    await r.body?.cancel()
    if (!r.ok) throw new ServiceError('电视拒绝了 ' + name + ' 请求 (' + r.status + ')', 502)
  }
  switch (p.op) {
    case 'start': {
      await invoke('SetAVTransportURI', {
        CurrentURI: publicURL(String(p.url)).href,
        CurrentURIMetaData: '',
      })
      await invoke('Play', { Speed: '1' })
      break
    }
    case 'pause':
      await invoke('Pause')
      break
    case 'play':
      await invoke('Play', { Speed: '1' })
      break
    case 'stop':
      await invoke('Stop')
      break
    case 'seek': {
      const t = Math.trunc(Number(p.time))
      if (!Number.isFinite(t) || t < 0 || t >= 86400) throw new ServiceError('投屏定位时间无效')
      await invoke('Seek', { Unit: 'REL_TIME', Target: new Date(t * 1000).toISOString().slice(11, 19) })
      break
    }
    default:
      throw new ServiceError('未知投屏操作')
  }
  return { ok: true }
}
export async function cast(p: Params) {
  if (p.op === 'discover') return discover()
  const device = devices.get(String(p.id))
  if (!device || device.until < Date.now()) throw new ServiceError('请重新搜索并选择投屏设备')
  return control(device, p)
}
