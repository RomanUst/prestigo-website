import { useRouter } from 'expo-router'
import { useCallback, useState } from 'react'
import { Pressable, StyleSheet, View } from 'react-native'

import type { RideDayGroup, RideRow } from '@shared/driver-api'

import { AlertsQuestion } from '@/alerts/card'
import { rideRowText, savedLine, shiftMonth } from '@/core/lists'
import { driver } from '@/platform/driver'
import { useNow, useRefresh, useWatched } from '@/platform/hooks'
import { S } from '@/strings'
import { NoticeCards, UnsentCard } from '@/trip/unsent'
import { Badge, Button, Card, LoadFailed, Notice, Screen, Spinner, Words } from '@/ui/kit'
import { TARGET, color, radius, space } from '@/ui/theme'

export default function RidesScreen() {
  const [view, setView] = useState<'upcoming' | 'past'>('upcoming')
  const [month, setMonth] = useState<string | null>(null)
  const refresh = useCallback(
    () => (view === 'upcoming' ? driver.refresh() : driver.past(month).refresh()),
    [view, month],
  )
  useRefresh(refresh)

  return (
    <Screen top onPull={refresh}>
      <Words as="display">{S.tabs.rides}</Words>
      <AlertsQuestion />
      <NoticeCards />
      <UnsentCard />
      <View style={styles.switch} accessibilityRole="tablist">
        <Segment label={S.rides.upcoming} selected={view === 'upcoming'} onPress={() => setView('upcoming')} />
        <Segment label={S.rides.past} selected={view === 'past'} onPress={() => setView('past')} />
      </View>
      {view === 'upcoming' ? <Upcoming /> : <Past key={month ?? ''} month={month} onMonth={setMonth} />}
    </Screen>
  )
}

function Segment({ label, selected, onPress }: { label: string; selected: boolean; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="tab"
      accessibilityState={{ selected }}
      onPress={onPress}
      style={[styles.segment, selected && styles.selected]}
    >
      <Words as="strong" ink={selected ? color.onMain : color.text}>
        {label}
      </Words>
    </Pressable>
  )
}

function Upcoming() {
  const router = useRouter()
  const { data, failed, loadedAt } = useWatched(driver.upcoming)
  const offers = useWatched(driver.offers)
  const { gone } = useWatched(driver.answers)
  const now = useNow()
  if (data === null) return failed ? <LoadFailed onRetry={() => void driver.refresh()} /> : <Spinner />

  const waiting = (offers.data ?? []).filter(offer => !gone.includes(offer.assignmentId)).length
  return (
    <>
      {failed && loadedAt !== null ? <Notice kind="warn">{savedLine(loadedAt, now)}</Notice> : null}
      {data.groups.length === 0 ? (
        <Card>
          <Words as="heading">{S.rides.empty}</Words>
          <Words ink={color.muted}>{S.rides.emptyBody}</Words>
          {waiting > 0 ? (
            <Button kind="plain" label={S.rides.reviewOffers(waiting)} onPress={() => router.navigate('/offers')} />
          ) : null}
        </Card>
      ) : (
        <Groups groups={data.groups} />
      )}
    </>
  )
}

function Past({ month, onMonth }: { month: string | null; onMonth: (month: string) => void }) {
  const feed = driver.past(month)
  const { data, failed, loadedAt } = useWatched(feed)
  const now = useNow()
  if (data === null) return failed ? <LoadFailed onRetry={() => void feed.refresh()} /> : <Spinner />

  return (
    <>
      {failed && loadedAt !== null ? <Notice kind="warn">{savedLine(loadedAt, now)}</Notice> : null}
      <Words as="heading" style={styles.month}>
        {data.monthLabel}
      </Words>
      <View style={styles.arrows}>
        <View style={styles.half}>
          <Button
            kind="plain"
            label={S.rides.previousMonth}
            off={!data.hasEarlier}
            onPress={() => onMonth(shiftMonth(data.month, -1))}
          />
        </View>
        <View style={styles.half}>
          <Button
            kind="plain"
            label={S.rides.nextMonth}
            off={!data.hasLater}
            onPress={() => onMonth(shiftMonth(data.month, 1))}
          />
        </View>
      </View>
      {data.feeTotalLabel ? (
        <Card>
          <Words as="label" ink={color.muted}>
            {S.rides.feesTotal}
          </Words>
          <Words as="heading">{data.feeTotalLabel}</Words>
        </Card>
      ) : null}
      {data.groups.length === 0 ? (
        <Card>
          <Words as="heading">{S.rides.pastEmpty(data.monthLabel)}</Words>
          <Words ink={color.muted}>{S.rides.pastEmptyBody}</Words>
        </Card>
      ) : (
        <Groups groups={data.groups} />
      )}
    </>
  )
}

function Groups({ groups }: { groups: RideDayGroup[] }) {
  return groups.map(group => (
    <View key={group.dateIso} style={styles.group}>
      <Words as="heading">{group.label}</Words>
      {group.rows.map(row => (
        <Ride key={row.assignmentId} row={row} />
      ))}
    </View>
  ))
}

function Ride({ row }: { row: RideRow }) {
  const router = useRouter()
  const text = rideRowText(row)
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={text.name}
      onPress={() => router.push({ pathname: '/ride/[id]', params: { id: row.assignmentId } })}
      style={({ pressed }) => [styles.ride, pressed && styles.pressed]}
    >
      <Words as="heading">{row.time}</Words>
      <View style={styles.rideText}>
        {text.badges.length > 0 ? (
          <View style={styles.badges}>
            {text.badges.map(badge => (
              <Badge key={badge.label} label={badge.label} kind={badge.tone} />
            ))}
          </View>
        ) : null}
        <Words as="strong" numberOfLines={2}>
          {row.pickup}
        </Words>
        <Words numberOfLines={2}>{row.dropoff}</Words>
        <Words as="label" ink={color.muted}>
          {text.meta}
        </Words>
      </View>
    </Pressable>
  )
}

const styles = StyleSheet.create({
  switch: { flexDirection: 'row', borderWidth: 1, borderColor: color.strongLine, borderRadius: radius.button },
  segment: { flex: 1, minHeight: TARGET, alignItems: 'center', justifyContent: 'center', borderRadius: radius.button - 1 },
  selected: { backgroundColor: color.main },
  month: { textAlign: 'center' },
  arrows: { flexDirection: 'row', gap: space.s },
  half: { flex: 1 },
  group: { gap: space.s },
  ride: {
    flexDirection: 'row',
    gap: space.m,
    minHeight: TARGET,
    padding: space.m,
    backgroundColor: color.card,
    borderWidth: 1,
    borderColor: color.line,
    borderRadius: radius.card,
  },
  pressed: { opacity: 0.75 },
  rideText: { flex: 1, gap: space.xs },
  badges: { flexDirection: 'row', flexWrap: 'wrap', gap: space.xs },
})
