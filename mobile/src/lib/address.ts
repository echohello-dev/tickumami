// Plain HTTP is fine for a server on your own network or VPN, never across the internet.
const PRIVATE = [/^127\./, /^10\./, /^192\.168\./, /^172\.(1[6-9]|2\d|3[01])\./, /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./]
// Only characters every URL parser reads the same way: no backslashes, percent escapes or look-alikes.
const SHAPE = /^(https?):\/\/([a-z0-9.\x2d]+|\[[0-9a-f:]+\])(:\d{1,5})?((?:\/[a-z0-9_.~\x2d]*)*)$/i

function isLocal(host: string): boolean {
  if (host.startsWith('[')) return host === '[::1]' || /^\[f[cd][0-9a-f]{2}:/.test(host)
  // Numbers must be a whole dotted quad: parsers disagree about shorthand such as 0x08080808 or 134744072.
  if (/^[\d.]+$/.test(host)) return /^((25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(25[0-5]|2[0-4]\d|1?\d?\d)$/.test(host) && PRIVATE.some((r) => r.test(host))
  if (/^0x[0-9a-f]*$/.test(host)) return false
  return !host.includes('.') || /\.(local|lan|home\.arpa|ts\.net|internal)$/.test(host)
}

/** Returns the address to store and use, or why it cannot be used. */
export function checkAddress(address: string): { url: string; problem: string } {
  const match = address.trim().match(SHAPE)
  if (!match) return { url: '', problem: 'Enter an address like https://tasks.example.com or http://192.168.1.10:4747' }
  const [, scheme = '', host = '', port = '', path = ''] = match
  if (scheme.toLowerCase() === 'http' && !isLocal(host.toLowerCase())) return { url: '', problem: 'Plain http:// is only allowed on your own network or VPN. Use https:// for this address.' }
  return { url: `${scheme.toLowerCase()}://${host.toLowerCase()}${port}${path.replace(/\/+$/, '')}`, problem: '' }
}
