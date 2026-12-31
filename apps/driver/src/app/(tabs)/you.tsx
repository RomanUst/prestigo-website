import { router } from 'expo-router'
import { useState } from 'react'

import { AlertsCard } from '@/alerts/card'
import { OFFICE_PHONE_DISPLAY, PRIVACY_URL } from '@/config'
import { profileCounts, profileRows, savedLine } from '@/core/lists'
import { driver } from '@/platform/driver'
import { useNow, useRefresh, useWatched } from '@/platform/hooks'
import { callOffice, openLink } from '@/platform/links'
import { S } from '@/strings'
import { Button, Card, LoadFailed, Notice, Row, Screen, Sheet, Spinner, Words } from '@/ui/kit'
import { color } from '@/ui/theme'
import { VersionLine } from '@/ui/version-line'

type Removal = { at: 'rest' | 'asking' | 'sending' | 'failed' } | { at: 'sent'; day: string }

const refresh = () => driver.me.refresh()

export default function YouScreen() {
  const { data, failed, loadedAt } = useWatched(driver.me)
  const { entries } = useWatched(driver.outbox)
  const now = useNow()
  const [asking, setAsking] = useState(false)
  const [leaving, setLeaving] = useState(false)
  const [removal, setRemoval] = useState<Removal>({ at: 'rest' })
  useRefresh(refresh)

  function signOut() {
    setAsking(false)
    setLeaving(true)
    void driver.session.signOut().finally(() => setLeaving(false))
  }

  async function askDeletion() {
    setRemoval({ at: 'sending' })
    const day = await driver.askDeletion()
    setRemoval(day === null ? { at: 'failed' } : { at: 'sent', day })
  }

  return (
    <Screen top onPull={refresh}>
      <Words as="display">{S.tabs.you}</Words>
      {data === null ? (
        failed ? <LoadFailed onRetry={() => void refresh()} /> : <Spinner />
      ) : (
        <>
          {failed && loadedAt !== null ? <Notice kind="warn">{savedLine(loadedAt, now)}</Notice> : null}
          <Card>
            <Words as="heading">{data.name || S.you.driver}</Words>
            {profileRows(data).map(row => (
              <Row key={row.label} caption={row.label} lines={[row.value]} />
            ))}
            <Words as="label" ink={color.muted}>
              {S.you.change}
            </Words>
          </Card>
          <Card>
            {profileCounts(data).map(row => (
              <Row key={row.label} caption={row.label} lines={[row.value]} />
            ))}
          </Card>
        </>
      )}
      <AlertsCard />
      <Card>
        <Words as="heading">{S.you.help}</Words>
        <Button kind="plain" label={S.help.title} onPress={() => router.push('/help')} />
        <Words>{OFFICE_PHONE_DISPLAY}</Words>
        <Button kind="plain" label={S.common.callOffice} onPress={callOffice} />
      </Card>
      <Button
        kind="plain"
        label={leaving ? S.you.signingOut : S.you.signOut}
        busy={leaving}
        onPress={() => (entries.length > 0 ? setAsking(true) : signOut())}
      />
      <Words as="label" ink={color.muted}>
        {S.you.signOutHint}
      </Words>
      <Button kind="text" label={S.common.privacy} onPress={() => void openLink(PRIVACY_URL)} />
      {removal.at === 'sent' ? (
        <Notice kind="ok">{S.you.removeSent(removal.day)}</Notice>
      ) : (
        <>
          {removal.at === 'failed' ? (
            <>
              <Notice kind="danger">{S.you.removeFailed}</Notice>
              <Button kind="plain" label={S.common.callOffice} onPress={callOffice} />
            </>
          ) : null}
          <Button kind="text" label={S.you.remove} onPress={() => setRemoval({ at: 'asking' })} />
        </>
      )}
      <VersionLine />
      {asking ? (
        <Sheet
          title={S.you.unsentTitle}
          yes={S.you.signOutYes}
          no={S.you.stay}
          onYes={signOut}
          onClose={() => setAsking(false)}
        >
          <Words>{S.you.unsentBody(entries.length)}</Words>
        </Sheet>
      ) : null}
      {removal.at === 'asking' || removal.at === 'sending' ? (
        <Sheet
          title={S.you.removeTitle}
          yes={S.you.removeYes}
          no={S.you.removeNo}
          sending={removal.at === 'sending'}
          onYes={() => void askDeletion()}
          onClose={() => setRemoval({ at: 'rest' })}
        >
          <Words>{S.you.removeBody}</Words>
        </Sheet>
      ) : null}
    </Screen>
  )
}
