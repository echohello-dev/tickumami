export declare const DEFAULT_SERVER_URL: string
export declare const MAX_TITLE_LENGTH: number

export interface NormalizedServerUrl {
  ok: boolean
  url: string
  isDefault: boolean
  originPattern: string | null
  error: string
}

export interface TokenValidation {
  ok: boolean
  token: string
  error: string
}

export interface QuickAddPayload {
  text: string
  actor: string
  title: string
  description: string
}

export interface CaptureResult {
  ok: boolean
  status: number
  code: 'ok' | 'invalid_url' | 'invalid_token' | 'unauthorized' | 'http_error' | 'network_error'
  error: string
}

export declare function normalizeServerUrl(raw: unknown): NormalizedServerUrl
export declare function validateToken(raw: unknown): TokenValidation
export declare function buildAuthHeaders(rawToken: unknown): Record<string, string>
export declare function buildActionPayload(tab?: { title?: string; url?: string } | null): QuickAddPayload
export declare function buildContextMenuPayload(
  info?: { selectionText?: string; linkUrl?: string } | null,
  tab?: { title?: string; url?: string } | null,
): QuickAddPayload
export declare function captureTask(options: {
  url?: unknown
  token?: unknown
  title?: unknown
  description?: unknown
  fetchImpl?: typeof fetch
  timeoutMs?: number
}): Promise<CaptureResult>
