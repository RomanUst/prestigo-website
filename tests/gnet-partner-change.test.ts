// @vitest-environment node
import { describe, it, expect } from 'vitest'
import {
  PARTNER_REFUSAL_REASONS,
  PARTNER_THRESHOLD_MS,
  CANCEL_REFUSED_TEXT,
  UPDATE_REFUSED_TEXT,
  parseCancelAnswer,
  parseUpdateAnswer,
} from '@/lib/gnet-partner-change'

// Phase 99, plan 99-02. The answer shapes are the ones gnet_apply_cancel (migration 116) and gnet_apply_update v2
// (migration 117) build. Anything outside them parses to null, so the Farm In route answers 503 and GNet retries.

const cancelled = {
  status: 'cancelled',
  booking_reference: 'PRG-1',
  previous_status: 'assigned',
  event_id: 'e1',
  pickup_date: '2099-01-01',
  pickup_time: '10:00',
  assignment: { assignment_id: 'a1', driver_id: 'd1', assignment_status: 'accepted' },
}

const refusedCancel = {
  status: 'refused',
  reason: 'too_close',
  booking_reference: 'PRG-1',
  booking_status: 'confirmed',
  event_id: 'e2',
  pickup_date: '2099-01-01',
  pickup_time: '10:00',
}

const change = { field: 'pickup_time', old: '10:00', new: '11:00', driver_visible: true }

const release = {
  booking_id: 'b1',
  booking_reference: 'PRG-1',
  assignment_id: 'a1',
  driver_id: 'd1',
  previous_status: 'assigned',
  pickup_date: '2099-01-01',
  pickup_time: '11:00',
}

const updated = {
  status: 'updated',
  booking_reference: 'PRG-1',
  booking_status: 'assigned',
  event_id: 'e3',
  changes: [change, { field: 'luggage', old: null, new: '2', driver_visible: false }],
  assignment: { assignment_id: 'a1', driver_id: 'd1', assignment_status: 'accepted' },
  driver_notice: true,
  release: null,
  price_job: null,
  price_check: false,
  pickup_moved_inside_hour: false,
}

const refusedUpdate = {
  status: 'refused',
  reason: 'in_progress',
  booking_reference: 'PRG-1',
  booking_status: 'en_route',
  event_id: 'e4',
  changes: [change],
}

const without = (source: Record<string, unknown>, key: string): Record<string, unknown> => {
  const copy = { ...source }
  delete copy[key]
  return copy
}

describe('refusal reasons and the sentences sent to the partner (D-05, D-06)', () => {
  it('knows exactly the two reasons of gnet_partner_refusal', () => {
    expect(PARTNER_REFUSAL_REASONS).toEqual(['too_close', 'in_progress'])
    expect(PARTNER_THRESHOLD_MS).toBe(60 * 60 * 1000)
  })

  it('has one fixed cancel sentence per reason', () => {
    expect(CANCEL_REFUSED_TEXT).toEqual({
      too_close: 'Cancellation refused: pickup is less than 1 hour away. Please contact Prestigo dispatch.',
      in_progress: 'Cancellation refused: the driver is on the way or the trip is in progress. Please contact Prestigo dispatch.',
    })
  })

  it('has one fixed change sentence per reason, with the same two endings', () => {
    expect(UPDATE_REFUSED_TEXT).toEqual({
      too_close: 'Change refused: pickup is less than 1 hour away. Please contact Prestigo dispatch.',
      in_progress: 'Change refused: the driver is on the way or the trip is in progress. Please contact Prestigo dispatch.',
    })
  })
})

