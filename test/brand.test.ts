import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import {
  NORI_FOLD,
  NORI_FOLD_ADAPTIVE,
  NORI_FOLD_MARK,
  NORI_FOLD_MASCOT,
  noriFoldAdaptiveSvg,
  noriFoldAppIconSvg,
  noriFoldGlyphSvg,
  noriFoldLockupSvg,
  noriFoldMarkSvg,
  noriFoldMascotSvg,
  noriFoldWordmarkSvg,
} from '../brand/nori-fold.ts'
import { buildIco } from '../scripts/ico.ts'
import { magickDensity } from '../scripts/raster.ts'

const root = resolve(import.meta.dirname, '..')
const read = (path: string) => readFileSync(join(root, path), 'utf8')

function pngSize(path: string) {
  const bytes = readFileSync(join(root, path))
  assert.equal(bytes.subarray(0, 8).toString('hex'), '89504e470d0a1a0a', `${path} is a PNG`)
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) }
}

test('Nori Fold palette and small mark match the workshop', () => {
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
  assert.equal(NORI_FOLD.wordmark.text, 'tickumami')
  assert.equal(NORI_FOLD.wordmark.fontFamily, 'Arial, Helvetica, sans-serif')
  assert.equal(NORI_FOLD.wordmark.fontWeight, 700)
  assert.equal(NORI_FOLD.wordmark.fontSize, 36)
  assert.equal(NORI_FOLD.wordmark.letterSpacing, -2)

  assert.equal(NORI_FOLD_MARK.viewBox, '0 0 64 64')
  assert.equal(NORI_FOLD_MARK.rx, 15)
  assert.equal(NORI_FOLD_MARK.rice, 'M7 42L24 12Q32 1 40 12L57 42Q62 55 49 55H15Q2 55 7 42')
  assert.deepEqual(NORI_FOLD_MARK.nori, { x: 15, y: 28, width: 34, height: 29, rx: 5 })
  assert.deepEqual(NORI_FOLD_MARK.tick, { x: 32, y: 42, d: 'M-10 0l7 7 13 -14', width: 6 })
})

test('Nori Fold mascot keeps the workshop geometry', () => {
  assert.equal(NORI_FOLD_MASCOT.viewBox, '-140 -113 280 220')
  assert.equal(NORI_FOLD_MASCOT.rice, 'M-67 17Q-78 40 -53 48H53Q78 40 67 17L24 -54Q0 -91 -24 -54Z')
  assert.equal(NORI_FOLD_MASCOT.nori, 'M-31 48V21Q-31 14 -24 14H24Q31 14 31 21V48Z')
  assert.equal(NORI_FOLD_MASCOT.legs, 'M-21 36L-26 70H-39M21 36L26 70H39')
  assert.equal(NORI_FOLD_MASCOT.armsRest, 'M-30 14Q-75 6 -88 36M30 14Q83 28 92 -12')
  assert.equal(NORI_FOLD_MASCOT.tick, 'M-13 30l9 8 17 -16')
  assert.deepEqual(NORI_FOLD_MASCOT.umeboshi, { cy: -46, r: 11 })
  assert.deepEqual(NORI_FOLD_MASCOT.backing, { cy: -5, r: 106 })

  const resting = noriFoldMascotSvg()
  assert.match(resting, /fill="#F36E47"/)
  assert.match(resting, /M-30 14Q-75 6 -88 36/)
  assert.doesNotMatch(resting, /M-105 -58v-19/)
  const happy = noriFoldMascotSvg({ happy: true })
  assert.match(happy, /M-30 14Q-89 11 -99 -36/)
  assert.match(happy, /M-105 -58v-19/)
  assert.match(happy, /M-22 0q6 -10 12 0/)
})

