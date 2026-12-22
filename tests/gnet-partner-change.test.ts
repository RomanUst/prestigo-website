// @vitest-environment node
import { describe, it, expect } from 'vitest'
import {
  PARTNER_REFUSAL_REASONS,
  PARTNER_THRESHOLD_MS,
  CANCEL_REFUSED_TEXT,
  UPDATE_REFUSED_TEXT,
  parseCancelAnswer,
  parseUpdateAnswer,
  CHANGE_FIELDS,
  NOTE_FIELD_PREFIX,
  DRIVER_VISIBLE_CHANGE_FIELDS,
  isDriverVisibleField,
  officeFieldLabel,
  driverFieldLabels,
  summarizePartnerChanges,
  partnerChangeMarkers,
  PARTNER_CHANGE_MARKER_KINDS,
  PARTNER_CHANGE_MARKER_LABELS,
  PARTNER_CHANGE_MARKER_SHORT_LABELS,
  PARTNER_REFUSAL_REASON_LABELS,
  formatReferenceAmount,
  referenceFigureText,
  type PartnerSummaryContext,
  type PartnerEventRow,
} from '@/lib/gnet-partner-change'
import { parseOutboxKey } from '@/lib/outbox'
import { noteCaption } from '@/lib/reservation-display'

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
  price_key: null,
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

const BOOKING_UUID = '3b0f2c1e-5d3a-4e8b-9c7d-1a2b3c4d5e6f'

describe('parseUpdateAnswer (gnet_apply_update v2)', () => {
  const unchanged = { status: 'unchanged', booking_reference: 'PRG-1', booking_status: 'pending' }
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
      priceKey: null,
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

  it.each([
    ['reprice', `gnet.price:${BOOKING_UUID}:u1766361600`],
    ['reference', `gnet.price:${BOOKING_UUID}:c1766361600`],
  ])('keeps price_job %s, its price_key and the two flags', (job, key) => {
    expect(
      parseUpdateAnswer({ ...updated, price_job: job, price_key: key, price_check: true, pickup_moved_inside_hour: true }),
    ).toMatchObject({ priceJob: job, priceKey: key, priceCheck: true, pickupMovedInsideHour: true })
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
      priceKey: null,
    })
  })

  it('reads past: the pickup has passed on a trip that is still open to the partner (WR-01)', () => {
    expect(parseUpdateAnswer({ status: 'past', booking_reference: 'PRG-1', booking_status: 'confirmed' })).toEqual({
      status: 'past',
      reference: 'PRG-1',
      bookingStatus: 'confirmed',
    })
  })

  // The job still open for the booking may be the first one, of the NEW: its key has no suffix.
  it.each([
    ['the key of the NEW', `gnet.price:${BOOKING_UUID}`],
    ['a re-price key', `gnet.price:${BOOKING_UUID}:u1766361600`],
    ['a reference key', `gnet.price:${BOOKING_UUID}:c1766361600`],
  ])('unchanged carries %s as priceKey', (_label, key) => {
    expect(parseUpdateAnswer({ ...unchanged, price_key: key })).toEqual({
      status: 'unchanged',
      reference: 'PRG-1',
      bookingStatus: 'pending',
      priceKey: key,
    })
  })

  // Lenient on purpose: a 503 on an unchanged answer would be answered unchanged again, for ever.
  it.each([
    ['null', null],
    ['a number', 7],
    ['empty text', ''],
    ['a key of another event type', `gnet.push:${BOOKING_UUID}:s1766361600`],
    ['a malformed key', 'gnet.price:not-a-uuid'],
  ])('unchanged with price_key %s is still unchanged, with no key', (_label, key) => {
    expect(parseUpdateAnswer({ ...unchanged, price_key: key })).toEqual({
      status: 'unchanged',
      reference: 'PRG-1',
      bookingStatus: 'pending',
      priceKey: null,
    })
  })

  it('reads as a price key exactly what parseOutboxKey reads as gnet.price', () => {
    const candidates = [
      `gnet.price:${BOOKING_UUID}`,
      `gnet.price:${BOOKING_UUID}:u123456789`,
      `gnet.price:${BOOKING_UUID}:c123456789012`,
      `gnet.price:${BOOKING_UUID}:u12345678`,
      `gnet.price:${BOOKING_UUID}:u1234567890123`,
      `gnet.price:${BOOKING_UUID}:x1766361600`,
      `gnet.price:${BOOKING_UUID}:u1766361600:extra`,
      `gnet.price:${BOOKING_UUID.toUpperCase()}`,
      `gnet.price:${BOOKING_UUID} `,
      ` gnet.price:${BOOKING_UUID}`,
      `gnet.price:${BOOKING_UUID}\n`,
      'gnet.price:b1',
      `gnet.push:${BOOKING_UUID}:s1766361600`,
      `lead.inquiry:${BOOKING_UUID}`,
    ]
    for (const candidate of candidates) {
      const outcome = parseUpdateAnswer({ ...unchanged, price_key: candidate })
      const expected = parseOutboxKey(candidate)?.eventType === 'gnet.price' ? candidate : null
      expect(outcome, candidate).toMatchObject({ status: 'unchanged', priceKey: expected })
    }
  })

  // Strict on updated: an unknown answer is a 503, and the retry is answered unchanged with the open key.
  it.each([
    ['price_job set and price_key null', { price_job: 'reprice', price_key: null }],
    ['price_job set and no price_key', { price_job: 'reference', price_key: undefined }],
    ['a price_key of another event type', { price_job: 'reprice', price_key: `gnet.push:${BOOKING_UUID}:s1766361600` }],
    ['a malformed price_key', { price_job: 'reprice', price_key: 'gnet.price:b1:u1' }],
    ['a numeric price_key', { price_job: 'reprice', price_key: 5 }],
    ['price_job null and a price_key set', { price_job: null, price_key: `gnet.price:${BOOKING_UUID}:u1766361600` }],
    ['price_job null and no price_key', { price_job: null, price_key: undefined }],
  ])('updated with %s is unknown', (_label, over) => {
    expect(parseUpdateAnswer({ ...updated, ...over })).toBeNull()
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
    ['past without booking_reference', { status: 'past', booking_status: 'pending' }],
    ['past without booking_status', { status: 'past', booking_reference: 'PRG-1' }],
    ['unchanged without booking_reference', { status: 'unchanged', booking_status: 'pending' }],
    ['unchanged without booking_status', { status: 'unchanged', booking_reference: 'PRG-1' }],
  ])('returns null for %s', (_label, raw) => {
    expect(parseUpdateAnswer(raw)).toBeNull()
  })
})

