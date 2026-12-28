import assert from 'node:assert/strict'
import { test } from 'node:test'
import { addressProblem } from '../mobile/src/lib/address.ts'

test('plain http is accepted only for private addresses', () => {
  for (const ok of ['https://tasks.example.com', 'http://192.168.1.10:4747', 'http://127.0.0.1:4747', 'http://100.101.2.3', 'http://nas:4747', 'http://pi.local', 'http://box.tail1234.ts.net', 'http://[::1]:4747'])
    assert.equal(addressProblem(ok), '', ok)
  for (const bad of ['http://tasks.example.com', 'http://8.8.8.8', 'http://10.evil.com', 'http://192.168.1.10@evil.com', 'ftp://nas', 'nas'])
    assert.notEqual(addressProblem(bad), '', bad)
})
