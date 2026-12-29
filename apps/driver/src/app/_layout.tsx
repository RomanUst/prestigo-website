// Keep this import first: crash reporting has to start before any other code.
import '@/crash/init'

import * as Sentry from '@sentry/react-native'
import { Stack } from 'expo-router'
import { StatusBar } from 'expo-status-bar'

function RootLayout() {
  return (
    <>
      <StatusBar style="light" />
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: '#0F1D2C' } }} />
    </>
  )
}

export default Sentry.wrap(RootLayout)