const ALL_FIELDS = [
  'pickup_date', 'pickup_time', 'pickup_tz', 'trip_type', 'hours', 'booked_minutes', 'vehicle_class', 'requested_vehicle_type',
  'passengers', 'luggage', 'flight_number', 'origin_address', 'destination_address', 'pickup_parts', 'dropoff_parts',
  'stops', 'route_points', 'passenger_names', 'passenger_contacts', 'name_sign',
]

const DRIVER_FIELDS = [
  'pickup_date', 'pickup_time', 'pickup_tz', 'trip_type', 'hours', 'booked_minutes', 'passengers', 'flight_number', 'origin_address',
  'destination_address', 'pickup_parts', 'dropoff_parts', 'stops', 'passenger_names', 'name_sign',
]

describe('changed-field vocabulary (CHG-01)', () => {
  it('lists the 20 snapshot fields of migration 117 in their fixed order', () => {
    expect(CHANGE_FIELDS).toEqual(ALL_FIELDS)
    expect(NOTE_FIELD_PREFIX).toBe('note:')
  })

  it('lets the driver hear about exactly the 14 fields of D-12 and the pickup zone, which moves the pickup', () => {
    expect(DRIVER_VISIBLE_CHANGE_FIELDS).toEqual(DRIVER_FIELDS)
    expect(DRIVER_VISIBLE_CHANGE_FIELDS).toHaveLength(15)
    for (const field of DRIVER_VISIBLE_CHANGE_FIELDS) expect(CHANGE_FIELDS).toContain(field)
    for (const field of ['luggage', 'vehicle_class', 'passenger_contacts', 'route_points', 'requested_vehicle_type']) {
      expect(DRIVER_VISIBLE_CHANGE_FIELDS).not.toContain(field)
    }
  })

  it('isDriverVisibleField says yes to the allowlist only', () => {
    for (const field of DRIVER_FIELDS) expect(isDriverVisibleField(field)).toBe(true)
    for (const field of [
      'luggage', 'vehicle_class', 'passenger_contacts', 'route_points', 'note:driver', 'note:stop:2',
      'requested_vehicle_type', 'partner_cancel', 'something_else', '', 'constructor',
    ]) {
      expect(isDriverVisibleField(field)).toBe(false)
    }
  })
})

