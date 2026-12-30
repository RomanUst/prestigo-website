// Keep this import first: crash reporting has to start before any other code.
import '@/crash/init'

import * as Sentry from '@sentry/react-native'
import { SplashScreen, Stack } from 'expo-router'
import { StatusBar } from 'expo-status-bar'
import { useEffect, useRef } from 'react'

import { driver } from '@/platform/driver'
import { REFRESH_MS, useAppOpen, useWatched } from '@/platform/hooks'
import { S } from '@/strings'
import { color } from '@/ui/theme'

void SplashScreen.preventAutoHideAsync()

// Never rejects: every store that fails is passed over.
const starting = driver.start()

function RootLayout() {
  const session = useWatched(driver.session)
  const outdated = useWatched(driver.outdated)
  const open = useAppOpen()
  const wasAway = useRef(false)
  const loading = session.phase === 'loading'
  const signedIn = session.phase === 'signed_in'

  // On every return, and every 30 seconds while the app is open: the count of offers stays right on every tab.
  useEffect(() => {
    if (!open) {
      wasAway.current = true
      return
    }
    if (wasAway.current) void starting.then(driver.returned)
    const timer = setInterval(() => void driver.refresh(), REFRESH_MS)
    return () => clearInterval(timer)
  }, [open])

  useEffect(() => {
    if (!loading) SplashScreen.hide()
  }, [loading])

  if (loading) return null

  return (
    <>
      <StatusBar style="dark" />
      <Stack
        screenOptions={{
          headerShown: false,
          contentStyle: { backgroundColor: color.ground },
          headerStyle: { backgroundColor: color.ground },
          headerTintColor: color.link,
          headerTitleStyle: { color: color.text },
          headerShadowVisible: false,
          headerBackTitle: S.common.back,
        }}
      >
        <Stack.Protected guard={outdated}>
          <Stack.Screen name="update" />
        </Stack.Protected>
        <Stack.Protected guard={!outdated && signedIn}>
          <Stack.Screen name="(tabs)" />
          <Stack.Screen name="ride/[id]" options={{ headerShown: true, title: S.trip.title }} />
          <Stack.Screen name="sign/[id]" options={{ animation: 'fade' }} />
        </Stack.Protected>
        <Stack.Protected guard={!outdated && !signedIn}>
          <Stack.Screen name="sign-in" />
        </Stack.Protected>
        <Stack.Screen name="diagnostics" options={{ headerShown: true, title: S.diagnostics.title }} />
      </Stack>
    </>
  )
}

export default Sentry.wrap(RootLayout)
