// The question for alerts on the rides tab, and their state on the driver's own tab.
import * as Device from 'expo-device'
import { useState } from 'react'
import { Platform } from 'react-native'

import { phoneHelp } from '@/core/phone-help'
import { driver } from '@/platform/driver'
import { useWatched } from '@/platform/hooks'
import { openPhoneSettings } from '@/platform/links'
import { S } from '@/strings'
import { Button, Card, Words } from '@/ui/kit'

const { alerts } = driver

function TurnOn() {
  const [asking, setAsking] = useState(false)
  function ask() {
    setAsking(true)
    void alerts.turnOn().finally(() => setAsking(false))
  }
  return <Button label={S.alerts.turnOn} busy={asking} onPress={ask} />
}

/** Stands on the first tab after the sign-in, until the driver has answered the phone. */
export function AlertsQuestion() {
  if (useWatched(alerts.state) !== 'ask') return null
  return (
    <Card>
      <Words as="heading">{S.alerts.title}</Words>
      <Words>{S.alerts.why}</Words>
      <TurnOn />
    </Card>
  )
}

const maker = Platform.OS === 'android' ? `${Device.manufacturer ?? ''} ${Device.brand ?? ''}` : null

export function AlertsCard() {
  const state = useWatched(alerts.state)
  const steps = phoneHelp(maker)
  const [helping, setHelping] = useState(false)
  if (state === 'unknown') return null
  const off = state === 'ask' || state === 'off'
  return (
    <Card>
      <Words as="heading">{S.alerts.title}</Words>
      <Words>{off ? S.alerts.off : S.alerts[state]}</Words>
      {off ? <TurnOn /> : null}
      {state === 'some' ? <Button label={S.alerts.openSettings} onPress={openPhoneSettings} /> : null}
      {steps === null ? null : helping ? (
        <>
          <Words>{S.alerts.helpIntro}</Words>
          {steps.map(step => (
            <Words key={step}>{step}</Words>
          ))}
          <Button kind="plain" label={S.alerts.openSettings} onPress={openPhoneSettings} />
        </>
      ) : (
        <Button kind="text" label={S.alerts.helpOpen} onPress={() => setHelping(true)} />
      )}
    </Card>
  )
}
