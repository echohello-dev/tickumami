import { applyChanges, emptyState, run, type Command } from '../../../src/core/reducer.ts'
import type { State } from '../../../src/core/types.ts'

export interface Config { url: string; token: string }

export const serverUrl = (url: string) => url.replace(/\/+$/, '')
export const headersFor = (token: string) => ({ 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) })

export function pin(config: Config) {
  return {
    server: serverUrl(config.url),
    auth: headersFor(config.token),
    moved: (current: Config) => current !== config,
  }
}

export function replay(remote: State, queue: Command[]) {
  let state = { ...emptyState(), ...remote }
  for (const cmd of queue) state = applyChanges(state, run(state, cmd).changes).state
  return state
}

export function changeAddress(draft: Config, url: string): Config {
  return { url, token: draft.url === url ? draft.token : '' }
}

// Old installs stored a bare token separately. Its origin cannot be verified.
export function readConnection(saved: string | null, legacyUrl: string | null): Config {
  if (saved) {
    const { url, token } = JSON.parse(saved)
    if (typeof url === 'string' && typeof token === 'string') return { url, token }
  }
  return { url: legacyUrl ?? '', token: '' }
}
