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