describe('driverFieldLabels (D-12, D-13)', () => {
  it('keeps CHANGE_FIELDS order, drops office-only fields and de-duplicates', () => {
    expect(
      driverFieldLabels(['hours', 'booked_minutes', 'luggage', 'pickup_time', 'origin_address', 'pickup_parts']),
    ).toEqual(['Pickup time', 'Duration', 'Pickup address'])
  })

  it('tells a change of the pickup zone as a time change, with no zone word, once next to a time change', () => {
    expect(driverFieldLabels(['pickup_tz'])).toEqual(['Pickup time'])
    expect(driverFieldLabels(['pickup_time', 'pickup_tz'])).toEqual(['Pickup time'])
  })

  it('has a driver word for every driver-visible field', () => {
    expect(driverFieldLabels(ALL_FIELDS)).toEqual([
      'Date', 'Pickup time', 'Trip type', 'Duration', 'Number of passengers', 'Flight', 'Pickup address',
      'Drop-off address', 'Stops', 'Passengers', 'Name sign',
    ])
  })

  it('yields nothing for office-only, note and unknown names (T-99-07)', () => {
    expect(
      driverFieldLabels([
        'vehicle_class', 'requested_vehicle_type', 'luggage', 'route_points', 'passenger_contacts', 'note:driver',
        'note:stop:1', 'partner_cancel', 'constructor', 'Call +420 000',
      ]),
    ).toEqual([])
    expect(driverFieldLabels([])).toEqual([])
  })
})

describe('officeFieldLabel (D-15)', () => {
  it.each([
    ['pickup_date', 'Pickup date'],
    ['pickup_time', 'Pickup time'],
    ['pickup_tz', 'Pickup time zone'],
    ['trip_type', 'Trip type'],
    ['hours', 'Hours'],
    ['booked_minutes', 'Booked minutes'],
    ['vehicle_class', 'Vehicle'],
    ['requested_vehicle_type', 'Requested vehicle type'],
    ['passengers', 'Passenger count'],
    ['luggage', 'Luggage'],
    ['flight_number', 'Flight number'],
    ['origin_address', 'From'],
    ['destination_address', 'To'],
    ['pickup_parts', 'Pickup address details'],
    ['dropoff_parts', 'Drop-off address details'],
    ['stops', 'Stops'],
    ['route_points', 'Route points'],
    ['passenger_names', 'Passengers'],
    ['passenger_contacts', 'Passenger contacts'],
    ['name_sign', 'Name sign'],
    ['partner_request:pickup_time', 'Partner asked: Pickup time'],
    ['partner_request:note:stop:2', 'Partner asked: Stop 2 note'],
    ['note:other', 'Other note'],
    ['partner_request:note:other', 'Partner asked: Other note'],
    ['note:stop', 'Stop note'],
    ['partner_cancel', 'Partner cancel'],
    ['partner_cancel_refused', 'Partner cancel refused'],
    ['partner_reviewed', 'Partner changes reviewed'],
    ['fleet_release', 'Driver and vehicle removed'],
  ])('labels %s as %s', (field, label) => {
    expect(officeFieldLabel(field)).toBe(label)
  })

  it('labels note slots with the office note caption', () => {
    expect(officeFieldLabel('note:stop:2')).toBe(noteCaption('stop', 2, 'office', null))
    for (const scope of ['trip', 'pickup', 'dropoff', 'driver', 'affiliate'] as const) {
      expect(officeFieldLabel(`note:${scope}`)).toBe(noteCaption(scope, null, 'office', null))
    }
  })

  it("names the slot 'Other note' without the context the notes block of a booking shows", () => {
    expect(officeFieldLabel('note:other')).toBe('Other note')
    expect(noteCaption('other', null, 'office', null)).toBe('Other note (no context)')
  })

  it.each(['something_else', 'note:', 'note:unknown', 'note:stop:x', 'note:trip:2', 'note:stop:2:3', 'constructor', 'toString', ''])(
    'returns the unknown name %j as is',
    field => {
      expect(officeFieldLabel(field)).toBe(field)
    },
  )

  it('has a label for every snapshot field', () => {
    for (const field of CHANGE_FIELDS) expect(officeFieldLabel(field)).not.toBe(field)
  })
})

