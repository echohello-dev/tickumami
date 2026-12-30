import { Stack } from 'expo-router'
import { useColors } from '../lib/theme.ts'
import { BrandTitle } from './BrandMark.tsx'

/** Each tab has its own header: the Nori Fold lockup with the current screen under it. */
export function TabStack({ title }: { title: string }) {
  const c = useColors()
  return (
    <Stack
      screenOptions={{
        title,
        headerTitle: () => <BrandTitle title={title} />,
        headerTitleAlign: 'left',
        headerStyle: { backgroundColor: c.bg },
        headerShadowVisible: false,
        headerTintColor: c.accent,
      }}
    />
  )
}
