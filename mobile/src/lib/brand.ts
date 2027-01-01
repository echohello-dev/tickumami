// Canonical Nori Fold palette and geometry, shared with the repository brand source.
// Geometry and palette come from the original brand workshop (Study 01, Nori Fold / Onigiri).
// Keep this module dependency-free so tests can import it without React Native.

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

/** The large mascot hero (rest pose). View box is the workshop's -140 -113 280 220. */
export const NORI_FOLD_MASCOT = {
  viewBox: '-140 -113 280 220',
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

const colours = NORI_FOLD.colours

export interface BrandColors {
  bg: string
  panel: string
  fg: string
  muted: string
  line: string
  accent: string
  onAccent: string
  warn: string
  ok: string
  tick: string
  nori: string
  salmon: string
  rice: string
  mint: string
}

export const noriFoldTheme: Record<'light' | 'dark', BrandColors> = {
  light: {
    bg: colours.page,
    panel: colours.mint,
    fg: colours.ink,
    muted: '#5B6A62',
    line: colours.border,
    accent: colours.ink,
    onAccent: colours.cream,
    warn: '#B3261E',
    ok: colours.ink,
    tick: colours.orange,
    nori: colours.ink,
    salmon: colours.orange,
    rice: colours.cream,
    mint: colours.mint,
  },
  dark: {
    bg: colours.ink,
    panel: '#214A40',
    fg: colours.cream,
    muted: '#B9CEC3',
    line: '#2F584D',
    accent: colours.mint,
    onAccent: colours.ink,
    warn: '#FF8A80',
    ok: colours.mint,
    tick: colours.orange,
    nori: colours.ink,
    salmon: colours.orange,
    rice: colours.cream,
    mint: colours.mint,
  },
}

export const noriFoldColoursFor = (scheme: 'light' | 'dark') => noriFoldTheme[scheme]