describe('parseCancelAnswer (gnet_apply_cancel)', () => {
  it('reads a cancelled answer with its assignment', () => {
    expect(parseCancelAnswer(cancelled)).toEqual({
      status: 'cancelled',
      reference: 'PRG-1',
      previousStatus: 'assigned',
      eventId: 'e1',
      pickupDate: '2099-01-01',
      pickupTime: '10:00',
      assignment: { assignmentId: 'a1', driverId: 'd1', assignmentStatus: 'accepted' },
    })
  })

  it('keeps a null assignment and a null driver', () => {
    expect(parseCancelAnswer({ ...cancelled, assignment: null })).toMatchObject({ status: 'cancelled', assignment: null })
    expect(
      parseCancelAnswer({ ...cancelled, assignment: { ...cancelled.assignment, driver_id: null } }),
    ).toMatchObject({ assignment: { assignmentId: 'a1', driverId: null } })
  })

  it('reads a refused answer for both reasons', () => {
    expect(parseCancelAnswer(refusedCancel)).toEqual({
      status: 'refused',
      reason: 'too_close',
      reference: 'PRG-1',
      bookingStatus: 'confirmed',
      eventId: 'e2',
      pickupDate: '2099-01-01',
      pickupTime: '10:00',
    })
    expect(parseCancelAnswer({ ...refusedCancel, reason: 'in_progress' })).toMatchObject({ reason: 'in_progress' })
  })

  it('accepts a pickup the database could not read (null date or time) as empty text', () => {
    // gnet_partner_refusal judges such a pickup too_close, so this answer must not turn into an endless 503.
    expect(parseCancelAnswer({ ...refusedCancel, pickup_date: null, pickup_time: null })).toMatchObject({
      status: 'refused',
      pickupDate: '',
      pickupTime: '',
    })
  })

  it('reads not_gnet, finished and replay', () => {
    expect(parseCancelAnswer({ status: 'not_gnet' })).toEqual({ status: 'not_gnet' })
    expect(parseCancelAnswer({ status: 'finished', booking_reference: 'PRG-1' })).toEqual({
      status: 'finished',
      reference: 'PRG-1',
    })
    expect(parseCancelAnswer({ status: 'replay', booking_reference: 'PRG-1' })).toEqual({
      status: 'replay',
      reference: 'PRG-1',
    })
  })

  it.each([
    ['null', null],
    ['undefined', undefined],
    ['a string', 'cancelled'],
    ['a number', 1],
    ['an array', [cancelled]],
    ['cancelled with nothing else', { status: 'cancelled' }],
    ['an unknown status', { status: 'maybe' }],
    ['an unknown reason', { ...refusedCancel, reason: 'sold_out' }],
    ['a prototype key as reason', { ...refusedCancel, reason: 'constructor' }],
    ['cancelled without booking_reference', without(cancelled, 'booking_reference')],
    ['cancelled with an empty booking_reference', { ...cancelled, booking_reference: '' }],
    ['finished without booking_reference', { status: 'finished' }],
    ['replay with a numeric booking_reference', { status: 'replay', booking_reference: 7 }],
    ['a numeric event_id', { ...cancelled, event_id: 5 }],
    ['cancelled without previous_status', without(cancelled, 'previous_status')],
    ['refused without booking_status', without(refusedCancel, 'booking_status')],
    ['a numeric pickup_date', { ...cancelled, pickup_date: 20990101 }],
    ['cancelled without pickup_time', without(cancelled, 'pickup_time')],
    ['cancelled without the assignment key', without(cancelled, 'assignment')],
    ['an assignment that is a string', { ...cancelled, assignment: 'a1' }],
    ['an assignment without assignment_id', { ...cancelled, assignment: { driver_id: 'd1', assignment_status: 'accepted' } }],
    ['an assignment with a numeric driver_id', { ...cancelled, assignment: { ...cancelled.assignment, driver_id: 3 } }],
    ['an assignment without assignment_status', { ...cancelled, assignment: { assignment_id: 'a1', driver_id: 'd1' } }],
  ])('returns null for %s', (_label, raw) => {
    expect(parseCancelAnswer(raw)).toBeNull()
  })
})

