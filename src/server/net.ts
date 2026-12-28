// Guards requests the server makes to addresses that users supply.
import { lookup as resolveName } from 'node:dns'
import { lookup } from 'node:dns/promises'
import { request as plain } from 'node:http'
import { request as secure } from 'node:https'
import { BlockList, isIP } from 'node:net'

const local = new BlockList()
for (const [net, bits] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 3]] as const) local.addSubnet(net, bits, 'ipv4')
for (const [net, bits] of [['::', 127], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8], ['64:ff9b::', 96]] as const) local.addSubnet(net, bits, 'ipv6')

const isLocal = (address: string) => local.check(address, isIP(address) === 6 ? 'ipv6' : 'ipv4')

/** True only for http(s) URLs whose every address is on the public internet. */
export async function isPublicUrl(url: string): Promise<boolean> {
  if (!URL.canParse(url)) return false
  const { protocol, hostname, username, password } = new URL(url)
  if (!['http:', 'https:'].includes(protocol) || username || password) return false
  const host = hostname.replace(/^\[|\]$/g, '')
  try {
    const addresses = isIP(host) ? [host] : (await lookup(host, { all: true })).map((a) => a.address)
    return addresses.length > 0 && !addresses.some(isLocal)
  } catch {
    return false
  }
}

/**
 * POSTs to a user-supplied URL. The address is checked as the socket connects, which closes
 * the DNS rebinding gap, and redirects are returned rather than followed.
 */
export function safePost(url: string, { headers = {}, body = '', timeout = 10_000, allowPrivate = false }: { headers?: Record<string, string>; body?: string; timeout?: number; allowPrivate?: boolean } = {}): Promise<{ status: number }> {
  return new Promise((done, fail) => {
    const { protocol, hostname, username, password } = new URL(url)
    const host = hostname.replace(/^\[|\]$/g, '')
    if (!['http:', 'https:'].includes(protocol) || username || password) return fail(new Error('Unsupported URL'))
    if (!allowPrivate && isIP(host) && isLocal(host)) return fail(new Error('Not a public address'))
    const req = (protocol === 'https:' ? secure : plain)(url, {
      method: 'POST',
      headers: { ...headers, 'Content-Length': String(Buffer.byteLength(body)) },
      signal: AbortSignal.timeout(timeout),
      lookup: allowPrivate
        ? undefined
        : (name, options, callback) =>
            resolveName(name, { ...options, all: true }, (error, found) => {
              if (error) return callback(error, '', 4)
              if (!found.length || found.some((a) => isLocal(a.address))) return callback(new Error('Not a public address'), '', 4)
              if (options.all) return (callback as unknown as (e: null, a: typeof found) => void)(null, found)
              callback(null, found[0]!.address, found[0]!.family)
            }),
    }, (res) => {
      res.resume()
      done({ status: res.statusCode ?? 0 })
    })
    req.on('error', fail)
    req.end(body)
  })
}

export const hostOf = (url: string) => (URL.canParse(url) ? new URL(url).host : 'invalid url')
