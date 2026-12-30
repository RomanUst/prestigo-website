import { describe, expect, it } from 'vitest'

import type { Entry, Notice, Tap } from '@/apps/driver/src/core/outbox'
import {
  cashControl,
  changeCard,
  confirmStep,
  noShowControl,
  noticeLines,
  stepControl,
  stopRows,
  unsentLine,
  withAnswer,
} from '@/apps/driver/src/core/trip-actions'

import { OTHER_RIDE_ID, RIDE_ID, activeTrip } from './fixtures/driver-app/core'

const NOW = Date.parse('2027-01-10T08:00:00Z') // 09:00 in Prague
const entry = (tap: Tap, change: Partial<Entry> = {}): Entry => ({
  id: 'x', assignmentId: RIDE_ID, tap, tappedAt: NOW, attempts: 1, holdUntil: null, ...change,
})
const notice = (code: string, tap: Tap, body: unknown = null): Notice => ({
  id: 'n', assignmentId: RIDE_ID, tap, tappedAt: NOW, kind: 'refused', code, body,
})
const STEP: Tap = { type: 'step', step: 'en_route' }

describe('the one next step', () => {
  it.each([
    ['en_route', 'On my way'],
    ['on_site', 'I have arrived'],
    ['on_board', 'Passenger on board'],
    ['completed', 'Complete trip'],
  ])('%s', (nextStep, label) => {
    expect(stepControl(activeTrip({ nextStep }), [], NOW)).toEqual({ kind: 'ready', step: nextStep, label })
  })

  it('a step on its way locks the following one; one of another trip does not', () => {
    expect(stepControl(activeTrip(), [entry(STEP)], NOW)).toEqual({ kind: 'unsent', label: 'On my way' })
    expect(stepControl(activeTrip(), [entry(STEP, { assignmentId: OTHER_RIDE_ID })], NOW).kind).toBe('ready')
  })

  it('opens by the clock, without a new answer', () => {
    const trip = activeTrip({ lockReason: 'too_early', unlocksAt: '2027-01-10T08:30:00Z' })
    expect(stepControl(trip, [], NOW)).toMatchObject({ kind: 'locked', title: 'Too early to start', line: 'Unlocks at 09:30' })
    expect(stepControl(trip, [], NOW + 30 * 60_000).kind).toBe('ready')
    expect(stepControl(trip, [], NOW - 24 * 3_600_000)).toMatchObject({ line: 'Unlocks on Sun 10 Jan at 09:30' })
  })

  it('waits for the office, and does not guess at new words', () => {
    expect(stepControl(activeTrip({ lockReason: 'waiting' }), [], NOW)).toMatchObject({ kind: 'locked', title: 'Waiting for the office' })
    expect(stepControl(activeTrip({ nextStep: null }), [], NOW)).toMatchObject({ kind: 'locked' })
    expect(stepControl(activeTrip({ lockReason: 'brand_new' }), [], NOW)).toMatchObject({ kind: 'locked' })
    expect(stepControl(activeTrip({ nextStep: 'brand_new' }), [], NOW)).toMatchObject({ kind: 'unknown' })
    expect(stepControl(activeTrip({ lockReason: 'too_early', unlocksAt: null }), [], NOW)).toMatchObject({ line: 'Not unlocked yet' })
  })

  it('offers nothing after the last one', () => {
    expect(stepControl(activeTrip({ status: 'completed', nextStep: null }), [], NOW)).toMatchObject({ title: 'Trip completed' })
  })
})

describe('questions before a step', () => {
  it('says that the position is shared, on a trip with sharing only', () => {
    const line = /your position is shared with the partner/
    expect(confirmStep(activeTrip({ positionSharing: true }), 'en_route').body.join(' ')).toMatch(line)
    expect(confirmStep(activeTrip(), 'en_route').body.join(' ')).not.toMatch(line)
    expect(confirmStep(activeTrip({ positionSharing: true }), 'on_site').body.join(' ')).not.toMatch(line)
  })

  it('warns of the cash before the last step, while it is due', () => {
    const due = activeTrip({ cash: { amountLabel: '2 000 Kč', state: 'due' } })
    expect(confirmStep(due, 'completed').cash?.amount).toBe('2 000 Kč')
    expect(confirmStep(due, 'on_board').cash).toBeNull()
    expect(confirmStep(activeTrip({ cash: { amountLabel: '2 000 Kč', state: 'settled' } }), 'completed').cash).toBeNull()
  })
})

