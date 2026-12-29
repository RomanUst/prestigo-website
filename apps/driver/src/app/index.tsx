import { useRouter } from 'expo-router'
import { Pressable, StyleSheet, Text, View } from 'react-native'

import { DRIVER_API_VERSION } from '@shared/driver-api'

import { getClientInfo } from '@/build-info'

const NAVY = '#0F1D2C'
const GOLD = '#BFA06A'
const TEXT = '#F4F1EA'
const MUTED = '#9AA6B2'

export default function HomeScreen() {
  const router = useRouter()
  const result = getClientInfo()
  const versionLine = result.ok ? `Version ${result.info.appVersion} (${result.info.buildNumber})` : result.error

  return (
    <View style={styles.screen}>
      <Text style={styles.name}>Prestigo Chauffeur</Text>
      {/* A long press on the version line opens the diagnostics screen. */}
      <Pressable
        onLongPress={() => router.push('/diagnostics')}
        delayLongPress={800}
        accessibilityRole="button"
        accessibilityLabel={versionLine}
        accessibilityHint="Long press to open diagnostics"
      >
        <Text style={styles.line}>{versionLine}</Text>
      </Pressable>
      <Text style={styles.line}>Contract {DRIVER_API_VERSION}</Text>
      <Text style={styles.note}>Test build. Trips are still run in the web cabinet.</Text>
    </View>
  )
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
    backgroundColor: NAVY,
  },
  name: {
    color: GOLD,
    fontSize: 30,
    fontWeight: '600',
    marginBottom: 16,
  },
  line: {
    color: TEXT,
    fontSize: 17,
    marginBottom: 6,
    textAlign: 'center',
  },
  note: {
    color: MUTED,
    fontSize: 14,
    marginTop: 24,
    textAlign: 'center',
  },
})
