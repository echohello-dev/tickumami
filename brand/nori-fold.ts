// Canonical Nori Fold identity for tickumami.
// Geometry and palette come from the original brand workshop (Study 01, Nori Fold / Onigiri).
// Keep this module dependency-free: the web app, generators and tests all import it.

export const NORI_FOLD = {
  name: 'Nori Fold',
  mascot: 'Onigiri',
  tagline: 'Nicely wrapped!',
  colours: {
    ink: '#163F37',
    orange: '#F36E47',
    cream: '#FFFDF0',
    mint: '#DAEDE1',
    page: '#FAF8F1',
    card: '#FFFFFF',
    border: '#DADACF',
  },
  wordmark: {
    text: 'tickumami',
    fontFamily: 'Arial, Helvetica, sans-serif',
    fontWeight: 700,
    fontSize: 36,
    letterSpacing: -2,
    markSize: 42,
    gap: 10,
  },
} as const

/** The simplified small mark: a rounded ink tile with the wrapped onigiri and tick. */
export const NORI_FOLD_MARK = {
  viewBox: '0 0 64 64',
  rx: 15,
  rice: 'M7 42L24 12Q32 1 40 12L57 42Q62 55 49 55H15Q2 55 7 42',
  nori: { x: 15, y: 28, width: 34, height: 29, rx: 5 },
  tick: { x: 32, y: 42, d: 'M-10 0l7 7 13 -14', width: 6 },
} as const

/** Android adaptive icon: 60% glyph inside a 1024 px canvas, within the 313 px safe circle. */
export const NORI_FOLD_ADAPTIVE = { size: 1024, scale: 0.6 } as const

/** The large mascot hero (rest pose). View box is the workshop's -140 -113 280 220. */
export const NORI_FOLD_MASCOT = {
  viewBox: '-140 -113 280 220',
  /** Mint disc behind the mascot so ink limbs stay legible on dark surfaces. */
  backing: { cy: -5, r: 106 },
  shadow: { cy: 78, rx: 69, ry: 8, opacity: 0.13 },
  legStrokeWidth: 14,
  legs: 'M-21 36L-26 70H-39M21 36L26 70H39',
  armStrokeWidth: 15,
  armsRest: 'M-30 14Q-75 6 -88 36M30 14Q83 28 92 -12',
  armsHappy: 'M-30 14Q-89 11 -99 -36M30 14Q89 11 99 -36',
  sparkles: 'M-105 -58v-19m-10 10h20M87 -67v-14m-7 7h14M-85 -47l7 -9M109 -50l9 -8',
  bodyStrokeWidth: 5,
  rice: 'M-67 17Q-78 40 -53 48H53Q78 40 67 17L24 -54Q0 -91 -24 -54Z',
  nori: 'M-31 48V21Q-31 14 -24 14H24Q31 14 31 21V48Z',
  umeboshi: { cy: -46, r: 11 },
  tick: 'M-13 30l9 8 17 -16',
  faceY: -12,
  eyeStrokeWidth: 7,
  eyesRest: 'M-16 -4v5M16 -4v5',
  eyesHappy: 'M-22 0q6 -10 12 0M10 0q6 -10 12 0',
  mouth: 'M-5 5q5 6 10 0',
  mouthStrokeWidth: 3.5,
} as const

export interface MarkSvgOptions {
  /** Width and height in pixels. Omit for an intrinsic 64 px tile. */
  size?: number
  /** Accessible label; pass an empty string for a decorative image. */
  label?: string
}

const labelAttr = (label: string) => (label ? ` role="img" aria-label="${label}"` : ' aria-hidden="true"')

