import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { inflateSync } from 'node:zlib'
import { NORI_FOLD, NORI_FOLD_MARK, NORI_FOLD_MASCOT, noriFoldTheme } from '../src/lib/brand.ts'

const readText = (path: string) => readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8')
const readPng = (name: string) => {
  const buffer = readFileSync(fileURLToPath(new URL(`../assets/${name}`, import.meta.url)))
  assert.equal(buffer.subarray(0, 8).toString('hex'), '89504e470d0a1a0a', `${name} is a PNG`)
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20), depth: buffer[24], colorType: buffer[25], bytes: buffer.length, buffer }
}

/** Minimal 8-bit non-interlaced PNG decoder so tests can inspect alpha bounds. */
function decodePng(buffer: Buffer) {
  let offset = 8
  let width = 0
  let height = 0
  let colorType = 0
  const idat: Buffer[] = []
  while (offset < buffer.length) {
    const length = buffer.readUInt32BE(offset)
    const type = buffer.subarray(offset + 4, offset + 8).toString('ascii')
    const data = buffer.subarray(offset + 8, offset + 8 + length)
    offset += 12 + length
    if (type === 'IHDR') {
      width = data.readUInt32BE(0)
      height = data.readUInt32BE(4)
      assert.equal(data[8], 8, '8-bit PNG')
      assert.equal(data[12], 0, 'non-interlaced PNG')
      colorType = data[9]
    } else if (type === 'IDAT') idat.push(data)
    else if (type === 'IEND') break
  }
  const bpp = colorType === 6 ? 4 : colorType === 2 ? 3 : 0
  assert.ok(bpp, `supported PNG colour type ${colorType}`)
  const raw = inflateSync(Buffer.concat(idat))
  const stride = width * bpp
  const pixels = Buffer.alloc(width * height * bpp)
  let previous = Buffer.alloc(stride)
  let source = 0
  for (let y = 0; y < height; y++) {
    const filter = raw[source++]!
    const row = raw.subarray(source, source + stride)
    source += stride
    const current = Buffer.alloc(stride)
    for (let x = 0; x < stride; x++) {
      const left = x >= bpp ? current[x - bpp]! : 0
      const above = previous[x]!
      const corner = x >= bpp ? previous[x - bpp]! : 0
      let value = row[x]!
      if (filter === 1) value = (value + left) & 255
      else if (filter === 2) value = (value + above) & 255
      else if (filter === 3) value = (value + ((left + above) >> 1)) & 255
      else if (filter === 4) {
        const p = left + above - corner
        const pa = Math.abs(p - left)
        const pb = Math.abs(p - above)
        const pc = Math.abs(p - corner)
        const predictor = pa <= pb && pa <= pc ? left : pb <= pc ? above : corner
        value = (value + predictor) & 255
      } else assert.equal(filter, 0, 'PNG filter')
      current[x] = value
    }
    current.copy(pixels, y * stride)
    previous = current
  }
  return { width, height, bpp, pixels }
}

const alphaRadius = (buffer: Buffer) => {
  const png = decodePng(buffer)
  assert.equal(png.bpp, 4)
  const center = (png.width - 1) / 2
  let radius = 0
  for (let y = 0; y < png.height; y++) {
    for (let x = 0; x < png.width; x++) {
      if (png.pixels[(y * png.width + x) * 4 + 3]! > 16) {
        radius = Math.max(radius, Math.hypot(x - center, y - center))
      }
    }
  }
  return radius
}

const app = JSON.parse(readText('../app.json'))

test('Nori Fold palette and geometry match the canonical brand source', () => {
  assert.deepEqual(NORI_FOLD.colours, {
    ink: '#163F37',
    orange: '#F36E47',
    cream: '#FFFDF0',
    mint: '#DAEDE1',
    page: '#FAF8F1',
    card: '#FFFFFF',
    border: '#DADACF',
  })
  assert.equal(NORI_FOLD.name, 'Nori Fold')
  assert.equal(NORI_FOLD.mascot, 'Onigiri')
  assert.equal(NORI_FOLD.tagline, 'Nicely wrapped!')
  assert.equal(NORI_FOLD.wordmark.text, 'tickumami')
  assert.deepEqual(NORI_FOLD_MARK, {
    viewBox: '0 0 64 64',
    rx: 15,
    rice: 'M7 42L24 12Q32 1 40 12L57 42Q62 55 49 55H15Q2 55 7 42',
    nori: { x: 15, y: 28, width: 34, height: 29, rx: 5 },
    tick: { x: 32, y: 42, d: 'M-10 0l7 7 13 -14', width: 6 },
  })
  assert.equal(NORI_FOLD_MASCOT.viewBox, '-140 -113 280 220')
  assert.equal(NORI_FOLD_MASCOT.rice, 'M-67 17Q-78 40 -53 48H53Q78 40 67 17L24 -54Q0 -91 -24 -54Z')
  assert.equal(NORI_FOLD_MASCOT.nori, 'M-31 48V21Q-31 14 -24 14H24Q31 14 31 21V48Z')
  assert.deepEqual(NORI_FOLD_MASCOT.umeboshi, { cy: -46, r: 11 })
})

