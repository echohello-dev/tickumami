import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { applyChanges, emptyState, plan, type Command } from '../core/reducer.ts'
import { KINDS, type Change, type State } from '../core/types.ts'

const MAX_ACTIVITY = 20_000

export function openStore(path: string) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true })
  const db = new DatabaseSync(path)
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS records (kind TEXT, id TEXT, data TEXT NOT NULL, PRIMARY KEY (kind, id));
    CREATE TABLE IF NOT EXISTS applied (cid TEXT PRIMARY KEY);
    CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value INTEGER NOT NULL);
  `)
  const upsert = db.prepare('INSERT INTO records VALUES (?, ?, ?) ON CONFLICT (kind, id) DO UPDATE SET data = excluded.data')
  const remove = db.prepare('DELETE FROM records WHERE kind = ? AND id = ?')
  const seen = db.prepare('SELECT 1 FROM applied WHERE cid = ?')
  const markSeen = db.prepare('INSERT INTO applied VALUES (?)')
  const setRev = db.prepare("INSERT INTO meta VALUES ('rev', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value")

  let state: State = emptyState()
  for (const row of db.prepare('SELECT kind, id, data FROM records').all() as { kind: keyof State; id: string; data: string }[])
    if (KINDS.includes(row.kind)) (state[row.kind] as Record<string, unknown>)[row.id] = JSON.parse(row.data)
  let rev = Number((db.prepare("SELECT value FROM meta WHERE key = 'rev'").get() as { value?: number } | undefined)?.value ?? 0)

  function write(changes: Change[]) {
    for (const c of changes) {
      if (c.value) upsert.run(c.kind, c.id, JSON.stringify(c.value))
      else remove.run(c.kind, c.id)
    }
  }

  return {
    get state() {
      return state
    },
    get rev() {
      return rev
    },
    /** Applies a batch atomically. Commands already seen are skipped, so clients can safely resend. */
    apply(commands: Command[]): Change[] {
      const all: Change[] = []
      const before = state
      db.exec('BEGIN')
      try {
        for (const cmd of commands) {
          if (seen.get(cmd.cid)) continue
          const changes = plan(state, cmd)
          state = applyChanges(state, changes).state
          write(changes)
          markSeen.run(cmd.cid)
          all.push(...changes)
        }
        const log = Object.values(state.activity)
        if (log.length > MAX_ACTIVITY) {
          const old = log.sort((a, b) => a.at.localeCompare(b.at)).slice(0, log.length - MAX_ACTIVITY)
          const changes: Change[] = old.map((a) => ({ kind: 'activity', id: a.id, value: null }))
          state = applyChanges(state, changes).state
          write(changes)
        }
        if (all.length) setRev.run(++rev)
        db.exec('COMMIT')
      } catch (error) {
        db.exec('ROLLBACK')
        state = before
        throw error
      }
      return all
    },
    close: () => db.close(),
  }
}

export type Store = ReturnType<typeof openStore>
