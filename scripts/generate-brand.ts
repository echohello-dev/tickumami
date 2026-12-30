// Writes the checked-in Nori Fold assets from brand/nori-fold.ts and rasterises the PNGs.
// Usage: node scripts/generate-brand.ts
import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import {
  noriFoldAppIconSvg,
  noriFoldGlyphSvg,
  noriFoldLockupSvg,
  noriFoldMarkSvg,
  noriFoldMascotSvg,
  noriFoldWordmarkSvg,
} from '../brand/nori-fold.ts'
import { magickDensity } from './raster.ts'

const root = resolve(import.meta.dirname, '..')
const brand = join(root, 'brand')
const pub = join(root, 'public')
mkdirSync(brand, { recursive: true })

const svgs: Record<string, string> = {
  'nori-fold-mark.svg': noriFoldMarkSvg(),
  'nori-fold-glyph.svg': noriFoldGlyphSvg(),
  'nori-fold-app-icon.svg': noriFoldAppIconSvg(),
  'nori-fold-mascot.svg': noriFoldMascotSvg(),
  'nori-fold-wordmark.svg': noriFoldWordmarkSvg(),
  'nori-fold-lockup.svg': noriFoldLockupSvg(),
}
for (const [name, body] of Object.entries(svgs)) writeFileSync(join(brand, name), body)

function rasterise(svg: string, png: string, width: number, intrinsicWidth: number) {
  const input = join(brand, svg)
  const output = join(brand, png)
  mkdirSync(dirname(png), { recursive: true })
  try {
    execFileSync('inkscape', [input, '--export-type=png', `--export-filename=${output}`, `--export-width=${width}`], { stdio: 'ignore' })
  } catch {
    const density = magickDensity(width, intrinsicWidth)
    execFileSync('magick', ['-background', 'none', '-density', String(density), input, '-resize', `${width}x${width}`, output], { stdio: 'ignore' })
  }
}

for (const size of [16, 32, 48]) rasterise('nori-fold-mark.svg', `nori-fold-mark-${size}.png`, size, 64)
for (const size of [180, 192, 512]) rasterise('nori-fold-app-icon.svg', `nori-fold-app-icon-${size}.png`, size, 64)
rasterise('nori-fold-mascot.svg', 'nori-fold-mascot.png', 560, 280)

// The PWA copies live in public/ so they are served at stable root paths.
copyFileSync(join(brand, 'nori-fold-mark.svg'), join(pub, 'icon.svg'))
copyFileSync(join(brand, 'nori-fold-mark-32.png'), join(pub, 'icon-32.png'))
copyFileSync(join(brand, 'nori-fold-app-icon-180.png'), join(pub, 'icon-180.png'))
copyFileSync(join(brand, 'nori-fold-app-icon-192.png'), join(pub, 'icon-192.png'))
copyFileSync(join(brand, 'nori-fold-app-icon-512.png'), join(pub, 'icon-512.png'))
copyFileSync(join(brand, 'nori-fold-app-icon-512.png'), join(pub, 'icon-maskable-512.png'))

console.log('Generated Nori Fold assets in brand/ and public/')
