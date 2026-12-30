// HTTP client for scripts (MCP server and importer).
import type { Command } from '../core/reducer.ts'
import type { State } from '../core/types.ts'

export function client(url = process.env.TICKUMAMI_URL ?? 'http://127.0.0.1:4747', token = process.env.TICKUMAMI_TOKEN) {
  const base = url.replace(/\/+$/, '')
  async function call<T>(path: string, body?: unknown): Promise<T> {
    const res = await fetch(base + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    let data: (T & { error?: string }) | null = null
    try {
      data = (await res.json()) as T & { error?: string }
    } catch {
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      throw new Error(`Invalid JSON from ${path}`)
    }
    if (!res.ok) throw new Error(data?.error ?? `HTTP ${res.status}`)
    return data as T
  }
  return {
    call,
    state: async () => (await call<{ state: State }>('/api/state')).state,
    send: (commands: Command[]) => call<{ rev: number }>('/api/commands', { commands }),
  }
}