let seq = 0
const eventRow = (over: Partial<PartnerEventRow> = {}): PartnerEventRow => ({
  id: `ev-${++seq}`,
  kind: 'update',
  outcome: 'applied',
  reason_code: null,
  fields: ['pickup_time'],
  driver_notice: false,
  assignment_removed: false,
  price_check: false,
  pickup_moved_inside_hour: false,
  created_at: '2026-12-21T10:00:00+00:00',
  reviewed_at: null,
  driver_seen_at: null,
  driver_id: 'drv-a',
  assignment: null,
  ...over,
})

/** The booking the summary is read for: an open trip of driver A, unless a case says otherwise. */
const open = (referenceAmountEur: unknown = null, over: Partial<PartnerSummaryContext> = {}): PartnerSummaryContext => ({
  referenceAmountEur,
  bookingStatus: 'assigned',
  bookingDriverId: 'drv-a',
  ...over,
})

const REVIEWED = '2026-12-21T18:00:00+00:00'
const liveAssignment = { status: 'accepted', released_at: null }

const EMPTY_SUMMARY = {
  unreviewed: [],
  cancelRefusedAt: null,
  updateRefusedAt: null,
  changedAt: null,
  driverNotSeenAt: null,
  cancelledByPartnerAt: null,
  priceCheck: null,
}

