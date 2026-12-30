// Writes the checked-in Nori Fold assets from brand/nori-fold.ts and rasterises the PNGs.
// Usage: node scripts/generate-brand.ts
import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import {
  noriFoldAdaptiveSvg,
  noriFoldAppIconSvg,
  noriFoldGlyphSvg,
  noriFoldLockupSvg,
  noriFoldMarkSvg,
  noriFoldMascotSvg,
  noriFoldWordmarkSvg,
} from '../brand/nori-fold.ts'
import { buildIco } from './ico.ts'
import { magickDensity } from './raster.ts'

const root = resolve(import.meta.dirname, '..')
const brand = join(root, 'brand')
mkdirSync(brand, { recursive: true })

const markSizes = [16, 32, 48, 64, 128, 256, 512, 1024]
const appIconSizes = [128, 180, 192, 512]

const svgs: Record<string, string> = {
  'nori-fold-mark.svg': noriFoldMarkSvg(),
  'nori-fold-glyph.svg': noriFoldGlyphSvg(),
  'nori-fold-app-icon.svg': noriFoldAppIconSvg(),
  'nori-fold-mascot.svg': noriFoldMascotSvg(),
  'nori-fold-wordmark.svg': noriFoldWordmarkSvg(),
  'nori-fold-lockup.svg': noriFoldLockupSvg(),
}
for (const [name, body] of Object.entries(svgs)) writeFileSync(join(brand, name), body)

function rasteriseTo(input: string, output: string, width: number, intrinsicWidth: number) {
  mkdirSync(dirname(output), { recursive: true })
  try {
    execFileSync('inkscape', [input, '--export-type=png', `--export-filename=${output}`, `--export-width=${width}`], { stdio: 'ignore' })
  } catch {
    const density = magickDensity(width, intrinsicWidth)
    execFileSync('magick', ['-background', 'none', '-density', String(density), input, '-resize', `${width}x${width}`, output], { stdio: 'ignore' })
  }
}

function rasterise(svg: string, png: string, width: number, intrinsicWidth: number) {
  rasteriseTo(join(brand, svg), join(brand, png), width, intrinsicWidth)
}

for (const size of markSizes) rasterise('nori-fold-mark.svg', `nori-fold-mark-${size}.png`, size, 64)
for (const size of appIconSizes) rasterise('nori-fold-app-icon.svg', `nori-fold-app-icon-${size}.png`, size, 64)
rasterise('nori-fold-mascot.svg', 'nori-fold-mascot.png', 560, 280)

function copy(from: string, to: string) {
  const dest = join(root, to)
  mkdirSync(dirname(dest), { recursive: true })
  copyFileSync(join(root, from), dest)
}

// PWA copies live in public/ so they are served at stable root paths.
copy('brand/nori-fold-mark.svg', 'public/icon.svg')
copy('brand/nori-fold-mark-32.png', 'public/icon-32.png')
copy('brand/nori-fold-app-icon-180.png', 'public/icon-180.png')
copy('brand/nori-fold-app-icon-192.png', 'public/icon-192.png')
copy('brand/nori-fold-app-icon-512.png', 'public/icon-512.png')
copy('brand/nori-fold-app-icon-512.png', 'public/icon-maskable-512.png')

// Desktop bundle, tray and window copies.
copy('brand/nori-fold-mark.svg', 'desktop/assets/nori-fold-mark.svg')
for (const size of markSizes) copy(`brand/nori-fold-mark-${size}.png`, `desktop/assets/nori-fold-mark-${size}.png`)
const ico = buildIco(
  [16, 32, 48, 64, 128, 256].map((size) => ({
    size,
    png: readFileSync(join(brand, `nori-fold-mark-${size}.png`)),
  })),
)
writeFileSync(join(root, 'desktop/assets/nori-fold-mark.ico'), ico)

// Extension manifest, toolbar and options-page copies.
for (const size of [16, 32, 48]) copy(`brand/nori-fold-mark-${size}.png`, `extension/icons/icon-${size}.png`)
copy('brand/nori-fold-app-icon-128.png', 'extension/icons/icon-128.png')
copy('brand/nori-fold-lockup.svg', 'extension/icons/tickumami-lockup.svg')

// Mobile runtime, adaptive-icon and splash copies. Adaptive foregrounds use the
// canonical safe-zone scale so circular launcher masks cannot clip the glyph.
const mobile = join(root, 'mobile/assets')
mkdirSync(mobile, { recursive: true })
writeFileSync(join(mobile, 'nori-fold-mark.svg'), noriFoldMarkSvg())
writeFileSync(join(mobile, 'nori-fold-mascot.svg'), noriFoldMascotSvg({ size: 560 }))
copy('brand/nori-fold-mark-512.png', 'mobile/assets/nori-fold-mark.png')
copy('brand/nori-fold-mark-1024.png', 'mobile/assets/splash.png')
copy('brand/nori-fold-mascot.png', 'mobile/assets/nori-fold-mascot.png')
writeFileSync(join(mobile, 'nori-fold-adaptive.svg'), noriFoldAdaptiveSvg())
writeFileSync(join(mobile, 'nori-fold-adaptive-monochrome.svg'), noriFoldAdaptiveSvg({ monochrome: true }))
rasteriseTo(join(mobile, 'nori-fold-adaptive.svg'), join(mobile, 'adaptive.png'), 1024, 1024)
rasteriseTo(join(mobile, 'nori-fold-adaptive-monochrome.svg'), join(mobile, 'adaptive-monochrome.png'), 1024, 1024)

console.log('Generated Nori Fold assets in brand/, public/, desktop/assets/, extension/icons/ and mobile/assets/')
