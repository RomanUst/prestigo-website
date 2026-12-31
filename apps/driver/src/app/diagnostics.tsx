import * as Device from 'expo-device'
import { useRouter } from 'expo-router'
import { Alert, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'

import { DRIVER_API_VERSION } from '@shared/driver-api'

import { getClientInfo } from '@/build-info'
import { crashReportingState } from '@/crash/config'
import { causeCrash, testCrashEnabled, type CrashKind } from '@/crash/test-crash'
import { colors } from '@/theme'

// What a crash report is compared with: version, build and phone model.
// Nothing is sent from this screen except by the two test crash buttons.
// The name the owner gave the phone is never read here.
export default function DiagnosticsScreen() {
  const router = useRouter()
  const client = getClientInfo()
  const reporting = crashReportingState()

  const rows: [label: string, value: string][] = [
    ['App version', client.ok ? client.info.appVersion : client.error],
    ['Build number', client.ok ? client.info.buildNumber : 'unknown'],
    ['Contract', DRIVER_API_VERSION],
    ['Platform', `${Platform.OS} ${Device.osVersion ?? 'unknown'}`],
    ['Phone model', Device.modelName ?? 'unknown'],
    ['Crash reporting', reporting],
  ]

  function confirmCrash(kind: CrashKind) {
    const title = kind === 'js' ? 'Test crash (JS)' : 'Test crash (native)'
    const outcome =
      reporting === 'on'
        ? 'A report is sent the next time the app is opened.'
        : 'Crash reporting is off, so no report is sent.'
    Alert.alert(title, `The app will close. ${outcome}`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Crash now', style: 'destructive', onPress: () => void causeCrash(kind) },
    ])
  }

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      <Text style={styles.title} accessibilityRole="header">
        Diagnostics
      </Text>

      {rows.map(([label, value]) => (
        <View key={label} style={styles.row} accessible accessibilityLabel={`${label}: ${value}`}>
          <Text style={styles.label}>{label}</Text>
          <Text style={styles.value}>{value}</Text>
        </View>
      ))}

      {reporting === 'off' ? (
        <Text style={styles.note}>Crash reporting: off. No address for reports is set in this build.</Text>
      ) : (
        <Text style={styles.note}>Crash reporting: on. Reports carry technical details of the app and the phone, no name or trip.</Text>
      )}

      {testCrashEnabled() ? (
        <View style={styles.buttons}>
          <Pressable style={styles.button} accessibilityRole="button" onPress={() => confirmCrash('js')}>
            <Text style={styles.buttonText}>Test crash (JS)</Text>
          </Pressable>
          <Pressable style={styles.button} accessibilityRole="button" onPress={() => confirmCrash('native')}>
            <Text style={styles.buttonText}>Test crash (native)</Text>
          </Pressable>
        </View>
      ) : null}

      <Pressable style={styles.back} accessibilityRole="button" onPress={() => router.back()}>
        <Text style={styles.backText}>Back</Text>
      </Pressable>
    </ScrollView>
  )
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: colors.background,
  },
  content: {
    paddingHorizontal: 24,
    paddingTop: 72,
    paddingBottom: 48,
  },
  title: {
    color: colors.gold,
    fontSize: 26,
    fontWeight: '600',
    marginBottom: 20,
  },
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.line,
  },
  label: {
    color: colors.muted,
    fontSize: 16,
  },
  value: {
    color: colors.text,
    fontSize: 16,
    flexShrink: 1,
    marginLeft: 16,
    textAlign: 'right',
  },
  note: {
    color: colors.muted,
    fontSize: 14,
    marginTop: 20,
  },
  buttons: {
    marginTop: 28,
  },
  button: {
    borderWidth: 1,
    borderColor: colors.gold,
    borderRadius: 8,
    paddingVertical: 14,
    marginBottom: 12,
    alignItems: 'center',
  },
  buttonText: {
    color: colors.gold,
    fontSize: 16,
    fontWeight: '600',
  },
  back: {
    marginTop: 16,
    paddingVertical: 14,
    alignItems: 'center',
  },
  backText: {
    color: colors.text,
    fontSize: 16,
  },
})