describe('summarizePartnerChanges (D-05, D-07, D-13, D-16, D-17, D-18)', () => {
  it('is empty without events', () => {
    expect(summarizePartnerChanges([], open())).toEqual(EMPTY_SUMMARY)
    expect(summarizePartnerChanges([], open(640))).toEqual(EMPTY_SUMMARY)
  })

  it('marks a refused cancel until the office has reviewed it (D-05)', () => {
    const row = eventRow({ kind: 'cancel', outcome: 'refused', reason_code: 'too_close', fields: [] })
    expect(summarizePartnerChanges([row], open()).cancelRefusedAt).toBe(row.created_at)
    expect(summarizePartnerChanges([{ ...row, reviewed_at: REVIEWED }], open())).toEqual(EMPTY_SUMMARY)
  })

  it('tells a refused update from an applied one (D-07, D-16)', () => {
    const refused = eventRow({ outcome: 'refused', reason_code: 'in_progress', created_at: '2026-12-21T11:00:00+00:00' })
    const applied = eventRow({ created_at: '2026-12-21T12:00:00+00:00' })
    expect(summarizePartnerChanges([refused], open())).toMatchObject({ updateRefusedAt: refused.created_at, changedAt: null })
    expect(summarizePartnerChanges([applied], open())).toMatchObject({ changedAt: applied.created_at, updateRefusedAt: null })
    expect(
      summarizePartnerChanges([{ ...refused, reviewed_at: REVIEWED }, { ...applied, reviewed_at: REVIEWED }], open()),
    ).toEqual(EMPTY_SUMMARY)
  })

  it('lists unreviewed events newest first, with a reason only on a refusal', () => {
    const older = eventRow({ id: 'old', created_at: '2026-12-21T09:00:00+00:00', fields: ['luggage'] })
    const newer = eventRow({
      id: 'new',
      kind: 'cancel',
      outcome: 'refused',
      reason_code: 'too_close',
      fields: [],
      pickup_moved_inside_hour: true,
      price_check: true,
      assignment_removed: true,
      created_at: '2026-12-21T11:00:00+00:00',
    })
    const seen = eventRow({ id: 'reviewed', created_at: '2026-12-21T12:00:00+00:00', reviewed_at: REVIEWED })
    expect(summarizePartnerChanges([older, seen, newer], open()).unreviewed).toEqual([
      {
        id: 'new', kind: 'cancel', outcome: 'refused', reason: 'too_close', fields: [], at: newer.created_at,
        assignmentRemoved: true, priceCheck: true, pickupMovedInsideHour: true,
      },
      {
        id: 'old', kind: 'update', outcome: 'applied', reason: null, fields: ['luggage'], at: older.created_at,
        assignmentRemoved: false, priceCheck: false, pickupMovedInsideHour: false,
      },
    ])
  })

  it('takes the newest time whatever order the rows arrive in', () => {
    const older = eventRow({ created_at: '2026-12-21T09:00:00+00:00' })
    const newer = eventRow({ created_at: '2026-12-21T09:00:00.500000+00:00' })
    expect(summarizePartnerChanges([older, newer], open()).changedAt).toBe(newer.created_at)
    expect(summarizePartnerChanges([newer, older], open()).changedAt).toBe(newer.created_at)
  })

  describe('driver has not seen the change (D-13)', () => {
    const unseen = () => eventRow({ driver_notice: true, assignment: liveAssignment })

    it('is set for a noticed change on a live assignment, object or one-element array', () => {
      const row = unseen()
      expect(summarizePartnerChanges([row], open()).driverNotSeenAt).toBe(row.created_at)
      expect(summarizePartnerChanges([{ ...row, assignment: [liveAssignment] }], open()).driverNotSeenAt).toBe(row.created_at)
    })

    it.each<[string, Partial<PartnerEventRow>]>([
      ['declined assignment', { assignment: { status: 'declined', released_at: null } }],
      ['released assignment', { assignment: { status: 'accepted', released_at: REVIEWED } }],
      ['missing assignment', { assignment: null }],
      ['empty assignment array', { assignment: [] }],
      ['seen by the driver', { driver_seen_at: REVIEWED }],
      ['no driver notice', { driver_notice: false }],
      ['assignment removed by the change', { assignment_removed: true }],
      ['refused update', { outcome: 'refused', reason_code: 'too_close' }],
    ])('is null when there is a %s', (_label, over) => {
      expect(summarizePartnerChanges([{ ...unseen(), ...over }], open()).driverNotSeenAt).toBeNull()
    })

    it('stays after the office reviewed the event', () => {
      const row = { ...unseen(), reviewed_at: REVIEWED }
      expect(summarizePartnerChanges([row], open())).toMatchObject({ driverNotSeenAt: row.created_at, changedAt: null })
    })
  })

  describe('driver mark: only while the driver who was told can still press Seen (UWR-01, WR-04)', () => {
    const told = () => eventRow({ driver_notice: true, driver_id: 'drv-a', assignment: liveAssignment })
    const mark = (rows: PartnerEventRow[], over: Partial<PartnerSummaryContext> = {}) =>
      summarizePartnerChanges(rows, open(null, over)).driverNotSeenAt

    it('driver A told and replaced by driver B -> no mark', () => {
      expect(mark([told()], { bookingDriverId: 'drv-b' })).toBeNull()
    })

    it('told and the trip completed -> no mark', () => {
      expect(mark([told()], { bookingStatus: 'completed' })).toBeNull()
    })

    it('told and the trip cancelled by the partner -> no mark and the partner-cancel mark stays', () => {
      const cancel = eventRow({
        kind: 'cancel', outcome: 'cancelled', fields: [], assignment: liveAssignment,
        created_at: '2026-12-21T12:00:00+00:00',
      })
      expect(summarizePartnerChanges([told(), cancel], open(null, { bookingStatus: 'cancelled' }))).toMatchObject({
        driverNotSeenAt: null,
        cancelledByPartnerAt: cancel.created_at,
      })
    })

    it('a driverless pending booking with an accepted assignment -> no mark', () => {
      expect(mark([told()], { bookingStatus: 'pending', bookingDriverId: null })).toBeNull()
    })

    it('the told driver still on an open trip -> the mark with the time of the event', () => {
      const row = told()
      expect(mark([row])).toBe(row.created_at)
    })

    it('the same driver assigned again through a newer row while the earlier row stays accepted -> the mark stays (declared)', () => {
      // The summary sees the assignment row of the event only; the newer row does not reach it.
      const row = told()
      expect(mark([row], { bookingStatus: 'assigned', bookingDriverId: 'drv-a' })).toBe(row.created_at)
    })

    it('is null on a no_show trip, without a driver on the booking given, and for an event without a driver', () => {
      expect(mark([told()], { bookingStatus: 'no_show' })).toBeNull()
      expect(mark([told()], { bookingDriverId: undefined })).toBeNull()
      expect(mark([told()], { bookingDriverId: '' })).toBeNull()
      expect(mark([{ ...told(), driver_id: null }])).toBeNull()
    })

    it('counts the event of the current driver when an earlier driver was told later', () => {
      const current = eventRow({ driver_notice: true, assignment: liveAssignment, created_at: '2026-12-21T09:00:00+00:00' })
      const other = eventRow({
        driver_notice: true, driver_id: 'drv-b', assignment: liveAssignment, created_at: '2026-12-21T11:00:00+00:00',
      })
      expect(mark([current, other])).toBe(current.created_at)
    })
  })

  describe('check the price (D-18)', () => {
    const flagged = eventRow({ price_check: true })

    it.each<[unknown, number | null]>([
      [640, 640],
      ['640', 640],
      [null, null],
      [undefined, null],
      [0, null],
      [-5, null],
      ['abc', null],
      ['', null],
      [Number.NaN, null],
      [Number.POSITIVE_INFINITY, null],
      [true, null],
    ])('reads the reference figure %j as %j', (input, expected) => {
      expect(summarizePartnerChanges([flagged], open(input)).priceCheck).toEqual({
        referenceAmountEur: expected,
        state: null,
        at: flagged.created_at,
      })
    })

    it.each<[unknown, string | null]>([
      ['pending', 'pending'],
      ['done', 'done'],
      ['failed', 'failed'],
      ['running', null],
      ['', null],
      [null, null],
      [undefined, null],
    ])('reads the reference state %j as %j', (input, expected) => {
      expect(summarizePartnerChanges([flagged], open(null, { referenceState: input })).priceCheck?.state).toBe(expected)
    })

    it('takes the time of the newest unreviewed flagged change', () => {
      const older = eventRow({ price_check: true, created_at: '2026-12-21T09:00:00+00:00' })
      const newer = eventRow({ price_check: true, created_at: '2026-12-21T11:00:00+00:00' })
      const plain = eventRow({ created_at: '2026-12-21T12:00:00+00:00' })
      expect(summarizePartnerChanges([older, plain, newer], open()).priceCheck?.at).toBe(newer.created_at)
    })

    it('is null without an unreviewed flagged change', () => {
      expect(summarizePartnerChanges([eventRow()], open(640)).priceCheck).toBeNull()
      expect(summarizePartnerChanges([{ ...flagged, reviewed_at: REVIEWED }], open(640)).priceCheck).toBeNull()
    })
  })

  it('keeps the newest partner cancel, reviewed or not (D-17)', () => {
    const first = eventRow({ kind: 'cancel', outcome: 'cancelled', fields: [], created_at: '2026-12-20T10:00:00+00:00' })
    const second = eventRow({
      kind: 'cancel', outcome: 'cancelled', fields: [], created_at: '2026-12-21T10:00:00+00:00', reviewed_at: REVIEWED,
    })
    expect(summarizePartnerChanges([first, second], open()).cancelledByPartnerAt).toBe(second.created_at)
    expect(summarizePartnerChanges([second], open()).unreviewed).toEqual([])
  })
})

