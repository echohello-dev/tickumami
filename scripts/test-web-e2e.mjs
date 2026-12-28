#!/usr/bin/env node
import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..')
const rawArgs = process.argv.slice(2)

let skipBuild = false
let screenshotsDir = process.env.TICKUMAMI_E2E_SCREENSHOTS ?? ''
const testArgs = []

for (let i = 0; i < rawArgs.length; i++) {
  const arg = rawArgs[i]
  if (arg === '--no-build' || arg === '--skip-build') {
    skipBuild = true
  } else if (arg === '--build') {
    skipBuild = false
  } else if (arg === '--screenshots') {
    const next = rawArgs[i + 1]
    if (!next) {
      console.error('Missing directory after --screenshots')
      process.exit(2)
    }
    screenshotsDir = resolve(next)
    i++
  } else if (arg.startsWith('--screenshots=')) {
    screenshotsDir = resolve(arg.slice('--screenshots='.length))
  } else {
    testArgs.push(arg)
  }
}

const distIndex = join(root, 'dist', 'index.html')
if (skipBuild) {
  if (!existsSync(distIndex)) {
    console.error('dist/index.html is missing. Omit --no-build or run `pnpm build` first.')
    process.exit(1)
  }
} else {
  const viteBin = join(root, 'node_modules', 'vite', 'bin', 'vite.js')
  if (!existsSync(viteBin)) {
    console.error('Missing node_modules/vite. Run `pnpm install` before running web E2E tests.')
    process.exit(1)
  }
  console.log('Building web app bundle (vite build)...')
  const build = spawnSync(process.execPath, [viteBin, 'build'], { cwd: root, stdio: 'inherit' })
  if (build.status !== 0) process.exit(build.status ?? 1)
}

const suiteDir = join(root, 'test', 'web-e2e')
const testFiles = readdirSync(suiteDir)
  .filter((name) => name.endsWith('.test.mjs'))
  .sort()
  .map((name) => join(suiteDir, name))

if (testFiles.length === 0) {
  console.error(`No *.test.mjs files found in ${suiteDir}`)
  process.exit(1)
}

const env = { ...process.env }
if (screenshotsDir) env.TICKUMAMI_E2E_SCREENSHOTS = screenshotsDir

const run = spawnSync(process.execPath, ['--test', ...testArgs, ...testFiles], {
  cwd: root,
  env,
  stdio: 'inherit',
})

process.exit(run.status ?? 1)
