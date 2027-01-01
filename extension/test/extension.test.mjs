import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const read = (path) => readFileSync(join(root, path))
const text = (path) => read(path).toString('utf8')
const sha256 = (buffer) => createHash('sha256').update(buffer).digest('hex')

const pngSize = (buffer) => {
  assert.equal(buffer.subarray(0, 8).toString('hex'), '89504e470d0a1a0a', 'not a PNG')
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) }
}

const luminance = (hex) => {
  const channels = hex.replace('#', '').match(/../g).map((value) => parseInt(value, 16) / 255)
  const linear = channels.map((value) => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4))
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2]
}

const contrast = (a, b) => {
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (high + 0.05) / (low + 0.05)
}

test('manifest declares Nori Fold icons for extension pages and toolbar', () => {
  const manifest = JSON.parse(text('manifest.json'))
  assert.equal(manifest.manifest_version, 3)
  assert.equal(manifest.name, 'Add to tickumami')
  assert.equal(manifest.action.default_title, 'Add page to tickumami')
  const sizes = ['16', '32', '48', '128']
  assert.deepEqual(Object.keys(manifest.icons).sort((a, b) => Number(a) - Number(b)), sizes)
  assert.deepEqual(Object.keys(manifest.action.default_icon).sort((a, b) => Number(a) - Number(b)), sizes)
  for (const size of sizes) {
    assert.equal(manifest.icons[size], `icons/icon-${size}.png`)
    assert.equal(manifest.action.default_icon[size], `icons/icon-${size}.png`)
    assert.match(manifest.icons[size], /^icons\/[a-z0-9.-]+$/)
  }
})

test('icon assets match their declared sizes and canonical Nori Fold sources', () => {
  const expectedHashes = {
    16: '05139ae2bab4d622349425b91fa7d8ed28975ec1e527026db5040cc3b76ef8d7',
    32: '7b1538e0b693e10b5d13d3ceb25efda4c93e9203a6986c0daad50ade2306cbaa',
    48: 'bb699d66d2fe5200e343579361e5c0da3150759d626845f751921d37f40a509b',
    128: '5cc7512240932a81b83c4e347fc1dcb1daa1223fb5b899aa597953967bc21685',
  }
  for (const [size, hash] of Object.entries(expectedHashes)) {
    const buffer = read(`icons/icon-${size}.png`)
    assert.deepEqual(pngSize(buffer), { width: Number(size), height: Number(size) })
    assert.equal(sha256(buffer), hash, `icons/icon-${size}.png differs from the canonical source`)
  }
  const lockup = read('icons/tickumami-lockup.svg')
  assert.equal(sha256(lockup), '002f3633bd2ebe90bbead9d32055f5a8cdc4a4b1c9f1ed2ccf2aefc2b034a1e6')
})

test('canonical lockup keeps the Nori Fold geometry and wordmark', () => {
  const svg = text('icons/tickumami-lockup.svg')
  assert.match(svg, /<rect width="64" height="64" rx="15" fill="#163F37"\/>/)
  assert.match(svg, /d="M7 42L24 12Q32 1 40 12L57 42Q62 55 49 55H15Q2 55 7 42"/)
  assert.match(svg, /stroke="#FFFFFF" stroke-width="6" stroke-linecap="round"/)
  assert.match(svg, />tickumami<\/text>/)
  assert.match(svg, /letter-spacing="-2"/)
})

test('options page exposes the brand and keeps the existing settings controls', () => {
  const html = text('options.html')
  assert.match(html, /<title>tickumami settings<\/title>/)
  assert.match(html, /<link rel="stylesheet" href="options\.css" \/>/)
  assert.match(html, /<link rel="icon" href="icons\/icon-32\.png" \/>/)
  assert.match(html, /src="icons\/tickumami-lockup\.svg"/)
  assert.match(html, /alt="tickumami"/)
  for (const id of ['url', 'token', 'save', 'done']) assert.match(html, new RegExp(`id="${id}"`))
  assert.match(html, /<label for="url">Server<\/label>/)
  assert.match(html, /<label for="token">Token<\/label>/)
  assert.match(html, /id="done" role="status" aria-live="polite"/)
  assert.match(html, /<script(?: type="module")? src="options\.js"><\/script>/)
  assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)[^>]*>/)
  for (const match of html.matchAll(/(?:src|href)="([^"]+)"/g)) {
    const target = match[1]
    assert.ok(!target.startsWith('/') && !target.includes('..'), `asset must stay inside extension/: ${target}`)
    assert.ok(existsSync(join(root, target)), `missing referenced asset: ${target}`)
  }
})

test('options stylesheet uses only the canonical Nori Fold palette', () => {
  const css = text('options.css')
  for (const colour of ['#163F37', '#F36E47', '#FFFDF0', '#DAEDE1', '#FAF8F1', '#DADACF']) {
    assert.match(css, new RegExp(colour, 'i'), `missing canonical colour ${colour}`)
  }
  for (const legacy of ['#5b2a57', '#7a3a74', '#d896cf', '#f3b23c', '#fbf9fb', '#f3eef3']) {
    assert.doesNotMatch(css, new RegExp(legacy, 'i'), `legacy brand colour remains: ${legacy}`)
  }
  assert.match(css, /background:\s*var\(--mint\)/)
  assert.match(css, /border-bottom:\s*3px solid var\(--orange\)/)
  assert.match(css, /background:\s*var\(--ink\)/)
  assert.match(css, /color:\s*var\(--cream\)/)
  assert.match(css, /outline:\s*2px solid var\(--ink\)/)
})

test('options palette keeps readable text contrast', () => {
  assert.ok(contrast('#163F37', '#FFFDF0') >= 4.5)
  assert.ok(contrast('#163F37', '#FAF8F1') >= 4.5)
  assert.ok(contrast('#4F6F64', '#FFFFFF') >= 4.5)
  assert.ok(contrast('#4F6F64', '#FAF8F1') >= 4.5)
})

test('capture and settings scripts keep their tickumami integration', () => {
  const background = text('background.js')
  assert.match(background, /Add to tickumami/)
  assert.match(background, /chrome\.action\.setBadgeText/)
  // The hardened capture module moves quick-add into capture.js and delegates from background.js.
  const hasCaptureModule = existsSync(join(root, 'capture.js'))
  assert.match(hasCaptureModule ? text('capture.js') : background, /\/api\/quickadd/)
  if (hasCaptureModule) assert.match(background, /captureTask/)
  const options = text('options.js')
  assert.match(options, /chrome\.storage\.local\.get/)
  assert.match(options, /chrome\.storage\.local\.set/)
  assert.match(options, /document\.getElementById\('done'\)/)
  assert.match(options, /textContent = 'Saved'/)
})
