import { Platform } from 'react-native'

import { STORE_URL } from '@/config'
import { callOffice, openLink } from '@/platform/links'
import { S } from '@/strings'
import { Button, Screen, Words } from '@/ui/kit'
import { VersionLine } from '@/ui/version-line'
import { Wordmark } from '@/ui/wordmark'

export default function UpdateScreen() {
  const store = Platform.OS === 'ios' ? STORE_URL.ios : STORE_URL.android
  return (
    <Screen top>
      <Wordmark />
      <Words as="display">{S.update.heading}</Words>
      <Words>{S.update.body}</Words>
      {store === null ? (
        <Words>{S.update.noLink}</Words>
      ) : (
        <Button label={S.update.open} onPress={() => void openLink(store)} />
      )}
      <Button kind="plain" label={S.common.callOffice} onPress={callOffice} />
      <VersionLine />
    </Screen>
  )
}
