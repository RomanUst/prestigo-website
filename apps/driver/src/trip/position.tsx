// The line about the car's position, with the explanation before the phone's own question (D-14).
import { useKeepAwake } from 'expo-keep-awake'
import { useEffect, useRef, useState } from 'react'

import type { ActiveTrip } from '@shared/driver-api'

import { createPositionEngine, sharesPosition, type PositionEngine, type PositionState } from '@/core/position'
import { driver } from '@/platform/driver'
import { useAppOpen, useInFront } from '@/platform/hooks'
import { allowLocation, askForLocation, freshFix, locationAnswer, watchPosition, type LocationAnswer } from '@/platform/location'
import { S } from '@/strings'
import { Button, Card, Notice, Words } from '@/ui/kit'
import { tone } from '@/ui/theme'

export function Position({ trip }: { trip: ActiveTrip }) {
  const { assignmentId } = trip
  const wanted = sharesPosition(trip)
  const shown = useInFront()
  const open = useAppOpen()
  const [answer, setAnswer] = useState<LocationAnswer | null>(null)
  /** The trip for which the server said that no position is wanted. */
  const [over, setOver] = useState<string | null>(null)

  // Read again on every return: the driver may come back from the phone's settings.
  useEffect(() => {
    if (!wanted || !shown || !open) return
    let current = true
    void locationAnswer().then(next => {
      if (current) setAnswer(next)
    })
    return () => {
      current = false
    }
  }, [wanted, shown, open])

  if (!wanted || over === assignmentId || answer === null) return null
  if (answer === 'open') {
    return (
      <Card>
        <Words as="heading">{S.position.title}</Words>
        <Words>{S.position.explainPartner}</Words>
        <Button label={S.position.continue} onPress={() => void askForLocation().then(setAnswer)} />
      </Card>
    )
  }
  return (
    <Sharing
      key={assignmentId}
      assignmentId={assignmentId}
      shown={shown && open}
      onOver={() => setOver(assignmentId)}
    />
  )
}

interface SharingProps {
  assignmentId: string
  shown: boolean
  onOver: () => void
}

function Sharing({ assignmentId, shown, onOver }: SharingProps) {
  const [line, setLine] = useState<PositionState>('off')
  const engine = useRef<PositionEngine | null>(null)
  const over = useRef(onOver)
  over.current = onOver
  const shownNow = useRef(shown)
  shownNow.current = shown

  // One engine for one trip; the way out of the effect is the stop.
  useEffect(() => {
    const current = createPositionEngine({
      watch: watchPosition,
      freshFix,
      send: body => driver.sendPosition(assignmentId, body),
      now: Date.now,
      random: Math.random,
      onEnd(reason) {
        if (reason === 'unavailable') over.current()
        else void driver.trip(assignmentId).refresh(true)
      },
    })
    engine.current = current
    const unsubscribe = current.subscribe(() => setLine(current.get()))
    return () => {
      unsubscribe()
      current.stop()
      engine.current = null
    }
  }, [assignmentId])

  // After the effect above, so that a new engine is told as well.
  useEffect(() => {
    engine.current?.setShown(shown)
  }, [assignmentId, shown])

  async function allow() {
    if ((await allowLocation()) !== 'granted') return
    // The watch ended with the refusal: hiding and showing starts a new one.
    engine.current?.setShown(false)
    engine.current?.setShown(shownNow.current)
  }

  if (line === 'off') return null
  const kind = line === 'sharing' ? 'ok' : line === 'starting' || line === 'paused' ? 'neutral' : 'warn'
  return (
    <Notice kind={kind} say={S.position.line[line]}>
      {line === 'denied' || line === 'unavailable' ? null : <StayAwake />}
      <Words ink={tone[kind].text}>{S.position.line[line]}</Words>
      {line === 'denied' ? <Button kind="plain" label={S.position.allow} onPress={() => void allow()} /> : null}
    </Notice>
  )
}

/** The screen stays on while the position is shared: a dark phone gives none. */
function StayAwake() {
  useKeepAwake('position')
  return null
}
