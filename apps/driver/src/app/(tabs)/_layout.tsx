import { NativeTabs } from 'expo-router/native-tabs'

import { offersBadge } from '@/core/lists'
import { driver } from '@/platform/driver'
import { useWatched } from '@/platform/hooks'
import { S } from '@/strings'
import { color, tone } from '@/ui/theme'

export default function TabsLayout() {
  const offers = useWatched(driver.offers)
  const { gone } = useWatched(driver.answers)
  const badge = offersBadge((offers.data ?? []).filter(offer => !gone.includes(offer.assignmentId)).length)

  return (
    <NativeTabs
      tintColor={color.main}
      iconColor={{ default: color.muted, selected: color.main }}
      labelStyle={{ default: { color: color.muted }, selected: { color: color.main } }}
      backgroundColor={color.card}
      indicatorColor={color.line}
      badgeBackgroundColor={tone.danger.text}
    >
      <NativeTabs.Trigger name="index">
        <NativeTabs.Trigger.Icon sf={{ default: 'car', selected: 'car.fill' }} md="directions_car" />
        <NativeTabs.Trigger.Label>{S.tabs.rides}</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="offers">
        <NativeTabs.Trigger.Icon sf={{ default: 'tray', selected: 'tray.fill' }} md="inbox" />
        <NativeTabs.Trigger.Label>{S.tabs.offers}</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Badge hidden={badge === null}>{badge ?? ''}</NativeTabs.Trigger.Badge>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="you">
        <NativeTabs.Trigger.Icon sf={{ default: 'person', selected: 'person.fill' }} md="person" />
        <NativeTabs.Trigger.Label>{S.tabs.you}</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
    </NativeTabs>
  )
}
