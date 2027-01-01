import { join, resolve } from 'node:path'
import { aiFromEnv } from './ai.ts'
import { createApp } from './app.ts'
import { createPush } from './push.ts'
import { openStore } from './store.ts'

const root = resolve(import.meta.dirname, '../..')
const dataDir = resolve(process.env.TICKUMAMI_DATA ?? join(root, 'data'))
const host = process.env.HOST ?? '127.0.0.1'
const port = Number(process.env.PORT ?? 4747)
const token = process.env.TICKUMAMI_TOKEN || undefined

if (!token && !['127.0.0.1', 'localhost', '::1'].includes(host)) {
  console.error('Refusing to listen on a network address without TICKUMAMI_TOKEN set.')
  process.exit(1)
}

const store = openStore(join(dataDir, 'tickumami.db'))
// TICKUMAMI_PEOPLE="sam:their-token,alex:another-token"
const people = Object.fromEntries((process.env.TICKUMAMI_PEOPLE ?? '').split(',').filter(Boolean).map((p) => [p.slice(0, p.indexOf(':')).trim(), p.slice(p.indexOf(':') + 1).trim()]).filter(([n, t]) => n && t))
if (Object.keys(people).length && !token) {
  console.error('TICKUMAMI_PEOPLE needs TICKUMAMI_TOKEN set for the owner.')
  process.exit(1)
}
const push = createPush(dataDir)
push.schedule(() => store.state)
const app = createApp({ store, people, push, dataDir, distDir: join(root, 'dist'), token, allowedHosts: process.env.TICKUMAMI_HOSTS?.split(','), privateWebhooks: process.env.TICKUMAMI_PRIVATE_WEBHOOKS === '1', ai: aiFromEnv() })
app.server.listen(port, host, () => console.log(`tickumami on http://${host}:${port}`))

for (const signal of ['SIGINT', 'SIGTERM'] as const)
  process.on(signal, () => {
    app.close()
    app.server.close()
    store.close()
    process.exit(0)
  })
