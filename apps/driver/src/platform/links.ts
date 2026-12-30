// Everything that leaves the app: a call, a message, a map, the store.
import { Alert, Linking } from 'react-native'

import { OFFICE_TEL_URL } from '@/config'
import { S } from '@/strings'

export async function openLink(url: string): Promise<void> {
  try {
    await Linking.openURL(url)
  } catch {
    Alert.alert(S.common.cannotOpen)
  }
}

export const callOffice = () => void openLink(OFFICE_TEL_URL)

export const openPhoneSettings = () => void Linking.openSettings().catch(() => Alert.alert(S.common.cannotOpen))