describe('parseUpdateAnswer (gnet_apply_update v2)', () => {
  it('reads an updated answer with its changes in the order given', () => {
    expect(parseUpdateAnswer(updated)).toEqual({
      status: 'updated',
      reference: 'PRG-1',
      bookingStatus: 'assigned',
      eventId: 'e3',
      changes: [
        { field: 'pickup_time', old: '10:00', new: '11:00', driverVisible: true },
        { field: 'luggage', old: null, new: '2', driverVisible: false },
      ],
      assignment: { assignmentId: 'a1', driverId: 'd1', assignmentStatus: 'accepted' },
      driverNotice: true,
      release: null,
      priceJob: null,
      priceCheck: false,
      pickupMovedInsideHour: false,
    })
  })

  it('maps a release to the ReleasedTrip keys', () => {
    const outcome = parseUpdateAnswer({ ...updated, assignment: null, driver_notice: false, release })
    expect(outcome).toMatchObject({
      status: 'updated',
      assignment: null,
      driverNotice: false,
      release: {
        bookingId: 'b1',
        reference: 'PRG-1',
        assignmentId: 'a1',
        driverId: 'd1',
        previousStatus: 'assigned',
        pickupDate: '2099-01-01',
        pickupTime: '11:00',
      },
    })
  })

  it.each(['reprice', 'reference'])('keeps price_job %s and the two flags', job => {
    expect(
      parseUpdateAnswer({ ...updated, price_job: job, price_check: true, pickup_moved_inside_hour: true }),
    ).toMatchObject({ priceJob: job, priceCheck: true, pickupMovedInsideHour: true })
  })

  it('reads a refused answer with what was asked for', () => {
    expect(parseUpdateAnswer(refusedUpdate)).toEqual({
      status: 'refused',
      reason: 'in_progress',
      reference: 'PRG-1',
      bookingStatus: 'en_route',
      eventId: 'e4',
      changes: [{ field: 'pickup_time', old: '10:00', new: '11:00', driverVisible: true }],
    })
  })

  it('reads closed and unchanged', () => {
    expect(parseUpdateAnswer({ status: 'closed' })).toEqual({ status: 'closed' })
    expect(parseUpdateAnswer({ status: 'unchanged', booking_reference: 'PRG-1', booking_status: 'pending' })).toEqual({
      status: 'unchanged',
      reference: 'PRG-1',
      bookingStatus: 'pending',
    })
  })

  it.each([
    ['null', null],
    ['a string', 'updated'],
    ['an array', [updated]],
    ['an unknown status', { status: 'maybe' }],
    // The answer of the function before migration 117: the new route must not read it as a success.
    ['the version 1 updated answer', { status: 'updated', booking_reference: 'PRG-1' }],
    ['changes that is not an array', { ...updated, changes: {} }],
    ['a missing event_id', without(updated, 'event_id')],
    ['a numeric event_id', { ...updated, event_id: 3 }],
    ['an unknown price_job', { ...updated, price_job: 'recharge' }],
    ['a missing price_job', without(updated, 'price_job')],
    ['driver_notice as text', { ...updated, driver_notice: 'true' }],
    ['a missing price_check', without(updated, 'price_check')],
    ['a missing pickup_moved_inside_hour', without(updated, 'pickup_moved_inside_hour')],
    ['a missing booking_status', without(updated, 'booking_status')],
    ['a change without a field name', { ...updated, changes: [{ ...change, field: '' }] }],
    ['a change with a numeric value', { ...updated, changes: [{ ...change, new: 11 }] }],
    ['a change without old', { ...updated, changes: [without(change, 'old')] }],
    ['a change without driver_visible', { ...updated, changes: [without(change, 'driver_visible')] }],
    ['a change that is not an object', { ...updated, changes: ['pickup_time'] }],
    ['a broken assignment', { ...updated, assignment: { assignment_id: 'a1' } }],
    ['a missing assignment key', without(updated, 'assignment')],
    ['a release without booking_id', { ...updated, release: without(release, 'booking_id') }],
    ['a release without assignment_id', { ...updated, release: without(release, 'assignment_id') }],
    ['a release that is text', { ...updated, release: 'yes' }],
    ['a missing release key', without(updated, 'release')],
    ['refused with an unknown reason', { ...refusedUpdate, reason: 'late' }],
    ['refused without changes', without(refusedUpdate, 'changes')],
    ['refused without event_id', without(refusedUpdate, 'event_id')],
    ['unchanged without booking_reference', { status: 'unchanged', booking_status: 'pending' }],
    ['unchanged without booking_status', { status: 'unchanged', booking_reference: 'PRG-1' }],
  ])('returns null for %s', (_label, raw) => {
    expect(parseUpdateAnswer(raw)).toBeNull()
  })
})