test('canonical SVGs are checked in and stay in sync with brand/nori-fold.ts', () => {
  assert.equal(read('brand/nori-fold-mark.svg'), noriFoldMarkSvg())
  assert.equal(read('brand/nori-fold-glyph.svg'), noriFoldGlyphSvg())
  assert.equal(read('brand/nori-fold-app-icon.svg'), noriFoldAppIconSvg())
  assert.equal(read('brand/nori-fold-mascot.svg'), noriFoldMascotSvg())
  assert.equal(read('brand/nori-fold-wordmark.svg'), noriFoldWordmarkSvg())
  assert.equal(read('brand/nori-fold-lockup.svg'), noriFoldLockupSvg())

  const mark = noriFoldMarkSvg()
  assert.match(mark, /<rect width="64" height="64" rx="15" fill="#163F37"\/>/)
  assert.match(mark, /<path fill="#FFFDF0" d="M7 42L24 12Q32 1 40 12L57 42Q62 55 49 55H15Q2 55 7 42"\/>/)
  assert.match(mark, /stroke="#FFFFFF" stroke-width="6" stroke-linecap="round"/)
  assert.doesNotMatch(mark, /var\(--/)
  assert.equal(noriFoldMarkSvg({ size: 48, label: '' }).includes('width="48" height="48"'), true)
  assert.match(noriFoldMarkSvg({ label: '' }), /aria-hidden="true"/)

  assert.match(noriFoldGlyphSvg(), /<path fill="#FFFDF0"/)
  assert.doesNotMatch(noriFoldGlyphSvg(), /<rect width="64" height="64"/)
  assert.match(noriFoldAppIconSvg(), /<rect width="64" height="64" fill="#163F37"\/>/)
  assert.match(noriFoldAppIconSvg(), /scale\(0\.8\)/)
  assert.match(noriFoldLockupSvg(), /scale\(0\.65625\)/)
  assert.match(noriFoldWordmarkSvg(), /font-family="Arial, Helvetica, sans-serif" font-weight="700" font-size="36" letter-spacing="-2"/)
})

test('public PWA icons are the generated Nori Fold files', () => {
  assert.equal(read('public/icon.svg'), noriFoldMarkSvg())
  assert.deepEqual(readFileSync(join(root, 'public/icon-32.png')), readFileSync(join(root, 'brand/nori-fold-mark-32.png')))
  assert.deepEqual(readFileSync(join(root, 'public/icon-180.png')), readFileSync(join(root, 'brand/nori-fold-app-icon-180.png')))
  assert.deepEqual(readFileSync(join(root, 'public/icon-192.png')), readFileSync(join(root, 'brand/nori-fold-app-icon-192.png')))
  assert.deepEqual(readFileSync(join(root, 'public/icon-512.png')), readFileSync(join(root, 'brand/nori-fold-app-icon-512.png')))
  assert.deepEqual(readFileSync(join(root, 'public/icon-maskable-512.png')), readFileSync(join(root, 'brand/nori-fold-app-icon-512.png')))

  for (const [path, size] of [
    ['brand/nori-fold-mark-16.png', 16],
    ['brand/nori-fold-mark-32.png', 32],
    ['brand/nori-fold-mark-48.png', 48],
    ['brand/nori-fold-app-icon-180.png', 180],
    ['brand/nori-fold-app-icon-192.png', 192],
    ['brand/nori-fold-app-icon-512.png', 512],
    ['public/icon-32.png', 32],
    ['public/icon-180.png', 180],
    ['public/icon-192.png', 192],
    ['public/icon-512.png', 512],
    ['public/icon-maskable-512.png', 512],
  ] as const) {
    assert.deepEqual(pngSize(path), { width: size, height: size }, path)
  }
  assert.deepEqual(pngSize('brand/nori-fold-mascot.png'), { width: 560, height: 440 })
})

test('manifest, page head and styles use the Nori Fold palette', () => {
  const manifest = JSON.parse(read('public/manifest.webmanifest')) as {
    theme_color: string
    background_color: string
    icons: { src: string; sizes: string; type: string; purpose?: string }[]
  }
  assert.equal(manifest.theme_color, '#163F37')
  assert.equal(manifest.background_color, '#FAF8F1')
  for (const icon of manifest.icons) {
    const file = join(root, 'public', icon.src.replace(/^\//, ''))
    assert.equal(existsSync(file), true, `${icon.src} exists`)
    if (icon.type === 'image/png' && icon.sizes !== 'any') {
      const [width, height] = icon.sizes.split('x').map(Number)
      assert.deepEqual(pngSize(join('public', icon.src.replace(/^\//, ''))), { width, height })
    }
  }
  assert.ok(manifest.icons.some((i) => i.sizes === '192x192' && i.purpose === 'any'))
  assert.ok(manifest.icons.some((i) => i.sizes === '512x512' && i.purpose === 'any'))
  assert.ok(manifest.icons.some((i) => i.sizes === '512x512' && i.purpose === 'maskable'))

  const html = read('index.html')
  assert.match(html, /<meta name="theme-color" content="#163F37" \/>/)
  assert.match(html, /<link rel="manifest" href="\/manifest\.webmanifest"/)
  assert.match(html, /<link rel="icon" href="\/icon\.svg" type="image\/svg\+xml" \/>/)
  assert.match(html, /<link rel="icon" href="\/icon-32\.png" sizes="32x32" type="image\/png" \/>/)
  assert.match(html, /<link rel="apple-touch-icon" href="\/icon-180\.png" \/>/)

  const css = read('src/web/styles.css')
  for (const token of ['--brand-ink:#163F37', '--brand-orange:#F36E47', '--brand-cream:#FFFDF0', '--brand-mint:#DAEDE1']) {
    assert.ok(css.includes(token), token)
  }
  for (const legacy of ['#7a3a74', '#5b2a57', '#d896cf', '#fbf9fb']) assert.equal(css.toLowerCase().includes(legacy), false, `legacy colour ${legacy}`)
  assert.equal(read('public/sw.js').includes("const CACHE = 'tk-shell-v3'"), true)
})

test('desktop and extension assets mirror the canonical Nori Fold files', () => {
  assert.equal(read('desktop/assets/nori-fold-mark.svg'), read('brand/nori-fold-mark.svg'))
  for (const size of [16, 32, 48]) {
    assert.deepEqual(
      readFileSync(join(root, `extension/icons/icon-${size}.png`)),
      readFileSync(join(root, `brand/nori-fold-mark-${size}.png`)),
      `extension/icons/icon-${size}.png matches the canonical mark`,
    )
  }
  assert.deepEqual(
    readFileSync(join(root, 'extension/icons/icon-128.png')),
    readFileSync(join(root, 'brand/nori-fold-app-icon-128.png')),
    'extension/icons/icon-128.png matches the canonical app icon',
  )
  assert.equal(read('extension/icons/tickumami-lockup.svg'), read('brand/nori-fold-lockup.svg'))

  for (const size of [16, 32, 48, 64, 128, 256, 512, 1024]) {
    assert.deepEqual(
      readFileSync(join(root, `desktop/assets/nori-fold-mark-${size}.png`)),
      readFileSync(join(root, `brand/nori-fold-mark-${size}.png`)),
      `desktop mark ${size} matches the canonical mark`,
    )
    assert.deepEqual(pngSize(`brand/nori-fold-mark-${size}.png`), { width: size, height: size })
  }
  assert.deepEqual(pngSize('brand/nori-fold-app-icon-128.png'), { width: 128, height: 128 })

  const ico = readFileSync(join(root, 'desktop/assets/nori-fold-mark.ico'))
  assert.equal(ico.readUInt16LE(0), 0)
  assert.equal(ico.readUInt16LE(2), 1)
  assert.equal(ico.readUInt16LE(4), 6)
  const icoSizes: number[] = []
  for (let i = 0; i < 6; i++) {
    const entry = 6 + i * 16
    const dimension = ico[entry]!
    icoSizes.push(dimension === 0 ? 256 : dimension)
    assert.equal(ico[entry + 1], dimension)
    const length = ico.readUInt32LE(entry + 8)
    const offset = ico.readUInt32LE(entry + 12)
    assert.equal(ico.subarray(offset, offset + 8).toString('hex'), '89504e470d0a1a0a')
    assert.ok(offset + length <= ico.length)
  }
  assert.deepEqual(icoSizes, [16, 32, 48, 64, 128, 256])
})

test('mobile assets and Expo config mirror the canonical Nori Fold identity', () => {
  assert.deepEqual(NORI_FOLD_ADAPTIVE, { size: 1024, scale: 0.6 })
  assert.equal(read('mobile/assets/nori-fold-mark.svg'), read('brand/nori-fold-mark.svg'))
  assert.equal(read('mobile/assets/nori-fold-mascot.svg'), noriFoldMascotSvg({ size: 560 }))
  assert.equal(read('mobile/assets/nori-fold-adaptive.svg'), noriFoldAdaptiveSvg())
  assert.equal(read('mobile/assets/nori-fold-adaptive-monochrome.svg'), noriFoldAdaptiveSvg({ monochrome: true }))
  assert.match(read('mobile/assets/nori-fold-adaptive.svg'), /scale\(0\.6\)/)
  assert.match(read('mobile/assets/nori-fold-adaptive-monochrome.svg'), /scale\(0\.6\)/)
  for (const [path, width, height] of [
    ['mobile/assets/icon.png', 1024, 1024],
    ['mobile/assets/adaptive.png', 1024, 1024],
    ['mobile/assets/adaptive-monochrome.png', 1024, 1024],
    ['mobile/assets/nori-fold-mark.png', 512, 512],
    ['mobile/assets/splash.png', 1024, 1024],
    ['mobile/assets/nori-fold-mascot.png', 560, 440],
  ] as const) {
    assert.deepEqual(pngSize(path), { width, height }, path)
  }
  assert.deepEqual(
    readFileSync(join(root, 'mobile/assets/nori-fold-mark.png')),
    readFileSync(join(root, 'brand/nori-fold-mark-512.png')),
  )
  assert.deepEqual(
    readFileSync(join(root, 'mobile/assets/splash.png')),
    readFileSync(join(root, 'brand/nori-fold-mark-1024.png')),
  )
  assert.deepEqual(
    readFileSync(join(root, 'mobile/assets/nori-fold-mascot.png')),
    readFileSync(join(root, 'brand/nori-fold-mascot.png')),
  )

  const app = JSON.parse(read('mobile/app.json')) as {
    expo: {
      icon: string
      android: { adaptiveIcon: { backgroundColor: string; foregroundImage: string; monochromeImage: string } }
      plugins: unknown[]
    }
  }
  assert.equal(app.expo.icon, './assets/icon.png')
  assert.equal(app.expo.android.adaptiveIcon.backgroundColor, '#163F37')
  assert.equal(app.expo.android.adaptiveIcon.foregroundImage, './assets/adaptive.png')
  assert.equal(app.expo.android.adaptiveIcon.monochromeImage, './assets/adaptive-monochrome.png')
  const splash = app.expo.plugins.find((plugin) => Array.isArray(plugin) && plugin[0] === 'expo-splash-screen') as
    | [string, { backgroundColor: string; image: string; dark: { backgroundColor: string; image: string } }]
    | undefined
  assert.ok(splash)
  assert.equal(splash[1].backgroundColor, '#DAEDE1')
  assert.equal(splash[1].dark.backgroundColor, '#163F37')
  assert.equal(splash[1].image, './assets/splash.png')
  assert.equal(splash[1].dark.image, './assets/splash.png')

  const mobileBrand = read('mobile/src/lib/brand.ts')
  for (const hex of ['#163F37', '#F36E47', '#FFFDF0', '#DAEDE1', '#FAF8F1', '#DADACF']) {
    assert.ok(mobileBrand.includes(hex), `mobile brand token ${hex}`)
  }
  for (const legacy of ['#5b2a57', '#7a3a74', '#d896cf', '#f3b23c', '#fbf9fb', '#f3eef3']) {
    assert.equal(mobileBrand.toLowerCase().includes(legacy), false, `legacy mobile colour ${legacy}`)
    assert.equal(read('mobile/app.json').toLowerCase().includes(legacy), false, `legacy app.json colour ${legacy}`)
  }
})

test('ICO writer encodes 256 px as zero and rejects bad sizes', () => {
  const ico = buildIco([
    { size: 256, png: Buffer.from([1, 2, 3]) },
    { size: 32, png: Buffer.from([4]) },
  ])
  assert.equal(ico.readUInt16LE(4), 2)
  assert.equal(ico[6], 0)
  assert.equal(ico[22], 32)
  assert.throws(() => buildIco([{ size: 0, png: Buffer.alloc(0) }]))
  assert.throws(() => buildIco([{ size: 512, png: Buffer.alloc(0) }]))
})

test('brand generator renders fallback rasters at the target density', () => {
  assert.equal(magickDensity(512, 64), 768)
  assert.equal(magickDensity(180, 64), 270)
  assert.equal(magickDensity(560, 280), 192)
  assert.equal(magickDensity(16, 64), 96)
  assert.throws(() => magickDensity(0, 64))
  const generator = read('scripts/generate-brand.ts')
  assert.match(generator, /'-density', String\(density\), input/)
  assert.match(generator, /magickDensity/)
  assert.match(read('scripts/raster.ts'), /export function magickDensity/)
  for (const destination of [
    'public/icon.svg',
    'desktop/assets/nori-fold-mark.svg',
    'desktop/assets/nori-fold-mark.ico',
    'extension/icons/icon-',
    'extension/icons/tickumami-lockup.svg',
    'mobile/assets/nori-fold-mark.png',
    'mobile/assets/splash.png',
    'nori-fold-adaptive.svg',
    'adaptive.png',
    'adaptive-monochrome.png',
  ]) {
    assert.ok(generator.includes(destination), `generator syncs ${destination}`)
  }
})

test('README, design spec and web components point at the canonical brand', () => {
  const readme = read('README.md')
  assert.match(readme, /Nori Fold/)
  assert.match(readme, /brand\/nori-fold-mark-48\.png/)
  assert.match(readme, /\[`brand\/`\]\(brand\/\)/)
  assert.match(readme, /## Using it/)
  assert.match(readme, /## Clean-room rules/)
  assert.match(readme, /## What works/)

  const spec = read('docs/superpowers/specs/2026-12-28-tickumami-design.md')
  assert.match(spec, /## Identity/)
  assert.match(spec, /Nori Fold/)
  assert.match(spec, /`brand\/`/)

  const brand = read('src/web/brand.tsx')
  assert.match(brand, /from '\.\.\/\.\.\/brand\/nori-fold\.ts'/)
  assert.match(brand, /export function NoriMark/)
  assert.match(brand, /export function Wordmark/)
  assert.match(brand, /export function BrandLockup/)
  assert.match(brand, /export function NoriMascot/)
  assert.match(brand, /backing = true/)
  assert.match(brand, /fill=\{mint\}/)
  assert.match(brand, /m\.backing\.r/)
  assert.match(brand, /label = 'tickumami'/)
  assert.match(brand, /aria-hidden=\{label \? undefined : true\}/)
  assert.match(brand, /<NoriMark size=\{size\} label="" \/>/)

  const app = read('src/web/App.tsx')
  assert.match(app, /BrandLockup/)
  assert.match(app, /NoriMascot/)
  const views = read('src/web/Views.tsx')
  assert.match(views, /NoriMascot/)
})
