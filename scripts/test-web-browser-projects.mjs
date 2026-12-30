#!/usr/bin/env node
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..')
const rawArgs = process.argv.slice(2)
let skipBuild = false
let screenshotsDir = process.env.TICKUMAMI_BROWSER_SCREENSHOTS ?? ''
const testArgs = []

for (let i = 0; i < rawArgs.length; i++) {
  const arg = rawArgs[i]
  if (arg === '--no-build' || arg === '--skip-build') skipBuild = true
  else if (arg === '--screenshots') {
    const next = rawArgs[i + 1]
    if (!next) {
      console.error('Missing directory after --screenshots')
      process.exit(2)
    }
    screenshotsDir = resolve(next)
    i++
  } else if (arg.startsWith('--screenshots=')) screenshotsDir = resolve(arg.slice('--screenshots='.length))
  else testArgs.push(arg)
}

if (skipBuild) {
  if (!existsSync(join(root, 'dist', 'index.html'))) {
    console.error('dist/index.html is missing. Omit --no-build or run `pnpm build` first.')
    process.exit(1)
  }
} else {
  const viteBin = join(root, 'node_modules', 'vite', 'bin', 'vite.js')
  if (!existsSync(viteBin)) {
    console.error('Missing node_modules/vite. Run `pnpm install` first.')
    process.exit(1)
  }
  const build = spawnSync(process.execPath, [viteBin, 'build'], { cwd: root, stdio: 'inherit' })
  if (build.status !== 0) process.exit(build.status ?? 1)
}

const env = { ...process.env }
if (screenshotsDir) env.TICKUMAMI_BROWSER_SCREENSHOTS = screenshotsDir
const run = spawnSync(process.execPath, ['--test', ...testArgs, join(root, 'test', 'web-browser', 'projects.test.mjs')], {
  cwd: root,
  env,
  stdio: 'inherit',
})
process.exit(run.status ?? 1)
