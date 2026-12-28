// HTTP client for scripts (MCP server and importer).
import type { Command } from '../core/reducer.ts'
import type { State } from '../core/types.ts'

export function client(url = process.env.TICKUMAMI_URL ?? 'http://127.0.0.1:4747', token = process.env.TICKUMAMI_TOKEN) {
  async function call<T>(path: string, body?: unknown): Promise<T> {
    const res = await fetch(url + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    const data = (await res.json()) as T & { error?: string }
    if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`)
    return data
  }
  return {
    call,
    state: async () => (await call<{ state: State }>('/api/state')).state,
    send: (commands: Command[]) => call<{ rev: number }>('/api/commands', { commands }),
  }
}
