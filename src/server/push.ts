// Web push without a payload: the service worker asks the server what is due.
import { createPrivateKey, generateKeyPairSync, sign, type webcrypto } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { safePost } from './net.ts'
import { reminderTime } from '../core/views.ts'
import type { State } from '../core/types.ts'

const b64 = (data: Buffer | string) => Buffer.from(data).toString('base64url')

export function dueReminders(state: State, since: number, now: number) {
  return Object.values(state.reminders).flatMap((r) => {
    const at = reminderTime(state, r)?.getTime()
    const task = state.tasks[r.taskId]
    return at && task && !task.completedAt && at > since && at <= now ? [{ id: r.id, title: task.title, time: task.due?.time ?? null, urgent: r.urgent, assignee: task.assignee }] : []
  })
}

export function createPush(dataDir: string, send: typeof safePost = safePost) {
  const keyFile = join(dataDir, 'vapid.json')
  const subsFile = join(dataDir, 'push.json')
  if (!existsSync(keyFile)) writeFileSync(keyFile, JSON.stringify(generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ format: 'jwk' })), { mode: 0o600 })
  const jwk = JSON.parse(readFileSync(keyFile, 'utf8')) as webcrypto.JsonWebKey
  const key = createPrivateKey({ key: jwk, format: 'jwk' })
  const publicKey = b64(Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x!, 'base64url'), Buffer.from(jwk.y!, 'base64url')]))
  let endpoints: string[] = existsSync(subsFile) ? JSON.parse(readFileSync(subsFile, 'utf8')) : []
  const save = () => writeFileSync(subsFile, JSON.stringify(endpoints), { mode: 0o600 })

  function authorization(endpoint: string) {
    const unsigned = `${b64(JSON.stringify({ typ: 'JWT', alg: 'ES256' }))}.${b64(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 3600, sub: 'mailto:admin@localhost' }))}`
    return `vapid t=${unsigned}.${b64(sign('sha256', Buffer.from(unsigned), { key, dsaEncoding: 'ieee-p1363' }))}, k=${publicKey}`
  }

  return {
    publicKey,
    subscribe(endpoint: string) {
      if (!endpoints.includes(endpoint)) (endpoints.push(endpoint), save())
    },
    async notify() {
      await Promise.all(endpoints.map(async (endpoint) => {
        try {
          const res = await send(endpoint, { headers: { Authorization: authorization(endpoint), TTL: '3600', Urgency: 'high' } })
          // The browser dropped this subscription.
          if (res.status === 404 || res.status === 410) (endpoints = endpoints.filter((e) => e !== endpoint), save())
        } catch (error) {
          console.warn(`push failed: ${(error as Error).message}`)
        }
      }))
    },
    /** Checks for newly due reminders; returns a function that stops the timer. */
    schedule(state: () => State, everyMs = 30_000) {
      let last = Date.now()
      const timer = setInterval(() => {
        const now = Date.now()
        try {
          if (dueReminders(state(), last, now).length) void this.notify()
        } catch (error) {
          // One bad record must not take the server down.
          console.warn(`reminder check failed: ${(error as Error).message}`)
        }
        last = now
      }, everyMs)
      return () => clearInterval(timer)
    },
  }
}
