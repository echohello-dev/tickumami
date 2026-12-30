// The Nori Fold palette, matching the web, desktop, extension and brand source.
import { useColorScheme } from 'react-native'
import { NORI_FOLD, noriFoldColoursFor, type BrandColors } from './brand.ts'

export type Colors = BrandColors
export const useColors = () => noriFoldColoursFor(useColorScheme() === 'dark' ? 'dark' : 'light')
export const priorityColor = (c: Colors, p: number) =>
  p === 1 ? NORI_FOLD.colours.orange : p === 2 ? '#C07A2E' : p === 3 ? '#4D7F72' : c.accent
