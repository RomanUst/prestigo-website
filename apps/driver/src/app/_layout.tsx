// Keep this import first: crash reporting has to start before any other code.
import '@/crash/init'

import * as Sentry from '@sentry/react-native'
import { Stack } from 'expo-router'
import { StatusBar } from 'expo-status-bar'

import { colors } from '@/theme'

function RootLayout() {
  return (
    <>
      <StatusBar style="dark" />
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.background } }} />
    </>
  )
}

export default Sentry.wrap(RootLayout)
