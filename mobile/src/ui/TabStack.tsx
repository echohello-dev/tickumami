import { Stack } from 'expo-router'
import { Platform } from 'react-native'
import { useColors } from '../lib/theme.ts'

/** Each tab has its own header: a collapsing large title on iOS, a top app bar on Android. */
export function TabStack({ title }: { title: string }) {
  const c = useColors()
  return (
    <Stack
      screenOptions={{
        title,
        headerLargeTitle: Platform.OS === 'ios',
        headerTransparent: Platform.OS === 'ios',
        headerStyle: Platform.OS === 'ios' ? undefined : { backgroundColor: c.bg },
        headerShadowVisible: false,
        headerTintColor: c.accent,
        headerTitleStyle: { color: c.fg },
        headerLargeTitleStyle: { color: c.fg },
      }}
    />
  )
}
