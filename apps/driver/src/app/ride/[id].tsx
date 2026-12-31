import { useLocalSearchParams, useRouter } from 'expo-router'
import { useCallback } from 'react'

import type { ActiveTrip } from '@shared/driver-api'

import { savedLine } from '@/core/lists'
import { closedView, tripView } from '@/core/trip-view'
import { driver } from '@/platform/driver'
import { useNow, useRefresh, useSeen, useWatched } from '@/platform/hooks'
import { callOffice } from '@/platform/links'
import { S } from '@/strings'
import { Cash, Change, NoShow, Note, Step, Stops } from '@/trip/actions'
import { Closed, Details, Headline, Passengers, Route } from '@/trip/parts'
import { Position } from '@/trip/position'
import { NoticeCards, UnsentCard } from '@/trip/unsent'
import { Button, Card, LoadFailed, Notice, Screen, Spinner, Words } from '@/ui/kit'

export default function RideScreen() {
  const { id } = useLocalSearchParams<{ id: string }>()
  // Another ride is another screen: no draft and no question goes along.
  return <Ride key={id} id={id} />
}

function Ride({ id }: { id: string }) {
  const router = useRouter()
  const feed = driver.trip(id)
  const { data, failed, gone, loadedAt } = useWatched(feed)
  const now = useNow()
  const refresh = useCallback(() => driver.trip(id).refresh(), [id])
  useRefresh(refresh, true)
  // An offer is seen on its own screen only.
  useSeen(id, data?.kind === 'offer' ? null : data, [id])

  const trip = data?.kind === 'active' ? data.trip : undefined
  const closed = data?.kind === 'closed' ? data.closed : undefined

  return (
    <Screen onPull={refresh}>
      {failed && data !== null && loadedAt !== null ? <Notice kind="warn">{savedLine(loadedAt, now)}</Notice> : null}
      <NoticeCards assignmentId={id} />
      {trip ? (
        <Trip trip={trip} />
      ) : closed ? (
        <>
          <Closed view={closedView(closed)} />
          <UnsentCard assignmentId={id} />
          <Cash assignmentId={id} closed={closed} />
        </>
      ) : data?.kind === 'offer' ? (
        <Card>
          <Words>{S.trip.isOffer}</Words>
          <Button label={S.tabs.offers} onPress={() => router.dismissTo('/offers')} />
        </Card>
      ) : gone || data !== null ? (
        <Card>
          <Words>{S.trip.gone}</Words>
        </Card>
      ) : failed ? (
        <LoadFailed onRetry={() => void refresh()} />
      ) : (
        <Spinner />
      )}
      <Button kind="text" label={S.help.title} onPress={() => router.push({ pathname: '/help', params: { ride: id } })} />
      <Button kind="text" label={S.common.callOffice} onPress={callOffice} />
    </Screen>
  )
}

function Trip({ trip }: { trip: ActiveTrip }) {
  const view = tripView(trip)
  return (
    <>
      <Headline view={view} />
      <Change trip={trip} />
      <UnsentCard assignmentId={trip.assignmentId} />
      <Step trip={trip} />
      <Position trip={trip} />
      <NoShow trip={trip} />
      <Stops trip={trip} />
      <Passengers assignmentId={trip.assignmentId} view={view} />
      <Route points={view.route} />
      <Details rows={view.details} />
      <Note trip={trip} />
    </>
  )
}
