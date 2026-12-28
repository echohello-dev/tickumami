// The tickumami palette, matching the web app and the icon.
import { useColorScheme } from 'react-native'

const light = { bg: '#fbf9fb', panel: '#f3eef3', fg: '#231f24', muted: '#746c76', line: '#e2dbe3', accent: '#7a3a74', onAccent: '#ffffff', warn: '#b3261e', ok: '#2e7d52', tick: '#f3b23c', plum: '#5b2a57' }
const dark: typeof light = { bg: '#1b181d', panel: '#231f26', fg: '#ece8ee', muted: '#9c93a0', line: '#37313b', accent: '#d896cf', onAccent: '#251022', warn: '#ff8a80', ok: '#7ccf9b', tick: '#f3b23c', plum: '#5b2a57' }

export const useColors = () => (useColorScheme() === 'dark' ? dark : light)
export type Colors = typeof light
export const priorityColor = (c: Colors, p: number) => (p === 1 ? '#d9483b' : p === 2 ? '#e8912d' : p === 3 ? '#3b82d9' : c.muted)
