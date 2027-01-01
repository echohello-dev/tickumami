// Nori Fold brand lockup and the larger mascot card used in Settings.
import { Image, Platform, StyleSheet, Text, View } from 'react-native'
import { NORI_FOLD } from '../lib/brand.ts'
import { useColors } from '../lib/theme.ts'

const mark = require('../../assets/nori-fold-mark.png')
const mascot = require('../../assets/nori-fold-mascot.png')
const wordmarkFont = Platform.select({ ios: 'Arial', android: 'sans-serif', default: undefined })

export function BrandMark({ size = 28 }: { size?: number }) {
  return <Image source={mark} accessibilityRole="image" accessibilityLabel="Nori Fold mark" style={{ width: size, height: size }} />
}

/** Small mark + workshop wordmark + the current screen title. */
export function BrandTitle({ title }: { title?: string }) {
  const c = useColors()
  return (
    <View style={styles.titleRow}>
      <BrandMark size={28} />
      <View style={styles.titleText}>
        <Text numberOfLines={1} style={[styles.wordmark, { color: c.fg, fontFamily: wordmarkFont }]}>
          {NORI_FOLD.wordmark.text}
        </Text>
        {!!title && (
          <Text numberOfLines={1} style={[styles.screen, { color: c.muted }]}>
            {title}
          </Text>
        )}
      </View>
    </View>
  )
}

/** The resting onigiri hero for the Settings identity card. */
export function BrandCard() {
  const { ink, cream, orange, mint, border } = NORI_FOLD.colours
  return (
    <View style={[styles.card, { backgroundColor: mint, borderColor: border }]}>
      <Image source={mascot} style={styles.mascot} resizeMode="contain" accessibilityRole="image" accessibilityLabel="Nori Fold onigiri mascot" />
      <View style={styles.cardBody}>
        <Text style={[styles.cardWordmark, { color: ink, fontFamily: wordmarkFont }]}>{NORI_FOLD.wordmark.text}</Text>
        <Text style={[styles.cardName, { color: ink }]}>
          {NORI_FOLD.name} · {NORI_FOLD.mascot}
        </Text>
        <Text style={[styles.cardTagline, { color: ink }]}>{NORI_FOLD.tagline}</Text>
        <View style={styles.swatches} accessibilityLabel="Nori Fold palette">
          {[ink, orange, cream, mint].map((colour) => (
            <View key={colour} style={[styles.swatch, { backgroundColor: colour, borderColor: ink }]} />
          ))}
        </View>
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 9 },
  titleText: { justifyContent: 'center' },
  wordmark: { fontSize: 18, lineHeight: 20, fontWeight: '700', letterSpacing: -0.9 },
  screen: { fontSize: 11, lineHeight: 13, fontWeight: '600', letterSpacing: 0.7, textTransform: 'uppercase' },
  card: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14, borderRadius: 22, borderWidth: StyleSheet.hairlineWidth },
  mascot: { width: 112, height: 88 },
  cardBody: { flex: 1, gap: 2 },
  cardWordmark: { fontSize: 25, lineHeight: 27, fontWeight: '700', letterSpacing: -1.2 },
  cardName: { fontSize: 11, lineHeight: 14, fontWeight: '700', letterSpacing: 0.9, textTransform: 'uppercase' },
  cardTagline: { fontSize: 13, lineHeight: 18, opacity: 0.8 },
  swatches: { flexDirection: 'row', gap: 6, marginTop: 6 },
  swatch: { width: 18, height: 18, borderRadius: 6, borderWidth: StyleSheet.hairlineWidth },
})
