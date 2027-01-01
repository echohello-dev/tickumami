import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { test } from 'node:test'

const root = resolve(import.meta.dirname, '..')
const css = readFileSync(join(root, 'src/web/styles.css'), 'utf8')

function tokenBlock(source: string, selector: RegExp): Record<string, string> {
  const block = source.match(selector)
  assert.ok(block, `missing token block ${selector}`)
  const tokens: Record<string, string> = {}
  for (const match of block[1]!.matchAll(/(--[a-z0-9-]+)\s*:\s*(#[0-9a-fA-F]{6})\b/g)) tokens[match[1]!] = match[2]!.toUpperCase()
  return tokens
}

const light = tokenBlock(css, /:root\s*\{([^}]+)\}/)
const dark = tokenBlock(css, /:root\[data-theme=dark\]\s*\{([^}]+)\}/)

function luminance(hex: string): number {
  const channels = [0, 2, 4]
    .map((i) => parseInt(hex.slice(1 + i, 3 + i), 16) / 255)
    .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
  return 0.2126 * channels[0]! + 0.7152 * channels[1]! + 0.0722 * channels[2]!
}

function contrast(foreground: string, background: string): number {
  const [high, low] = [luminance(foreground), luminance(background)].sort((a, b) => b - a)
  return (high! + 0.05) / (low! + 0.05)
}

function atLeast(tokens: Record<string, string>, fg: string, bg: string, minimum: number, theme: string): number {
  const a = tokens[fg]
  const b = tokens[bg]
  assert.ok(a, `missing ${fg} in ${theme}`)
  assert.ok(b, `missing ${bg} in ${theme}`)
  const ratio = contrast(a, b)
  assert.ok(ratio >= minimum, `${theme}: ${fg} (${a}) on ${bg} (${b}) is ${ratio.toFixed(2)}:1, expected >= ${minimum}:1`)
  return ratio
}

function rgb(hex: string): [number, number, number] {
  return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number]
}

test('light neutral shell keeps charcoal text, neutral secondary text and a single accessible vermilion accent', () => {
  assert.equal(light['--bg'], '#FFFFFF')
  assert.equal(light['--sidebar'], '#FAF9F7')
  assert.equal(light['--accent'], '#C2412D')
  assert.equal(light['--on-accent'], '#FFFFFF')
  assert.equal(light['--ok'], '#1F7A4D')
  assert.equal(light['--p1'], '#C9483B')
  assert.equal(light['--p2'], '#D9822B')
  assert.equal(light['--p3'], '#2F6FB0')
  assert.equal(light['--p4'], '#8B939F')

  for (const surface of ['--bg', '--sidebar', '--surface', '--card']) {
    atLeast(light, '--fg', surface, 7, 'light body')
    atLeast(light, '--heading', surface, 7, 'light heading')
    atLeast(light, '--muted', surface, 4.5, 'light secondary text')
  }
  for (const surface of ['--bg', '--sidebar', '--surface', '--card']) atLeast(light, '--accent', surface, 4.5, 'light accent')
  atLeast(light, '--on-accent', '--accent', 4.5, 'light primary button')
  atLeast(light, '--on-accent', '--accent-hover', 4.5, 'light primary hover')
  atLeast(light, '--accent-ink', '--accent-soft', 4.5, 'light active nav')
  atLeast(light, '--accent-ink', '--sidebar', 4.5, 'light accent text')
  atLeast(light, '--ok', '--bg', 4.5, 'light success')
  atLeast(light, '--warn', '--bg', 4.5, 'light error')
})

test('dark theme is neutral graphite with accessible coral accent and semantic colours', () => {
  for (const token of ['--bg', '--sidebar', '--panel', '--surface', '--card']) {
    const [r, g, b] = rgb(dark[token]!)
    assert.ok(Math.max(r, g, b) - Math.min(r, g, b) <= 8, `${token} ${dark[token]} should be neutral graphite`)
  }
  assert.notEqual(dark['--bg'], '#0E2A24')
  assert.notEqual(dark['--sidebar'], '#12352F')

  for (const surface of ['--bg', '--sidebar', '--card']) {
    atLeast(dark, '--fg', surface, 7, 'dark body')
    atLeast(dark, '--heading', surface, 7, 'dark heading')
    atLeast(dark, '--muted', surface, 4.5, 'dark secondary text')
    atLeast(dark, '--accent', surface, 3, 'dark focus accent')
  }
  atLeast(dark, '--on-accent', '--accent', 4.5, 'dark primary button')
  atLeast(dark, '--on-accent', '--accent-hover', 4.5, 'dark primary hover')
  atLeast(dark, '--accent-ink', '--accent-soft', 4.5, 'dark active nav')
  atLeast(dark, '--accent-ink', '--sidebar', 4.5, 'dark accent text')
  atLeast(dark, '--ok', '--bg', 4.5, 'dark success')
  atLeast(dark, '--warn', '--bg', 4.5, 'dark error')
})

test('label text tones preserve stored label colours and hue while reaching 4.5:1 on white and graphite', () => {
  const labels = ['plum', 'miso', 'nori', 'yuzu', 'shiso', 'sesame', 'chili', 'sea']
  for (const label of labels) {
    for (const surface of ['--bg', '--surface', '--sidebar', '--card']) atLeast(light, `--label-text-${label}`, surface, 4.5, 'light label')
    for (const surface of ['--bg', '--surface', '--card']) atLeast(dark, `--label-text-${label}`, surface, 4.5, 'dark label')
  }
  // @errands (yuzu) and @deep-work (nori) requested checks.
  assert.equal(light['--label-text-yuzu'], '#876E00')
  assert.equal(light['--label-text-nori'], '#2F5D50')
  assert.equal(dark['--label-text-yuzu'], '#C9A400')
  assert.equal(dark['--label-text-nori'], '#4D9782')
  assert.ok(contrast(light['--label-text-yuzu']!, '#FFFFFF') >= 4.5)
  assert.ok(contrast(light['--label-text-nori']!, '#FFFFFF') >= 4.5)
  assert.ok(contrast(dark['--label-text-yuzu']!, '#202327') >= 4.5)
  assert.ok(contrast(dark['--label-text-nori']!, '#202327') >= 4.5)
  // Stored label colours (dots) are untouched, and no saturation filter distorts measured text tones.
  assert.match(css, /\.c-yuzu \{ --c:#c9a400 \}/)
  assert.match(css, /\.c-nori \{ --c:#2f5d50 \}/)
  assert.doesNotMatch(css, /filter:saturate/)
})

test('component styles use semantic theme tokens instead of hard-coded Nori brand ink or beige', () => {
  for (const file of ['assist.css', 'labels.css', 'notifications.css', 'projects.css', 'quickadd.css', 'shortcuts.css']) {
    const component = readFileSync(join(root, 'src/web', file), 'utf8')
    assert.doesNotMatch(component, /var\(--brand-/, `${file} should not reference brand ink/palette variables directly`)
    assert.doesNotMatch(component, /#(?:163f37|f36e47|fffdf0|daede1|faf8f1|f3efe4|e5e0d3)/i, `${file} should not hard-code old shell colours`)
  }
  assert.match(css, /--brand-ink:#163F37; --brand-orange:#F36E47; --brand-cream:#FFFDF0; --brand-mint:#DAEDE1/)
  assert.match(css, /--logo-ink:var\(--brand-ink\)/)
})
