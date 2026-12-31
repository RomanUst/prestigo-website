// Reading a trip: route, passengers, details, closed ride.
import { useRouter } from 'expo-router'
import { useState } from 'react'
import { StyleSheet, View } from 'react-native'

import { googleMapsUrl, wazeUrl } from '@/core/navigation'
import type { ClosedView, DetailRow, PhoneLine, RoutePoint, TripView } from '@/core/trip-view'
import { openLink, sharePage } from '@/platform/links'
import { S } from '@/strings'
import { Badge, Button, Card, Row, Sheet, Words } from '@/ui/kit'
import { color, space } from '@/ui/theme'

export function Headline({ view }: { view: TripView }) {
  return (
    <View style={styles.tight}>
      <View style={styles.badges}>
        {view.status ? <Badge label={view.status} kind="info" /> : null}
        {view.isTest ? <Badge label={S.test} kind="neutral" /> : null}
      </View>
      <Words as="display">{view.when}</Words>
      {view.headline.map((line, index) => (
        <Words key={index} as={index === 0 ? 'strong' : 'body'}>
          {line}
        </Words>
      ))}
    </View>
  )
}

export function Route({ points }: { points: RoutePoint[] }) {
  const [target, setTarget] = useState<RoutePoint | null>(null)
  function open(url: string) {
    setTarget(null)
    void openLink(url)
  }
  return (
    <Card>
      {points.map(point => (
        <View key={point.key} style={styles.tight}>
          <Row
            caption={point.caption}
            lines={[point.address, ...[point.airport, point.waiting].filter(line => line !== null)]}
          />
          <Button
            kind="plain"
            label={S.trip.navigate}
            name={point.navigateTitle}
            onPress={() => setTarget(point)}
          />
        </View>
      ))}
      {target ? (
        <Sheet
          title={target.navigateTitle}
          yes={S.trip.googleMaps}
          onYes={() => open(googleMapsUrl(target.place))}
          no={S.common.cancel}
          onClose={() => setTarget(null)}
        >
          <Words>{target.address}</Words>
          <Button kind="plain" label={S.trip.waze} onPress={() => open(wazeUrl(target.place))} />
        </Sheet>
      ) : null}
    </Card>
  )
}

export function Passengers({ assignmentId, view }: { assignmentId: string; view: TripView }) {
  const router = useRouter()
  const { count, list, hint } = view.passengers
  return (
    <Card>
      <Words as="heading">{S.trip.passengers}</Words>
      {count ? <Words ink={color.muted}>{count}</Words> : null}
      {list.map((passenger, index) => (
        <View key={index} style={styles.tight}>
          <Words as="strong" selectable>
            {passenger.name}
          </Words>
          {passenger.phones.map((phone, at) => (
            <Phone key={at} phone={phone} />
          ))}
          {passenger.hint ? <Words ink={color.muted}>{passenger.hint}</Words> : null}
        </View>
      ))}
      {hint ? <Words ink={color.muted}>{hint}</Words> : null}
      {view.nameSign ? (
        <>
          <Row caption={S.trip.nameSign} lines={[view.nameSign]} />
          <Button
            kind="plain"
            label={S.trip.showSign}
            onPress={() => router.push({ pathname: '/sign/[id]', params: { id: assignmentId } })}
          />
          {view.signPath ? (
            <Button kind="plain" label={S.trip.sendSign} onPress={() => void sharePage(view.signPath!)} />
          ) : null}
        </>
      ) : null}
    </Card>
  )
}

function Phone({ phone }: { phone: PhoneLine }) {
  return (
    <>
      <Words selectable>{phone.shown}</Words>
      {phone.dial ? (
        <View style={styles.pair}>
          <View style={styles.half}>
            <Button
              kind="plain"
              label={S.trip.call}
              name={S.trip.callWho(phone.who)}
              onPress={() => void openLink(`tel:${phone.dial}`)}
            />
          </View>
          <View style={styles.half}>
            <Button
              kind="plain"
              label={S.trip.message}
              name={S.trip.messageWho(phone.who)}
              onPress={() => void openLink(`sms:${phone.dial}`)}
            />
          </View>
        </View>
      ) : null}
    </>
  )
}

export function Details({ rows }: { rows: DetailRow[] }) {
  return (
    <Card>
      <Words as="heading">{S.trip.details}</Words>
      {rows.map((row, index) => (
        <Row key={index} caption={row.caption} lines={row.lines} />
      ))}
    </Card>
  )
}

export function Closed({ view }: { view: ClosedView }) {
  return (
    <>
      <View style={styles.tight}>
        <Words as="display">{view.heading}</Words>
        <Words ink={color.muted}>{view.body}</Words>
      </View>
      <Card>
        {view.rows.map(row => (
          <Row key={row.caption} caption={row.caption} lines={row.lines} />
        ))}
      </Card>
    </>
  )
}

const styles = StyleSheet.create({
  tight: { gap: space.s },
  badges: { flexDirection: 'row', flexWrap: 'wrap', gap: space.xs },
  pair: { flexDirection: 'row', gap: space.s },
  half: { flex: 1 },
})
