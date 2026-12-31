import { useRouter } from 'expo-router'
import { Pressable, StyleSheet } from 'react-native'

import { getClientInfo } from '@/build-info'
import { testCrashEnabled } from '@/crash/test-crash'
import { S } from '@/strings'

import { Words } from './kit'
import { TARGET, color } from './theme'

/** The installed version. In test builds a long press opens the diagnostics screen. */
export function VersionLine() {
  const router = useRouter()
  const client = getClientInfo()
  const text = client.ok ? S.you.version(client.info.appVersion, client.info.buildNumber) : client.error
  return (
    <Pressable
      style={styles.line}
      delayLongPress={800}
      onLongPress={testCrashEnabled() ? () => router.push('/diagnostics') : undefined}
    >
      <Words as="label" ink={color.muted}>
        {text}
      </Words>
    </Pressable>
  )
}

const styles = StyleSheet.create({
  line: { minHeight: TARGET, alignItems: 'center', justifyContent: 'center' },
})
