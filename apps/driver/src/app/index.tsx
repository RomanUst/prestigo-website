import { useRouter } from 'expo-router'
import { Alert, Linking, Pressable, StyleSheet, Text, View } from 'react-native'

import { DRIVER_API_VERSION } from '@shared/driver-api'

import { getClientInfo } from '@/build-info'
import { colors } from '@/theme'

// The section of the site's privacy policy that covers this app.
// Google Play wants the policy to be reachable from inside the app.
const PRIVACY_URL = 'https://rideprestigo.com/privacy#app'

async function openPrivacyPolicy() {
  try {
    await Linking.openURL(PRIVACY_URL)
  } catch {
    // No browser on the phone: show the address instead.
    Alert.alert('Privacy policy', PRIVACY_URL)
  }
}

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
      <Pressable style={styles.link} accessibilityRole="link" onPress={() => void openPrivacyPolicy()}>
        <Text style={styles.linkText}>Privacy policy</Text>
      </Pressable>
    </View>
  )
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
    backgroundColor: colors.background,
  },
  name: {
    color: colors.gold,
    fontSize: 30,
    fontWeight: '600',
    marginBottom: 16,
  },
  line: {
    color: colors.text,
    fontSize: 17,
    marginBottom: 6,
    textAlign: 'center',
  },
  note: {
    color: colors.muted,
    fontSize: 14,
    marginTop: 24,
    textAlign: 'center',
  },
  link: {
    marginTop: 24,
    minHeight: 48,
    justifyContent: 'center',
    paddingHorizontal: 16,
  },
  linkText: {
    color: colors.gold,
    fontSize: 16,
    textDecorationLine: 'underline',
  },
})