describe('partnerChangeMarkers', () => {
  const full = () =>
    summarizePartnerChanges(
      [
        eventRow({ kind: 'cancel', outcome: 'cancelled', fields: [] }),
        eventRow({ price_check: true, driver_notice: true, assignment: liveAssignment }),
        eventRow({ outcome: 'refused', reason_code: 'too_close' }),
        eventRow({ kind: 'cancel', outcome: 'refused', reason_code: 'in_progress', fields: [] }),
      ],
      open(640)
    )

  it('returns every kind in the fixed order', () => {
    const order = [
      'partner_cancel_refused', 'partner_update_refused', 'partner_changed', 'driver_not_seen', 'price_check',
      'cancelled_by_partner',
    ]
    expect(PARTNER_CHANGE_MARKER_KINDS).toEqual(order)
    expect(partnerChangeMarkers(full())).toEqual(order)
  })

  it('returns only what is set, and nothing without a summary', () => {
    expect(partnerChangeMarkers(summarizePartnerChanges([eventRow()], open()))).toEqual(['partner_changed'])
    expect(partnerChangeMarkers(summarizePartnerChanges([], open()))).toEqual([])
    expect(partnerChangeMarkers(null)).toEqual([])
    expect(partnerChangeMarkers(undefined)).toEqual([])
  })

  it('has the fixed labels, apart from the Phase 97 marker for a CANCEL GNet refused', () => {
    expect(PARTNER_CHANGE_MARKER_LABELS).toEqual({
      partner_cancel_refused: 'Partner asked to cancel — refused',
      partner_update_refused: 'Partner asked for a change — refused',
      partner_changed: 'Changed by partner',
      driver_not_seen: 'Driver has not seen the change',
      price_check: 'Check the price',
      cancelled_by_partner: 'Cancelled by partner',
    })
    expect(PARTNER_CHANGE_MARKER_KINDS).not.toContain('cancel_refused')
    expect(PARTNER_REFUSAL_REASON_LABELS).toEqual({
      too_close: 'pickup less than 1 hour away',
      in_progress: 'driver on the way or trip in progress',
    })
  })
})

