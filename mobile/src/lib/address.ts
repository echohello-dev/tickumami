// Plain HTTP is fine for a server on your own network or VPN, never across the internet.
const PRIVATE = [/^localhost$/, /^127\./, /^10\./, /^192\.168\./, /^172\.(1[6-9]|2\d|3[01])\./, /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./, /^\[::1\]$/, /^\[f[cd][0-9a-f]{2}:/i]

export function addressProblem(address: string): string {
  const match = address.match(/^(https?):\/\/(\[[^\]]+\]|[^/:?#@]+)(:\d+)?(\/.*)?$/i)
  if (!match) return 'Enter an address like https://tasks.example.com or http://192.168.1.10:4747'
  const [, scheme, host] = match as unknown as [string, string, string]
  if (scheme.toLowerCase() === 'https') return ''
  const name = host.toLowerCase()
  // Numbers must be in a private range; names must be local ones.
  const local = PRIVATE.some((r) => r.test(name)) && (/^[\d.]+$/.test(name) || name.startsWith('[') || name === 'localhost')
  if (local || (!name.includes('.') && !name.startsWith('[')) || /\.(local|lan|home\.arpa|ts\.net|internal)$/.test(name)) return ''
  return 'Plain http:// is only allowed on your own network or VPN. Use https:// for this address.'
}
