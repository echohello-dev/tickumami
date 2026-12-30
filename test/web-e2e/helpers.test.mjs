import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { test } from 'node:test'
import { stopChild } from './helpers.mjs'

const spawnIdle = (script = 'setInterval(() => {}, 1000)') =>
  new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['-e', `${script}; console.log('ready')`], { stdio: ['ignore', 'pipe', 'ignore'] })
    child.once('error', reject)
    child.stdout.once('data', () => resolve(child))
  })

test('stopChild returns promptly for a child already killed by a signal', async () => {
  const child = await spawnIdle()
  const exited = new Promise((resolve) => child.once('exit', resolve))
  child.kill('SIGKILL')
  await exited
  assert.equal(child.exitCode, null)
  assert.equal(child.signalCode, 'SIGKILL')
  const started = Date.now()
  await stopChild(child)
  assert.ok(Date.now() - started < 1_000, 'teardown after a signal exit must not wait for a timeout')
})

test('stopChild stops a running child and is safe to call twice', async () => {
  const child = await spawnIdle()
  await stopChild(child)
  assert.equal(child.signalCode, 'SIGTERM')
  await stopChild(child)
})