describe('PARTNER_CHANGE_MARKER_SHORT_LABELS (UWR-06)', () => {
  it('has one short chip text for every marker kind', () => {
    expect(PARTNER_CHANGE_MARKER_SHORT_LABELS).toEqual({
      partner_cancel_refused: 'Cancel refused by us',
      partner_update_refused: 'Change refused by us',
      partner_changed: 'Partner change',
      driver_not_seen: 'Change not seen',
      price_check: 'Check price',
      cancelled_by_partner: 'Partner cancelled',
    })
    expect(Object.keys(PARTNER_CHANGE_MARKER_SHORT_LABELS)).toEqual([...PARTNER_CHANGE_MARKER_KINDS])
  })

  it('fits the 120px status column: 20 characters at most, no word over 9, no digit', () => {
    for (const kind of PARTNER_CHANGE_MARKER_KINDS) {
      const label = PARTNER_CHANGE_MARKER_SHORT_LABELS[kind]
      expect(label.length).toBeLessThanOrEqual(20)
      expect(Math.max(...label.split(' ').map(word => word.length))).toBeLessThanOrEqual(9)
      expect(label).not.toMatch(/\d/)
    }
  })
})

describe('referenceFigureText (UWR-05)', () => {
  const AT = '2026-12-21T10:00:00+00:00'
  const after = (ms: number) => Date.parse(AT) + ms
  const TEN_MINUTES = 10 * 60 * 1000
  const NOT_AVAILABLE = 'not available, check the price by hand'

  it('prints the figure whenever there is one', () => {
    expect(referenceFigureText({ referenceAmountEur: 640, state: 'failed', at: AT }, after(TEN_MINUTES * 6))).toBe(
      formatReferenceAmount(640),
    )
  })

  it('says it is being calculated only while the run is pending and younger than 10 minutes', () => {
    const pending = { referenceAmountEur: null, state: 'pending' as const, at: AT }
    expect(referenceFigureText(pending, after(0))).toBe('being calculated')
    expect(referenceFigureText(pending, after(TEN_MINUTES - 1))).toBe('being calculated')
    expect(referenceFigureText(pending, after(TEN_MINUTES))).toBe(NOT_AVAILABLE)
  })

  it.each([
    ['the run failed', { referenceAmountEur: null, state: 'failed' as const, at: AT }],
    ['the run is done without a figure', { referenceAmountEur: null, state: 'done' as const, at: AT }],
    ['there is no state', { referenceAmountEur: null, state: null, at: AT }],
    ['there is no time', { referenceAmountEur: null, state: 'pending' as const }],
    ['the time cannot be read', { referenceAmountEur: null, state: 'pending' as const, at: 'soon' }],
    ['neither state nor time is known', { referenceAmountEur: null }],
  ])('says it is not available when %s', (_name, priceCheck) => {
    expect(referenceFigureText(priceCheck, after(1000))).toBe(NOT_AVAILABLE)
  })
})

describe('formatReferenceAmount', () => {
  it('renders whole euros through Intl', () => {
    const format = new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 })
    for (const amount of [640, 1234.6]) expect(formatReferenceAmount(amount)).toBe(format.format(amount))
  })
})
