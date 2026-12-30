// Pure URL validation, auth header construction, and quick-add capture helpers shared by
// the MV3 service worker and options page. No browser globals required at import time.

export const DEFAULT_SERVER_URL = 'http://127.0.0.1:4747'
export const MAX_TITLE_LENGTH = 500

const CONTROL_OR_SPACE = /[\s\x00-\x1f\x7f]/
const CONTROL_CHARS = /[\r\n\x00-\x1f\x7f]/
const LOCAL_HTTP_HOSTS = new Set(['127.0.0.1', 'localhost'])

/**
 * Validates and normalizes a tickumami server base URL.
 * Plain http:// is restricted to localhost/127.0.0.1 (matching manifest host_permissions)
 * so bearer tokens are never sent in cleartext over the network.
 */
export function normalizeServerUrl(raw) {
  if (raw == null) return { ok: true, url: DEFAULT_SERVER_URL, isDefault: true, originPattern: null, error: '' }
  if (typeof raw !== 'string') return { ok: false, url: '', isDefault: false, originPattern: null, error: 'Server URL must be a string.' }
  const trimmed = raw.trim()
  if (!trimmed) return { ok: true, url: DEFAULT_SERVER_URL, isDefault: true, originPattern: null, error: '' }
  if (CONTROL_OR_SPACE.test(trimmed) || trimmed.includes('\\')) {
    return { ok: false, url: '', isDefault: false, originPattern: null, error: 'Enter a valid http://localhost or https:// server URL.' }
  }
  if (!/^https?:\/\//i.test(trimmed)) {
    return { ok: false, url: '', isDefault: false, originPattern: null, error: 'Server URL must start with https:// (or http:// for localhost).' }
  }

  let parsed
  try {
    parsed = new URL(trimmed)
  } catch {
    return { ok: false, url: '', isDefault: false, originPattern: null, error: 'Enter a valid http://localhost or https:// server URL.' }
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, url: '', isDefault: false, originPattern: null, error: 'Server URL must start with https:// (or http:// for localhost).' }
  }
  if (parsed.username || parsed.password) {
    return { ok: false, url: '', isDefault: false, originPattern: null, error: 'Server URL must not include embedded credentials.' }
  }
  if (parsed.search || parsed.hash) {
    return { ok: false, url: '', isDefault: false, originPattern: null, error: 'Server URL must not include a query string or fragment.' }
  }
  if (!parsed.hostname) {
    return { ok: false, url: '', isDefault: false, originPattern: null, error: 'Server URL is missing a host.' }
  }
  if (parsed.protocol === 'http:' && !LOCAL_HTTP_HOSTS.has(parsed.hostname.toLowerCase())) {
    return {
      ok: false,
      url: '',
      isDefault: false,
      originPattern: null,
      error: 'Plain http:// is only allowed for localhost or 127.0.0.1. Use https:// for remote servers.',
    }
  }

  const path = parsed.pathname.replace(/\/+$/, '')
  const url = `${parsed.origin}${path}`
  const originPattern = parsed.protocol === 'https:' ? `${parsed.origin}/*` : null
  return { ok: true, url, isDefault: false, originPattern, error: '' }
}

/** Trims and validates an optional bearer token so header injection / fetch errors are caught early. */
export function validateToken(raw) {
  if (raw == null) return { ok: true, token: '', error: '' }
  if (typeof raw !== 'string') return { ok: false, token: '', error: 'Token must be a string.' }
  const token = raw.trim()
  if (CONTROL_CHARS.test(token)) return { ok: false, token: '', error: 'Token contains invalid control characters.' }
  return { ok: true, token, error: '' }
}

/** Builds JSON request headers, adding Authorization only when a valid non-empty token is present. */
export function buildAuthHeaders(rawToken) {
  const checked = validateToken(rawToken)
  if (!checked.ok) throw new Error(checked.error)
  return {
    'Content-Type': 'application/json',
    ...(checked.token ? { Authorization: `Bearer ${checked.token}` } : {}),
  }
}

function cleanText(value) {
  return typeof value === 'string' ? value.trim() : ''
}

/** Builds the /api/quickadd payload for clicking the toolbar action icon on a tab. */
export function buildActionPayload(tab) {
  const pageTitle = cleanText(tab?.title)
  const pageUrl = cleanText(tab?.url)
  return {
    text: 'Read page',
    actor: 'browser',
    title: (pageTitle || pageUrl || 'Read page').slice(0, MAX_TITLE_LENGTH),
    description: pageUrl,
  }
}

/** Builds the /api/quickadd payload for the page/selection/link context menu item. */
export function buildContextMenuPayload(info, tab) {
  const selection = cleanText(info?.selectionText)
  const linkUrl = cleanText(info?.linkUrl)
  const tabUrl = cleanText(tab?.url)
  const tabTitle = cleanText(tab?.title)
  const sourceUrl = linkUrl || tabUrl
  return {
    text: 'Read page',
    actor: 'browser',
    title: (selection || tabTitle || sourceUrl || 'Read page').slice(0, MAX_TITLE_LENGTH),
    description: [sourceUrl, selection].filter(Boolean).join('\n\n'),
  }
}

/**
 * Validates settings and sends a quick-add task to tickumami.
 * Never throws; returns a structured result with status and error code.
 */
export async function captureTask({ url, token, title, description, fetchImpl = fetch, timeoutMs = 10_000 }) {
  const checkedUrl = normalizeServerUrl(url)
  if (!checkedUrl.ok) return { ok: false, status: 0, code: 'invalid_url', error: checkedUrl.error }

  const checkedToken = validateToken(token)
  if (!checkedToken.ok) return { ok: false, status: 0, code: 'invalid_token', error: checkedToken.error }

  const payload = {
    text: 'Read page',
    actor: 'browser',
    title: (cleanText(title) || 'Read page').slice(0, MAX_TITLE_LENGTH),
    description: typeof description === 'string' ? description : '',
  }

  try {
    const res = await fetchImpl(`${checkedUrl.url}/api/quickadd`, {
      method: 'POST',
      headers: buildAuthHeaders(checkedToken.token),
      body: JSON.stringify(payload),
      signal: typeof AbortSignal?.timeout === 'function' ? AbortSignal.timeout(timeoutMs) : undefined,
    })
    if (res.ok) return { ok: true, status: res.status, code: 'ok', error: '' }
    let detail = ''
    try {
      const data = await res.json()
      if (data && typeof data.error === 'string') detail = data.error
    } catch {}
    const code = res.status === 401 || res.status === 403 ? 'unauthorized' : 'http_error'
    return { ok: false, status: res.status, code, error: detail || `HTTP ${res.status}` }
  } catch (error) {
    return { ok: false, status: 0, code: 'network_error', error: error instanceof Error ? error.message : 'Network error' }
  }
}
