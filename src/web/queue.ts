import type { Command } from '../core/reducer.ts'

// A validation failure rejects the whole batch. Narrow it to a prefix so that
// only a command refused on its own can be discarded. Keep later edits queued.
export async function sendPrefix(batch: Command[], send: (commands: Command[]) => Promise<Pick<Response, 'ok' | 'status'>>) {
  while (batch.length) {
    const response = await send(batch)
    if (response.ok) return { count: batch.length, locked: false, rejected: false }
    if (response.status === 401) return { count: 0, locked: true, rejected: false }
    if (![400, 403, 413, 422].includes(response.status)) throw new Error('server')
    if (batch.length === 1) return { count: 1, locked: false, rejected: true }
    batch = batch.slice(0, Math.ceil(batch.length / 2))
  }
  throw new Error('Empty batch')
}
