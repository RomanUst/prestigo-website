import { StyleSheet, Text, View } from 'react-native'

import { DRIVER_API_VERSION } from '@shared/driver-api'

import { getClientInfo } from '@/build-info'

const NAVY = '#0F1D2C'
const GOLD = '#BFA06A'
const TEXT = '#F4F1EA'
const MUTED = '#9AA6B2'

export default function HomeScreen() {
  const result = getClientInfo()

  return (
    <View style={styles.screen}>
      <Text style={styles.name}>Prestigo Driver</Text>
      {result.ok ? (
        <Text style={styles.line}>
          Version {result.info.appVersion} ({result.info.buildNumber})
        </Text>
      ) : (
        <Text style={styles.line}>{result.error}</Text>
      )}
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
