import assert from 'node:assert/strict'
import { test } from 'node:test'
import { checkAddress } from '../mobile/src/lib/address.ts'

test('plain http is accepted only for private addresses', () => {
  for (const ok of ['https://tasks.example.com', 'http://192.168.1.10:4747', 'http://127.0.0.1:4747', 'http://100.101.2.3', 'http://nas:4747', 'http://pi.local', 'http://box.tail1234.ts.net', 'http://[::1]:4747', 'http://localhost'])
    assert.equal(checkAddress(ok).problem, '', ok)
  const bad = ['http://tasks.example.com', 'http://8.8.8.8', 'http://10.evil.com', 'http://192.168.1.10@evil.com', 'http://evil.com\\.local', 'http://evil%2ecom', 'http://evil.com?.local', 'http://134744072', 'http://0x08080808', 'http://192.168.1', 'ftp://nas', 'nas']
  for (const address of bad) assert.notEqual(checkAddress(address).problem, '', address)
  assert.equal(checkAddress(' HTTP://NAS.Local:4747/ ').url, 'http://nas.local:4747')
})