export function noriFoldMarkSvg({ size = 64, label = 'tickumami' }: MarkSvgOptions = {}): string {
  const { ink, cream } = NORI_FOLD.colours
  const { viewBox, rx, rice, nori, tick } = NORI_FOLD_MARK
  const dims = size ? ` width="${size}" height="${size}"` : ''
  return `<svg xmlns="http://www.w3.org/2000/svg"${dims} viewBox="${viewBox}"${labelAttr(label)}>
  <rect width="64" height="64" rx="${rx}" fill="${ink}"/>
  <path fill="${cream}" d="${rice}"/>
  <rect x="${nori.x}" y="${nori.y}" width="${nori.width}" height="${nori.height}" rx="${nori.rx}" fill="${ink}"/>
  <path transform="translate(${tick.x} ${tick.y})" d="${tick.d}" fill="none" stroke="#FFFFFF" stroke-width="${tick.width}" stroke-linecap="round"/>
</svg>
`
}

/** The onigiri glyph without its tile, for adaptive icons and busy backgrounds. */
export function noriFoldGlyphSvg({ size = 64, label = 'tickumami' }: MarkSvgOptions = {}): string {
  const { ink, cream } = NORI_FOLD.colours
  const { viewBox, rice, nori, tick } = NORI_FOLD_MARK
  const dims = size ? ` width="${size}" height="${size}"` : ''
  return `<svg xmlns="http://www.w3.org/2000/svg"${dims} viewBox="${viewBox}"${labelAttr(label)}>
  <path fill="${cream}" d="${rice}"/>
  <rect x="${nori.x}" y="${nori.y}" width="${nori.width}" height="${nori.height}" rx="${nori.rx}" fill="${ink}"/>
  <path transform="translate(${tick.x} ${tick.y})" d="${tick.d}" fill="none" stroke="#FFFFFF" stroke-width="${tick.width}" stroke-linecap="round"/>
</svg>
`
}

/** Full-bleed launcher/maskable icon: ink field with the glyph inside the safe zone. */
export function noriFoldAppIconSvg({ size = 64, label = 'tickumami' }: MarkSvgOptions = {}): string {
  const { ink, cream } = NORI_FOLD.colours
  const { viewBox, rice, nori, tick } = NORI_FOLD_MARK
  const dims = size ? ` width="${size}" height="${size}"` : ''
  return `<svg xmlns="http://www.w3.org/2000/svg"${dims} viewBox="${viewBox}"${labelAttr(label)}>
  <rect width="64" height="64" fill="${ink}"/>
  <g transform="translate(32 32) scale(0.8) translate(-32 -32)">
    <path fill="${cream}" d="${rice}"/>
    <rect x="${nori.x}" y="${nori.y}" width="${nori.width}" height="${nori.height}" rx="${nori.rx}" fill="${ink}"/>
    <path transform="translate(${tick.x} ${tick.y})" d="${tick.d}" fill="none" stroke="#FFFFFF" stroke-width="${tick.width}" stroke-linecap="round"/>
  </g>
</svg>
`
}