describe('no-show, change and cash', () => {
  const at = (change = {}) => activeTrip({ status: 'on_location', noShow: { availableAt: '2027-01-10T09:00:00Z', requestedAt: null }, ...change })

  it('a no-show can be asked for at the pickup, after the time', () => {
    expect(noShowControl(activeTrip(), [], NOW)).toBeNull()
    expect(noShowControl(at(), [], NOW)).toMatchObject({ text: 'You can request a no-show after 10:00.' })
    expect(noShowControl(at(), [], NOW + 3_600_000)).toEqual({ kind: 'button' })
    expect(noShowControl(at({ noShow: { availableAt: null, requestedAt: '2027-01-10T08:10:00Z' } }), [], NOW)).toMatchObject({
      text: 'No-show requested at 09:10. The office is trying to reach the passenger.',
    })
  })

  it('a request or a step on its way takes the button away', () => {
    const late = NOW + 3_600_000
    expect(noShowControl(at(), [entry({ type: 'request_no_show' })], late)).toMatchObject({ kind: 'text' })
    expect(noShowControl(at(), [entry({ type: 'step', step: 'on_board' })], late)).toBeNull()
  })

  it('a change stays until exactly this one was seen', () => {
    const trip = activeTrip({ tripChange: { labels: ['Pickup time', 'Flight'], at: '2027-01-10T07:00:00Z' } })
    expect(changeCard(trip, [])?.text).toBe('Changed: Pickup time, Flight. The details on this screen are up to date.')
    expect(changeCard(trip, [entry({ type: 'ack_trip_change', at: '2027-01-10T07:00:00Z' })])).toBeNull()
    expect(changeCard(trip, [entry({ type: 'ack_trip_change', at: '2027-01-10T06:00:00Z' })])).not.toBeNull()
  })

  it('cash is confirmed on a completed ride only', () => {
    const closed = {
      state: 'completed', reference: 'T', dateLabel: '', pickupTime: '', pickup: '', dropoff: '', vehicleLabel: '', feeLabel: null,
      isTest: true, cash: { amountLabel: '2 000 Kč', state: 'due' },
    }
    expect(cashControl(closed, [], RIDE_ID)).toEqual({ kind: 'button', amount: '2 000 Kč' })
    expect(cashControl(closed, [entry({ type: 'confirm_cash' })], RIDE_ID)).toMatchObject({ kind: 'text' })
    expect(cashControl({ ...closed, cash: { ...closed.cash, state: 'settled' } }, [], RIDE_ID)).toEqual({
      kind: 'text', text: 'Cash received: 2 000 Kč. Thank you.',
    })
    expect(cashControl({ ...closed, state: 'cancelled' }, [], RIDE_ID)).toBeNull()
    expect(cashControl({ ...closed, cash: { ...closed.cash, state: 'brand_new' } }, [], RIDE_ID)).toBeNull()
  })
})

describe('stops', () => {
  const stops = [1, 2].map(position => ({ position, address: `Stop ${position}`, waitMinutes: null, lat: null, lng: null, airport: null }))
  const trip = activeTrip({ status: 'on_board', stops })
  const mark = (stop: number, event: 'arrive' | 'leave'): Tap => ({ type: 'stop_mark', stop, event })

  it('are there only while the passenger is on board', () => {
    expect(stopRows({ ...trip, status: 'on_location' }, [], NOW)).toBeNull()
    expect(stopRows({ ...trip, stops: [] }, [], NOW)).toBeNull()
    expect(stopRows(trip, [entry({ type: 'step', step: 'completed' })], NOW)).toBeNull()
  })

  it('arrive comes before leave, also for marks that wait', () => {
    expect(stopRows(trip, [], NOW)?.map(item => item.next)).toEqual(['arrive', 'arrive'])
    const one = stopRows(trip, [entry(mark(1, 'arrive'))], NOW)
    expect(one?.map(item => item.next)).toEqual(['leave', 'arrive'])
    expect(one?.[0].lines).toEqual(['Arrival tapped at 09:00, not sent yet.'])
    const both = stopRows(trip, [entry(mark(1, 'arrive')), entry(mark(1, 'leave'), { id: 'y' })], NOW)
    expect(both?.[0]).toMatchObject({ next: null, lines: ['Arrival tapped at 09:00, not sent yet.', 'Leaving tapped at 09:00, not sent yet.'] })
  })

  it('shows the times of the server and a missing position', () => {
    const saved = { position: 1, arrivedAt: '2027-01-10T08:00:00Z', leftAt: null, hasArrivalPosition: true, hasLeavePosition: false }
    expect(stopRows({ ...trip, stopMarks: [saved] }, [], NOW)?.[0]).toMatchObject({ next: 'leave', lines: ['At the stop since 09:00'] })
    expect(stopRows({ ...trip, stopMarks: [{ ...saved, leftAt: '2027-01-10T08:20:00Z' }] }, [], NOW)?.[0]).toMatchObject({
      next: null, lines: ['At the stop 09:00 to 09:20', 'Saved without position.'],
    })
  })
})

