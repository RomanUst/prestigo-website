import * as Device from 'expo-device'
import { useRouter } from 'expo-router'
import { Alert, Platform } from 'react-native'

import { DRIVER_API_VERSION } from '@shared/driver-api'

import { getClientInfo } from '@/build-info'
import { API_ADDRESS } from '@/config'
import { crashReportingState } from '@/crash/config'
import { causeCrash, testCrashEnabled, type CrashKind } from '@/crash/test-crash'
import { S } from '@/strings'
import { Button, Card, Row, Screen, Words } from '@/ui/kit'
import { color } from '@/ui/theme'

const D = S.diagnostics

// What a crash report is compared with: version, build and phone model.
// Nothing is sent from this screen except by the two test crash buttons.
// The name the owner gave the phone is never read here.
export default function DiagnosticsScreen() {
  const router = useRouter()
  const client = getClientInfo()
  const reporting = crashReportingState()

  const rows: [caption: string, value: string][] = [
    [D.appVersion, client.ok ? client.info.appVersion : client.error],
    [D.buildNumber, client.ok ? client.info.buildNumber : D.unknown],
    [D.contract, DRIVER_API_VERSION],
    [D.server, API_ADDRESS.replace('https://', '')],
    [D.platform, `${Platform.OS} ${Device.osVersion ?? D.unknown}`],
    [D.model, Device.modelName ?? D.unknown],
    [D.crashReporting, reporting],
  ]

  function confirmCrash(kind: CrashKind) {
    const outcome = reporting === 'on' ? D.reportNext : D.reportNone
    Alert.alert(kind === 'js' ? D.crashJs : D.crashNative, `${D.willClose} ${outcome}`, [
      { text: S.common.cancel, style: 'cancel' },
      { text: D.crashNow, style: 'destructive', onPress: () => void causeCrash(kind) },
    ])
  }

  return (
    <Screen>
      <Card>
        {rows.map(([caption, value]) => (
          <Row key={caption} caption={caption} lines={[value]} />
        ))}
      </Card>
      <Words as="label" ink={color.muted}>
        {reporting === 'off' ? D.reportingOff : D.reportingOn}
      </Words>
      {testCrashEnabled() ? (
        <>
          <Button kind="plain" label={D.crashJs} onPress={() => confirmCrash('js')} />
          <Button kind="plain" label={D.crashNative} onPress={() => confirmCrash('native')} />
        </>
      ) : null}
      <Button kind="text" label={S.common.close} onPress={() => router.dismissTo('/')} />
    </Screen>
  )
}
