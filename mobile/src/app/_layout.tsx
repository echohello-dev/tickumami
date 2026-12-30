import { DarkTheme, DefaultTheme, Stack, ThemeProvider, useRouter } from 'expo-router'
import * as Notifications from 'expo-notifications'
import { useEffect } from 'react'
import { useColorScheme } from 'react-native'
import { GestureHandlerRootView } from 'react-native-gesture-handler'
import { watchReminders } from '../lib/reminders.ts'
import { useColors } from '../lib/theme.ts'
import { BrandTitle } from '../ui/BrandMark.tsx'

export default function Root() {
  const c = useColors()
  const router = useRouter()
  const base = useColorScheme() === 'dark' ? DarkTheme : DefaultTheme
  useEffect(() => watchReminders(), [])
  // Tapping a reminder opens its task.
  useEffect(() => {
    const subscription = Notifications.addNotificationResponseReceivedListener((response) => {
      const id = response.notification.request.content.data?.taskId
      if (typeof id === 'string') router.push({ pathname: '/task/[id]', params: { id } })
    })
    return () => subscription.remove()
  }, [router])

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <ThemeProvider value={{ ...base, colors: { ...base.colors, primary: c.accent, background: c.bg, card: c.bg, text: c.fg, border: c.line } }}>
        <Stack
          screenOptions={{
            headerTitle: ({ children }) => <BrandTitle title={typeof children === 'string' ? children : ''} />,
            headerTitleAlign: 'left',
            headerStyle: { backgroundColor: c.bg },
            headerTintColor: c.accent,
            headerTitleStyle: { color: c.fg },
            headerShadowVisible: false,
          }}
        >
          <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
          <Stack.Screen name="add" options={{ presentation: 'formSheet', headerShown: false, sheetAllowedDetents: [0.45, 0.9], sheetGrabberVisible: true, sheetCornerRadius: 22, contentStyle: { backgroundColor: c.bg } }} />
          <Stack.Screen name="task/[id]" options={{ presentation: 'modal', title: 'Task' }} />
          <Stack.Screen name="settings" options={{ presentation: 'modal', title: 'Server' }} />
          <Stack.Screen name="search" options={{ title: 'Search', headerTransparent: false, headerBackButtonDisplayMode: 'minimal' }} />
          <Stack.Screen name="list/[kind]/[id]" options={{ title: '', headerTransparent: false, headerBackButtonDisplayMode: 'minimal' }} />
        </Stack>
      </ThemeProvider>
    </GestureHandlerRootView>
  )
}