test('light and dark themes use Nori Fold roles', () => {
  assert.deepEqual(
    { bg: noriFoldTheme.light.bg, panel: noriFoldTheme.light.panel, fg: noriFoldTheme.light.fg, line: noriFoldTheme.light.line, accent: noriFoldTheme.light.accent, onAccent: noriFoldTheme.light.onAccent, tick: noriFoldTheme.light.tick },
    { bg: '#FAF8F1', panel: '#DAEDE1', fg: '#163F37', line: '#DADACF', accent: '#163F37', onAccent: '#FFFDF0', tick: '#F36E47' },
  )
  assert.deepEqual(
    { bg: noriFoldTheme.dark.bg, fg: noriFoldTheme.dark.fg, accent: noriFoldTheme.dark.accent, onAccent: noriFoldTheme.dark.onAccent, tick: noriFoldTheme.dark.tick },
    { bg: '#163F37', fg: '#FFFDF0', accent: '#DAEDE1', onAccent: '#163F37', tick: '#F36E47' },
  )
})

test('Expo config wires the Nori Fold launcher, adaptive icons and light/dark splash', () => {
  const expo = app.expo
  assert.equal(expo.icon, './assets/icon.png')
  assert.equal(expo.android.adaptiveIcon.backgroundColor, '#163F37')
  assert.equal(expo.android.adaptiveIcon.foregroundImage, './assets/adaptive.png')
  assert.equal(expo.android.adaptiveIcon.monochromeImage, './assets/adaptive-monochrome.png')

  const splash = expo.plugins.find((plugin: unknown) => Array.isArray(plugin) && plugin[0] === 'expo-splash-screen')
  assert.ok(splash, 'expo-splash-screen plugin is configured')
  assert.equal(splash[1].backgroundColor, '#DAEDE1')
  assert.equal(splash[1].image, './assets/splash.png')
  assert.equal(splash[1].resizeMode, 'contain')
  assert.equal(splash[1].dark.backgroundColor, '#163F37')
  assert.equal(splash[1].dark.image, './assets/splash.png')

  const config = JSON.stringify(app)
  for (const retired of ['#5b2a57', '#7a3a74', '#f3b23c']) assert.ok(!config.toLowerCase().includes(retired), `retired colour ${retired} is gone`)
})

test('Nori Fold PNG assets have platform-safe sizes and alpha', () => {
  const icon = readPng('icon.png')
  assert.deepEqual({ width: icon.width, height: icon.height, depth: icon.depth, colorType: icon.colorType }, { width: 1024, height: 1024, depth: 8, colorType: 2 })
  assert.ok(icon.bytes > 1000, 'icon.png is populated')
  for (const [name, width, height] of [
    ['adaptive.png', 1024, 1024],
    ['adaptive-monochrome.png', 1024, 1024],
    ['nori-fold-mark.png', 512, 512],
    ['splash.png', 1024, 1024],
    ['nori-fold-mascot.png', 560, 440],
  ] as const) {
    const png = readPng(name)
    assert.equal(png.width, width, `${name} width`)
    assert.equal(png.height, height, `${name} height`)
    assert.equal(png.depth, 8, `${name} depth`)
    assert.equal(png.colorType, 6, `${name} has an alpha channel`)
    assert.ok(png.bytes > 1000, `${name} is populated`)
  }
})

test('Android adaptive foregrounds stay inside the 313 px safe circle', () => {
  const adaptive = alphaRadius(readPng('adaptive.png').buffer)
  const monochrome = alphaRadius(readPng('adaptive-monochrome.png').buffer)
  assert.ok(adaptive <= 313, `adaptive foreground radius ${adaptive} fits the safe circle`)
  assert.ok(monochrome <= 313, `monochrome foreground radius ${monochrome} fits the safe circle`)
  assert.ok(Math.abs(adaptive - monochrome) <= 1, 'monochrome uses the same scale as the colour foreground')
  assert.match(readText('../assets/nori-fold-adaptive.svg'), /scale\(0\.6\)/)
  assert.match(readText('../assets/nori-fold-adaptive-monochrome.svg'), /scale\(0\.6\)/)
})

test('splash and in-app marks are rendered at full resolution', () => {
  assert.ok(readPng('splash.png').width >= 1024, 'splash is sharp at 176 dp on 3x screens')
  assert.ok(readPng('nori-fold-mark.png').width >= 512, 'in-app mark is rendered above display size')
})

test('checked-in SVG sources keep the canonical geometry and colours', () => {
  const mark = readText('../assets/nori-fold-mark.svg')
  assert.ok(mark.includes('<rect width="64" height="64" rx="15" fill="#163F37"/>'))
  assert.ok(mark.includes(`<path fill="#FFFDF0" d="${NORI_FOLD_MARK.rice}"/>`))
  assert.ok(mark.includes('<rect x="15" y="28" width="34" height="29" rx="5" fill="#163F37"/>'))
  assert.ok(mark.includes('d="M-10 0l7 7 13 -14" fill="none" stroke="#FFFFFF" stroke-width="6" stroke-linecap="round"'))

  const mascot = readText('../assets/nori-fold-mascot.svg')
  assert.ok(mascot.includes(`d="${NORI_FOLD_MASCOT.rice}"`))
  assert.ok(mascot.includes(`d="${NORI_FOLD_MASCOT.nori}"`))
  assert.ok(mascot.includes('<circle cy="-46" r="11" fill="#F36E47" stroke="none"/>'))
  assert.ok(mascot.includes('viewBox="-140 -113 280 220"'))
})
