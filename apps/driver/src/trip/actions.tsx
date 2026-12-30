// Driving a trip: the one next step, stops, no-show, cash, note, changes.
// Nothing here changes the trip itself: a tap goes into the queue, and only the
// server's answer moves the trip on.
import { useState } from 'react'
import { StyleSheet, View } from 'react-native'

import type { ActiveTrip, ClosedRide } from '@shared/driver-api'

import type { Tap } from '@/core/outbox'
import {
  NOTE_MAX,
  cashControl,
  changeCard,
  confirmCash,
  confirmNoShow,
  confirmStep,
  noShowControl,
  stepControl,
  stopRows,
  type Confirm,
} from '@/core/trip-actions'
import { driver } from '@/platform/driver'
import { useNow } from '@/platform/hooks'
import { callOffice } from '@/platform/links'
import { allowLocation, askForLocation, locationAnswer, positionForMark, type LocationAnswer } from '@/platform/location'
import { S } from '@/strings'
import { useOutboxOf } from '@/trip/use-outbox'
import { Button, Card, Field, Notice, Sheet, Words } from '@/ui/kit'
import { color, space, tone } from '@/ui/theme'

/** The question before an action that matters. The tap is on the phone at once, so the sheet closes at once. */
function ConfirmSheet({ confirm, onYes, onClose }: { confirm: Confirm; onYes: () => void; onClose: () => void }) {
  return (
    <Sheet title={confirm.title} yes={confirm.yes} no={confirm.no} onYes={onYes} onClose={onClose}>
      {confirm.cash ? (
        <Notice kind="warn" title={S.cash.collect}>
          <Words as="display" ink={tone.warn.text}>
            {confirm.cash.amount}
          </Words>
          {confirm.cash.lines.map(line => (
            <Words key={line} ink={tone.warn.text}>
              {line}
            </Words>
          ))}
        </Notice>
      ) : null}
      {confirm.body.map(line => (
        <Words key={line}>{line}</Words>
      ))}
    </Sheet>
  )
}

function useAsk(assignmentId: string) {
  const [asked, setAsked] = useState<{ confirm: Confirm; tap: Tap } | null>(null)
  const sheet = asked ? (
    <ConfirmSheet
      confirm={asked.confirm}
      onYes={() => {
        setAsked(null)
        void driver.outbox.add(assignmentId, asked.tap)
      }}
      onClose={() => setAsked(null)}
    />
  ) : null
  return { ask: (confirm: Confirm, tap: Tap) => setAsked({ confirm, tap }), sheet }
}

export function Step({ trip }: { trip: ActiveTrip }) {
  const { entries } = useOutboxOf(trip.assignmentId)
  const unlocksAt = trip.unlocksAt === null ? NaN : Date.parse(trip.unlocksAt)
  const now = useNow(Number.isFinite(unlocksAt) ? unlocksAt : null)
  const { ask, sheet } = useAsk(trip.assignmentId)
  const control = stepControl(trip, entries, now)

  if (control.kind === 'ready') {
    const { step } = control
    return (
      <>
        <Button tall label={control.label} onPress={() => ask(confirmStep(trip, step), { type: 'step', step })} />
        {sheet}
      </>
    )
  }
  if (control.kind === 'unsent') return <Button tall busy label={control.label} onPress={() => undefined} />
  if (control.kind === 'unknown') {
    return (
      <Notice kind="warn">
        <Words ink={tone.warn.text}>{control.line}</Words>
        <Button kind="plain" label={S.common.callOffice} onPress={callOffice} />
      </Notice>
    )
  }
  return (
    <Notice kind="neutral" title={control.title}>
      {control.line}
    </Notice>
  )
}

export function NoShow({ trip }: { trip: ActiveTrip }) {
  const { entries } = useOutboxOf(trip.assignmentId)
  const availableAt = trip.noShow.availableAt === null ? NaN : Date.parse(trip.noShow.availableAt)
  const now = useNow(Number.isFinite(availableAt) ? availableAt : null)
  const { ask, sheet } = useAsk(trip.assignmentId)
  const control = noShowControl(trip, entries, now)
  if (control === null) return null
  if (control.kind === 'text') return <Notice kind="info">{control.text}</Notice>
  return (
    <>
      <Button kind="plain" label={S.noShow.ask} onPress={() => ask(confirmNoShow(), { type: 'request_no_show' })} />
      {sheet}
    </>
  )
}

export function Change({ trip }: { trip: ActiveTrip }) {
  const { entries } = useOutboxOf(trip.assignmentId)
  const card = changeCard(trip, entries)
  if (card === null) return null
  return (
    <Notice kind="warn" title={S.change.title}>
      <Words ink={tone.warn.text}>{card.text}</Words>
      <Button
        kind="plain"
        label={S.change.seen}
        onPress={() => void driver.outbox.add(trip.assignmentId, { type: 'ack_trip_change', at: card.at })}
      />
    </Notice>
  )
}