describe('after an answer', () => {
  it('moves the trip on as the server says, or by one when it says nothing', () => {
    expect(withAnswer(activeTrip(), STEP, { status: 'en_route', nextStep: 'on_site' }, NOW)).toMatchObject({ status: 'en_route', nextStep: 'on_site' })
    expect(withAnswer(activeTrip(), STEP, {}, NOW)).toMatchObject({ status: 'en_route', nextStep: 'on_site', lockReason: null })
    expect(withAnswer(activeTrip(), { type: 'step', step: 'completed' }, {}, NOW)).toMatchObject({ status: 'completed', nextStep: null })
  })

  it('takes over note, no-show, change and stop mark', () => {
    expect(withAnswer(activeTrip({ note: 'old' }), { type: 'note', note: '' }, {}, NOW).note).toBeNull()
    expect(withAnswer(activeTrip(), { type: 'request_no_show' }, { noShowRequestedAt: 'then' }, NOW).noShow.requestedAt).toBe('then')
    const changed = activeTrip({ tripChange: { labels: [], at: 'new' } })
    expect(withAnswer(changed, { type: 'ack_trip_change', at: 'new' }, {}, NOW).tripChange).toBeNull()
    expect(withAnswer(changed, { type: 'ack_trip_change', at: 'old' }, {}, NOW).tripChange).not.toBeNull()
    const answer = { arrivedAt: '2027-01-10T08:00:00Z', leftAt: null, arrivalPosition: true }
    expect(withAnswer(activeTrip(), { type: 'stop_mark', stop: 1, event: 'arrive' }, answer, NOW).stopMarks).toEqual([
      { position: 1, arrivedAt: answer.arrivedAt, leftAt: null, hasArrivalPosition: true, hasLeavePosition: false },
    ])
  })
})

describe('what the driver is told about a tap', () => {
  const NO_SHOW: Tap = { type: 'request_no_show' }
  const CASH: Tap = { type: 'confirm_cash' }
  const MARK: Tap = { type: 'stop_mark', stop: 2, event: 'leave' }

  it.each<[string, Tap, unknown, string]>([
    ['step_conflict', STEP, { status: 'on_board' }, 'The office has updated this trip (On board). Showing the latest step.'],
    ['step_conflict', STEP, {}, 'The office has updated this trip. Showing the latest step.'],
    ['too_early', STEP, { unlocksAt: '2027-01-10T09:00:00Z' }, 'Too early to start. This step unlocks at 10:00.'],
    ['too_early', STEP, null, 'Too early to start.'],
    ['too_early', NO_SHOW, { noShowAvailableAt: '2027-01-10T09:00:00Z' }, 'Too early to request a no-show. You can request it after 10:00.'],
    ['cash_conflict', CASH, {}, 'The office has changed the payment of this ride. Call the office.'],
    ['cash_wait', CASH, {}, 'A card payment is being checked. Try again in a minute.'],
    ['cash_not_allowed', CASH, {}, 'The cash can be confirmed only after the trip is completed.'],
    ['not_on_board', MARK, {}, 'Stops can be marked only while the passenger is on board.'],
    ['not_arrived', MARK, {}, 'Mark the arrival at this stop first.'],
    ['unknown_stop', MARK, {}, 'The office has changed the stops of this ride.'],
    ['not_available', STEP, {}, 'This ride is no longer available. The office has changed it.'],
    ['action_id_reused', STEP, {}, 'Check the ride, then try again or call the office.'],
    ['invalid_payload', STEP, {}, 'Check the ride, then try again or call the office.'],
    ['brand_new', STEP, 'text', 'Check the ride, then try again or call the office.'],
  ])('%s', (code, tap, body, sentence) => {
    const lines = noticeLines(notice(code, tap, body), NOW)
    expect(lines[0]).toMatch(/, tapped at 09:00, was not saved\.$/)
    expect(lines[1]).toBe(sentence)
  })

  it('gives a refused note back', () => {
    expect(noticeLines(notice('not_available', { type: 'note', note: 'Late by ten minutes' }), NOW).at(-1)).toContain('Late by ten minutes')
  })

  it('says that a late mark has the time of sending', () => {
    expect(noticeLines({ ...notice('late', MARK), kind: 'late' }, NOW)).toEqual([
      'Leaving stop 2 was sent late. The office sees the time of sending. You tapped at 09:00. Add this time to a note for the office.',
    ])
  })

  it('names the day of an older tap', () => {
    expect(unsentLine(entry(STEP), NOW + 24 * 3_600_000)).toBe('On my way, tapped at Sun 10 Jan 09:00')
  })
})
