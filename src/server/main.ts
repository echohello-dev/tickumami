import { join, resolve } from 'node:path'
import { createApp } from './app.ts'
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
const app = createApp({ store, dataDir, distDir: join(root, 'dist'), token, allowedHosts: process.env.TICKUMAMI_HOSTS?.split(',') })
app.server.listen(port, host, () => console.log(`tickumami on http://${host}:${port}`))

for (const signal of ['SIGINT', 'SIGTERM'] as const)
  process.on(signal, () => {
    app.close()
    app.server.close()
    store.close()
    process.exit(0)
  })