export function Cash({ assignmentId, closed }: { assignmentId: string; closed: ClosedRide }) {
  const { entries } = useOutboxOf(assignmentId)
  const { ask, sheet } = useAsk(assignmentId)
  const control = cashControl(closed, entries, assignmentId)
  if (control === null) return null
  if (control.kind === 'text') return <Notice kind="ok">{control.text}</Notice>
  return (
    <Notice kind="warn" title={S.cash.collect}>
      <Words as="display" ink={tone.warn.text}>
        {control.amount}
      </Words>
      <Button
        tall
        label={S.cash.received(control.amount)}
        onPress={() => ask(confirmCash(control.amount), { type: 'confirm_cash' })}
      />
      {sheet}
    </Notice>
  )
}

export function Stops({ trip }: { trip: ActiveTrip }) {
  const { entries } = useOutboxOf(trip.assignmentId)
  const now = useNow()
  const [answer, setAnswer] = useState<LocationAnswer | null>(null)
  /** The mark that waits while the driver reads why the phone will ask. */
  const [explain, setExplain] = useState<string | null>(null)
  const rows = stopRows(trip, entries, now)
  if (rows === null) return null

  async function givePosition(id: string) {
    await driver.outbox.givePosition(id, await positionForMark())
  }

  async function mark(stop: number, event: 'arrive' | 'leave') {
    // The tap is kept before anything is asked: a mark is never lost to a question.
    const id = await driver.outbox.add(trip.assignmentId, { type: 'stop_mark', stop, event }, { waitForPosition: true })
    const allowed = await locationAnswer()
    setAnswer(allowed)
    if (allowed === 'open') setExplain(id)
    else if (allowed === 'denied') await driver.outbox.givePosition(id, null)
    else await givePosition(id)
  }

  async function allow(id: string) {
    setExplain(null)
    const allowed = await askForLocation()
    setAnswer(allowed)
    if (allowed === 'granted') await givePosition(id)
    else await driver.outbox.givePosition(id, null)
  }

  return (
    <Card>
      <Words as="heading">{S.stops.heading}</Words>
      <Words ink={color.muted}>{answer === 'denied' ? S.stops.hintOff : S.stops.hint}</Words>
      {answer === 'denied' ? (
        <Button kind="plain" label={S.position.allow} onPress={() => void allowLocation().then(setAnswer)} />
      ) : null}
      {rows.map(row => {
        const { next, position } = row
        return (
          <View key={position} style={styles.stop}>
            <Words as="strong">{S.trip.stop(position)}</Words>
            <Words>{row.address}</Words>
            {row.lines.map(line => (
              <Words key={line} ink={color.muted}>
                {line}
              </Words>
            ))}
            {next ? (
              <Button
                kind={next === 'arrive' ? 'main' : 'plain'}
                label={next === 'arrive' ? S.stops.at : S.stops.left}
                name={next === 'arrive' ? S.stops.markArrive(position) : S.stops.markLeave(position)}
                onPress={() => void mark(position, next)}
              />
            ) : null}
          </View>
        )
      })}
      <Words as="label" ink={color.muted}>
        {S.stops.mistake}
      </Words>
      {explain ? (
        <Sheet
          title={S.position.title}
          yes={S.position.continue}
          onYes={() => void allow(explain)}
          onClose={() => void allow(explain)}
        >
          <Words>{S.position.explainStop}</Words>
        </Sheet>
      ) : null}
    </Card>
  )
}

export function Note({ trip }: { trip: ActiveTrip }) {
  const { entries } = useOutboxOf(trip.assignmentId)
  const saved = trip.note ?? ''
  /** null: the driver has not touched the text, so it follows the server. */
  const [draft, setDraft] = useState<string | null>(null)
  const [sentText, setSentText] = useState<string | null>(null)
  const waiting = entries.findLast(entry => entry.tap.type === 'note')
  const queued = waiting?.tap.type === 'note' ? waiting.tap.note : null
  const text = draft ?? queued ?? saved
  const clean = text.trim()

  return (
    <Card>
      <Field
        label={S.note.label}
        placeholder={S.note.placeholder}
        value={text}
        onChangeText={setDraft}
        maxLength={NOTE_MAX}
        multiline
      />
      {queued !== null ? <Words ink={color.muted}>{S.note.unsent}</Words> : null}
      {queued === null && sentText !== null && sentText === saved && clean === saved ? (
        <Notice kind="ok">{S.note.sent}</Notice>
      ) : null}
      <Button
        kind="plain"
        label={S.note.send}
        off={clean === (queued ?? saved)}
        onPress={() => {
          setSentText(clean)
          setDraft(null)
          void driver.outbox.add(trip.assignmentId, { type: 'note', note: clean })
        }}
      />
    </Card>
  )
}

const styles = StyleSheet.create({ stop: { gap: space.s } })
