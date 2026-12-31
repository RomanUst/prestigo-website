// Everything that leaves the app: a call, a message, a map, the store.
import { Alert, Linking, Platform, Share } from 'react-native'

import { API_ADDRESS, OFFICE_TEL_URL } from '@/config'
import { S } from '@/strings'

export async function openLink(url: string): Promise<void> {
  try {
    await Linking.openURL(url)
  } catch {
    Alert.alert(S.common.cannotOpen)
  }
}

/** The share sheet of the phone with the address of a page of the site. */
export async function sharePage(path: string): Promise<void> {
  const url = `${API_ADDRESS}${path}`
  try {
    // Android shares text only.
    await Share.share(Platform.OS === 'ios' ? { url } : { message: url })
  } catch {
    Alert.alert(S.common.cannotOpen)
  }
}

export const callOffice = () => void openLink(OFFICE_TEL_URL)

export const openPhoneSettings = () => void Linking.openSettings().catch(() => Alert.alert(S.common.cannotOpen))