/** Android adaptive icon foreground, or its monochrome themed-icon mask. */
export function noriFoldAdaptiveSvg({ monochrome = false }: { monochrome?: boolean } = {}): string {
  const { ink, cream } = NORI_FOLD.colours
  const { viewBox, rice, nori, tick } = NORI_FOLD_MARK
  const { size, scale } = NORI_FOLD_ADAPTIVE
  const transform = `translate(32 32) scale(${scale}) translate(-32 -32)`
  const tickPath = `<path transform="translate(${tick.x} ${tick.y})" d="${tick.d}" fill="none" stroke="#FFFFFF" stroke-width="${tick.width}" stroke-linecap="round"/>`
  if (monochrome) {
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="${viewBox}" aria-hidden="true">
  <defs>
    <mask id="fold-cut">
      <rect width="64" height="64" fill="black"/>
      <path fill="white" d="${rice}"/>
      <rect x="${nori.x}" y="${nori.y}" width="${nori.width}" height="${nori.height}" rx="${nori.rx}" fill="black"/>
    </mask>
  </defs>
  <g transform="${transform}">
    <rect width="64" height="64" fill="white" mask="url(#fold-cut)"/>
    <path transform="translate(${tick.x} ${tick.y})" d="${tick.d}" fill="none" stroke="white" stroke-width="${tick.width}" stroke-linecap="round"/>
  </g>
</svg>
`
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="${viewBox}" aria-hidden="true">
  <g transform="${transform}">
    <path fill="${cream}" d="${rice}"/>
    <rect x="${nori.x}" y="${nori.y}" width="${nori.width}" height="${nori.height}" rx="${nori.rx}" fill="${ink}"/>
    ${tickPath}
  </g>
</svg>
`
}

/** The onigiri mascot, resting by default and cheering when `happy` is set. */
export function noriFoldMascotSvg({ happy = false, label = 'Nori Fold onigiri mascot', size }: MarkSvgOptions & { happy?: boolean } = {}): string {
  const { ink, orange, cream } = NORI_FOLD.colours
  const m = NORI_FOLD_MASCOT
  const dims = size ? ` width="${size}" height="${Math.round(size * 220 / 280)}"` : ''
  const arms = happy ? m.armsHappy : m.armsRest
  const eyes = happy ? m.eyesHappy : m.eyesRest
  const sparkles = happy ? `\n    <path stroke="${orange}" d="${m.sparkles}"/>` : ''
  return `<svg xmlns="http://www.w3.org/2000/svg"${dims} viewBox="${m.viewBox}"${labelAttr(label)}>
  <ellipse cy="${m.shadow.cy}" rx="${m.shadow.rx}" ry="${m.shadow.ry}" fill="${ink}" opacity="${m.shadow.opacity}"/>
  <g stroke="${ink}" stroke-linejoin="round" stroke-linecap="round" fill="none" stroke-width="${m.bodyStrokeWidth}">
    <path stroke-width="${m.legStrokeWidth}" d="${m.legs}"/>
    <g stroke-width="${m.armStrokeWidth}"><path d="${arms}"/></g>${sparkles}
    <path fill="${cream}" d="${m.rice}"/>
    <path fill="${ink}" d="${m.nori}"/>
    <circle cy="${m.umeboshi.cy}" r="${m.umeboshi.r}" fill="${orange}" stroke="none"/>
    <path d="${m.tick}" stroke="#FFFFFF"/>
    <g transform="translate(0 ${m.faceY})">
      <path stroke-width="${m.eyeStrokeWidth}" d="${eyes}"/>
      <path d="${m.mouth}" stroke-width="${m.mouthStrokeWidth}"/>
    </g>
  </g>
</svg>
`
}

/** The workshop wordmark: lowercase Arial bold, tightened by 2 px. */
export function noriFoldWordmarkSvg(): string {
  const { ink } = NORI_FOLD.colours
  const w = NORI_FOLD.wordmark
  return `<svg xmlns="http://www.w3.org/2000/svg" width="176" height="44" viewBox="0 0 176 44" role="img" aria-label="${w.text}">
  <text x="1" y="33" font-family="${w.fontFamily}" font-weight="${w.fontWeight}" font-size="${w.fontSize}" letter-spacing="${w.letterSpacing}" fill="${ink}">${w.text}</text>
</svg>
`
}

/** Mark and wordmark side by side, matching the workshop lockup. */
export function noriFoldLockupSvg(): string {
  const { ink } = NORI_FOLD.colours
  const w = NORI_FOLD.wordmark
  const mark = noriFoldMarkSvg({ size: w.markSize })
  const markInner = mark.replace(/^<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '')
  return `<svg xmlns="http://www.w3.org/2000/svg" width="238" height="52" viewBox="0 0 238 52" role="img" aria-label="${w.text}">
  <g transform="translate(0 5) scale(${w.markSize / 64})">${markInner}</g>
  <text x="${w.markSize + w.gap + 1}" y="39" font-family="${w.fontFamily}" font-weight="${w.fontWeight}" font-size="${w.fontSize}" letter-spacing="${w.letterSpacing}" fill="${ink}">${w.text}</text>
</svg>
`
}
