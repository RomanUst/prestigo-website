import { describe, it, expect, vi, beforeEach } from 'vitest'

const {
  fromMock,
  selectMock,
  inMock,
  ledgerSelectMock,
  ledgerInMock,
  eventsSelectMock,
  eventsInMock,
  eventsOrMock,
  eventsOrderMock,
} = vi.hoisted(() => ({
  fromMock: vi.fn(),
  selectMock: vi.fn(),
  inMock: vi.fn(),
  ledgerSelectMock: vi.fn(),
  ledgerInMock: vi.fn(),
  eventsSelectMock: vi.fn(),
  eventsInMock: vi.fn(),
  eventsOrMock: vi.fn(),
  eventsOrderMock: vi.fn(),
}))

vi.mock('@/lib/supabase', () => ({
  createSupabaseServiceClient: vi.fn(() => ({ from: fromMock })),
}))

import {
  attachGnetInfo,
  loadGnetPushSummary,
  loadPartnerChangeSummary,
  summarizeGnetPush,
  type GnetLedgerSummaryRow,
} from '@/lib/gnet-booking-info'
import { gnetDisplay, type AdminBooking } from '@/components/admin/bookingTypes'
import type { PartnerEventRow } from '@/lib/gnet-partner-change'

type DbError = { code?: string; message: string }

function wireQuery(
  result: { data: unknown; error: DbError | null },
  ledger: { data: unknown; error: DbError | null } = { data: [], error: null },
  events: { data: unknown; error: DbError | null } = { data: [], error: null },
) {
  inMock.mockResolvedValue(result)
  selectMock.mockReturnValue({ in: inMock })
  ledgerInMock.mockResolvedValue(ledger)
  ledgerSelectMock.mockReturnValue({ in: ledgerInMock })
  eventsOrderMock.mockResolvedValue(events)
  eventsOrMock.mockReturnValue({ order: eventsOrderMock })
  eventsInMock.mockReturnValue({ or: eventsOrMock })
  eventsSelectMock.mockReturnValue({ in: eventsInMock })
  fromMock.mockImplementation((table: string) => {
    if (table === 'gnet_status_pushes') return { select: ledgerSelectMock }
    if (table === 'gnet_partner_events') return { select: eventsSelectMock }
    return { select: selectMock }
  })
}

describe('attachGnetInfo', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.restoreAllMocks()
  })

  it('issues one gnet_bookings, one ledger and one events query for the gnet rows and leaves site rows untouched', async () => {
    wireQuery({
      data: [{
        booking_id: 'g1',
        requested_vehicle_type: 'SUV',
        mapped_vehicle_class: 'business_van',
        mapping_exact: false,
        price_calc_state: 'pending',
        partner: { id: 'p1', name: 'Acme Travel', account_number: 'A-100', review_state: 'to_review' },
      }],
      error: null,
    })
    const site = { id: 's1', booking_source: 'online' }
    const gnet = { id: 'g1', booking_source: 'gnet' }

    const out = await attachGnetInfo([site, gnet])

    expect(fromMock).toHaveBeenCalledTimes(3)
    expect(fromMock).toHaveBeenCalledWith('gnet_bookings')
    expect(fromMock).toHaveBeenCalledWith('gnet_status_pushes')
    expect(fromMock).toHaveBeenCalledWith('gnet_partner_events')
    expect(ledgerInMock).toHaveBeenCalledWith('booking_id', ['g1'])
    expect(inMock).toHaveBeenCalledWith('booking_id', ['g1'])
    expect(out[0]).toEqual(site)
    expect('gnet' in out[0]).toBe(false)
    expect(out[1].gnet).toMatchObject({
      requested_vehicle_type: 'SUV',
      mapped_vehicle_class: 'business_van',
      mapping_exact: false,
      price_calc_state: 'pending',
      partner: { id: 'p1', name: 'Acme Travel', account_number: 'A-100', review_state: 'to_review', is_service_record: false },
    })
  })

  it('marks a partner without an account number as a service record', async () => {
    wireQuery({
      data: [{
        booking_id: 'g1',
        requested_vehicle_type: 'SEDAN',
        mapped_vehicle_class: 'business',
        mapping_exact: true,
        price_calc_state: 'done',
        partner: { id: 'p2', name: 'Service', account_number: null, review_state: 'reviewed' },
      }],
      error: null,
    })
    const out = await attachGnetInfo([{ id: 'g1', booking_source: 'gnet' }])
    expect(out[0].gnet?.partner?.is_service_record).toBe(true)
  })

  it('returns a null partner when the snapshot has none', async () => {
    wireQuery({
      data: [{
        booking_id: 'g1', requested_vehicle_type: null, mapped_vehicle_class: null,
        mapping_exact: null, price_calc_state: null, partner: null,
      }],
      error: null,
    })
    const out = await attachGnetInfo([{ id: 'g1', booking_source: 'gnet' }])
    expect(out[0].gnet?.partner).toBeNull()
  })

  it('does not query when there are no gnet rows', async () => {
    const rows = [{ id: 's1', booking_source: 'online' }, { id: 's2', booking_source: 'manual' }]
    const out = await attachGnetInfo(rows)
    expect(fromMock).not.toHaveBeenCalled()
    expect(out).toEqual(rows)
  })

  it('returns the rows unchanged and logs the error code, never its text, when the read fails', async () => {
    wireQuery({ data: null, error: { code: '42703', message: 'boom: relation missing' } })
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const rows = [{ id: 'g1', booking_source: 'gnet' }]

    const out = await attachGnetInfo(rows)

    expect(out).toEqual(rows)
    expect('gnet' in out[0]).toBe(false)
    expect(spy).toHaveBeenCalledTimes(1)
    expect(spy.mock.calls[0]).toEqual(['[gnet-booking-info] read failed code=42703'])
  })

  it('logs unknown for an error answer without a code', async () => {
    wireQuery({ data: null, error: { message: 'boom: relation missing' } })
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    await attachGnetInfo([{ id: 'g1', booking_source: 'gnet' }])
    expect(spy.mock.calls).toEqual([['[gnet-booking-info] read failed code=unknown']])
  })

  it('does not throw when the client itself throws, and logs no error text', async () => {
    fromMock.mockImplementation(() => { throw new Error('client down') })
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const rows = [{ id: 'g1', booking_source: 'gnet' }]
    await expect(attachGnetInfo(rows)).resolves.toEqual(rows)
    expect(spy.mock.calls).toEqual([['[gnet-booking-info] read failed code=exception']])
  })

  it.each([
    ['answers an error', () => ledgerInMock.mockResolvedValue({ data: null, error: { code: '57014', message: 'partner text' } }), '57014'],
    ['throws', () => ledgerInMock.mockRejectedValue(new Error('partner text')), 'exception'],
  ])('a ledger read that %s is logged by code only', async (_name, fail, code) => {
    wireQuery({ data: [], error: null })
    fail()
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    await attachGnetInfo([{ id: 'g1', booking_source: 'gnet' }])
    expect(spy.mock.calls).toEqual([[`[gnet-booking-info] push ledger read failed code=${code}`]])
  })

  it('selects an explicit column list without the raw payload or the pickup zone', async () => {
    wireQuery({ data: [], error: null })
    await attachGnetInfo([{ id: 'g1', booking_source: 'gnet' }])
    const select = String(selectMock.mock.calls[0][0])
    expect(select).toContain('partner:gnet_partners(')
    expect(select).not.toContain('raw_payload')
    expect(select).not.toContain('pickup_tz')
    expect(select).not.toContain('*')
  })

  // Phase 100 plan 19 (D-12, T-100-81). A select naming a column the database does not have yet loses ALL GNet
  // information: only the partner's flag (live since migration 104) may be added.
  it('selects the test flag of the partner and nothing that exists only after migration 118', async () => {
    wireQuery({ data: [], error: null })
    await attachGnetInfo([{ id: 'g1', booking_source: 'gnet' }])
    const select = String(selectMock.mock.calls[0][0])
    expect(select).toContain('partner:gnet_partners(id, name, account_number, review_state, is_test)')
    expect(select.match(/is_test/g)).toHaveLength(1)
    expect(select).not.toContain('evidence_hold')
    expect(select).not.toContain('test_changed')
  })

  it.each([
    ['true', { is_test: true }, true],
    ['false', { is_test: false }, false],
    ['missing', {}, false],
    ['null', { is_test: null }, false],
  ])('maps a partner test flag that is %s to a boolean', async (_name, flag, expected) => {
    wireQuery({
      data: [{
        booking_id: 'g1',
        requested_vehicle_type: 'SEDAN',
        mapped_vehicle_class: 'business',
        mapping_exact: true,
        price_calc_state: 'done',
        partner: { id: 'p1', name: 'Acme Travel', account_number: 'A-100', review_state: 'reviewed', ...flag },
      }],
      error: null,
    })
    const out = await attachGnetInfo([{ id: 'g1', booking_source: 'gnet' }])
    expect(out[0].gnet?.partner?.is_test).toBe(expected)
  })
})

type DisplayInput = Pick<AdminBooking, 'booking_source' | 'vehicle_class' | 'gnet'>
function d(over: Partial<DisplayInput> & { gnet: NonNullable<AdminBooking['gnet']> | null }): DisplayInput {
  return { booking_source: 'gnet', vehicle_class: 'business', ...over }
}
const snap = (requested: string | null, mapped: string | null, exact: boolean | null) => ({
  requested_vehicle_type: requested,
  mapped_vehicle_class: mapped,
  mapping_exact: exact,
  price_calc_state: null,
  partner: null,
})

describe('gnetDisplay', () => {
  it('flags a substitution when the mapping is not exact', () => {
    const r = gnetDisplay(d({ vehicle_class: 'business_van', gnet: snap('SUV', 'business_van', false) }))
    expect(r.substitution).toBe(true)
    expect(r.requestedType).toBe('SUV')
    expect(r.dispatchedLabel).toBe('Business Van')
  })

  it('has no substitution for an exact mapping dispatched as mapped', () => {
    const r = gnetDisplay(d({ vehicle_class: 'business', gnet: snap('SEDAN', 'business', true) }))
    expect(r.substitution).toBe(false)
  })

  it('flags a substitution when an exact booking was re-classed by the operator', () => {
    const r = gnetDisplay(d({ vehicle_class: 'first_class', gnet: snap('SEDAN', 'business', true) }))
    expect(r.substitution).toBe(true)
    expect(r.requestedType).toBe('SEDAN')
    expect(r.dispatchedLabel).toBe('First Class')
  })

  it('has no requested type and no chip when none was recorded', () => {
    const r = gnetDisplay(d({ gnet: snap(null, 'business', true) }))
    expect(r.requestedType).toBeNull()
    expect(r.substitution).toBe(false)
  })

  it('reports partner in review', () => {
    const base = snap('SEDAN', 'business', true)
    const inReview = gnetDisplay(d({ gnet: { ...base, partner: { id: 'p', name: 'n', account_number: 'a', review_state: 'to_review', is_service_record: false } } }))
    const reviewed = gnetDisplay(d({ gnet: { ...base, partner: { id: 'p', name: 'n', account_number: 'a', review_state: 'reviewed', is_service_record: false } } }))
    expect(inReview.partnerInReview).toBe(true)
    expect(reviewed.partnerInReview).toBe(false)
  })

  it('falls back to the raw class when the label is unknown', () => {
    const r = gnetDisplay(d({ vehicle_class: 'limo', gnet: snap('X', 'business', true) }))
    expect(r.dispatchedLabel).toBe('limo')
  })
})

// == Phase 97: the push summary =====================================================================================

const NO_GNET_STATE = {
  exchange_closed_at: null,
  exchange_closed_code: null,
  declined_at: null,
  decline_reason_code: null,
  decline_comment: null,
  closed_total_eur: null,
  agreed_amount_eur: null,
}

function ledgerRow(over: Partial<GnetLedgerSummaryRow> & { seq: number; code: string }): GnetLedgerSummaryRow {
  return {
    kind: 'status',
    state: 'pending',
    failed_attempts: 0,
    last_error: null,
    last_attempt_at: null,
    next_attempt_at: null,
    delivered_at: null,
    ...over,
  }
}

describe('summarizeGnetPush', () => {
  it('a delivered CONFIRMED, a failed ASSIGNED (2 failed attempts) and a pending EN_ROUTE', () => {
    const s = summarizeGnetPush({
      rows: [
        ledgerRow({ seq: 1, code: 'CONFIRMED', state: 'delivered', delivered_at: '2026-12-18T09:00:00Z' }),
        ledgerRow({
          seq: 2,
          code: 'ASSIGNED',
          state: 'failed',
          failed_attempts: 2,
          last_error: 'GNet answered 500',
          last_attempt_at: '2026-12-18T09:05:00Z',
          next_attempt_at: '2026-12-18T09:06:00Z',
        }),
        ledgerRow({ seq: 3, code: 'EN_ROUTE' }),
      ],
      gnet: NO_GNET_STATE,
      booking: { status: 'assigned', amount_eur: 80 },
    })
    expect(s.furthestDelivered).toBe('CONFIRMED')
    expect(s.lastDelivered).toEqual({ code: 'CONFIRMED', at: '2026-12-18T09:00:00Z' })
    expect(s.failed).toEqual({
      code: 'ASSIGNED',
      at: '2026-12-18T09:05:00Z',
      error: 'GNet answered 500',
      nextAttemptAt: '2026-12-18T09:06:00Z',
      retriesLeft: 4,
      exhausted: false,
    })
    expect(s.waiting).toBe(2)
    expect(s.canResend).toBe(true)
    expect(s.refusedCancel).toBeNull()
    expect(s.exchangeClosed).toBeNull()
    expect(s.declined).toBeNull()
    expect(s.awaitingClose).toBe(false)
    expect(s.closeRequested).toBe(false)
  })

  it('no ledger rows: the empty summary', () => {
    const s = summarizeGnetPush({ rows: [], gnet: NO_GNET_STATE, booking: { status: 'confirmed', amount_eur: 80 } })
    expect(s.furthestDelivered).toBeNull()
    expect(s.lastDelivered).toBeNull()
    expect(s.failed).toBeNull()
    expect(s.waiting).toBe(0)
    expect(s.canResend).toBe(false)
  })

  it('an exhausted head has no retries left and its error is cut to 200 characters', () => {
    const s = summarizeGnetPush({
      rows: [
        ledgerRow({ seq: 1, code: 'CONFIRMED', state: 'exhausted', failed_attempts: 6, last_error: 'x'.repeat(400) }),
      ],
      gnet: NO_GNET_STATE,
      booking: { status: 'confirmed', amount_eur: 80 },
    })
    expect(s.failed?.exhausted).toBe(true)
    expect(s.failed?.retriesLeft).toBe(0)
    expect(s.failed?.error).toHaveLength(200)
  })

  it('a refused CANCEL is reported apart from a failure and still counts as waiting', () => {
    const s = summarizeGnetPush({
      rows: [
        ledgerRow({ seq: 1, code: 'CONFIRMED', state: 'delivered', delivered_at: '2026-12-18T08:00:00Z' }),
        ledgerRow({ seq: 2, code: 'CANCEL', state: 'refused', last_error: 'not allowed', last_attempt_at: '2026-12-18T09:00:00Z' }),
      ],
      gnet: NO_GNET_STATE,
      booking: { status: 'cancelled', amount_eur: 80 },
    })
    expect(s.refusedCancel).toEqual({ at: '2026-12-18T09:00:00Z', error: 'not allowed' })
    expect(s.failed).toBeNull()
    expect(s.waiting).toBe(1)
    expect(s.canResend).toBe(true)
  })

  it('a closed exchange: closed line data, nothing to resend even with open rows', () => {
    const s = summarizeGnetPush({
      rows: [ledgerRow({ seq: 1, code: 'CONFIRMED', state: 'failed', failed_attempts: 1 })],
      gnet: { ...NO_GNET_STATE, exchange_closed_at: '2026-12-18T12:00:00Z', exchange_closed_code: 'CLOSE' },
      booking: { status: 'completed', amount_eur: 80 },
    })
    expect(s.exchangeClosed).toEqual({ code: 'CLOSE', at: '2026-12-18T12:00:00Z' })
    expect(s.canResend).toBe(false)
    expect(s.awaitingClose).toBe(false)
  })

  it('a completed booking with an open exchange awaits close; the prefill is the agreed price, else the booking amount', () => {
    const rows = [ledgerRow({ seq: 1, code: 'COMPLETE', state: 'delivered', delivered_at: '2026-12-18T10:00:00Z' })]
    const withAgreed = summarizeGnetPush({
      rows,
      gnet: { ...NO_GNET_STATE, agreed_amount_eur: '72.89' as unknown as number },
      booking: { status: 'completed', amount_eur: 80 },
    })
    expect(withAgreed.awaitingClose).toBe(true)
    expect(withAgreed.closePrefillEur).toBe(72.89)
    const without = summarizeGnetPush({ rows, gnet: NO_GNET_STATE, booking: { status: 'completed', amount_eur: 80 } })
    expect(without.closePrefillEur).toBe(80)
    const none = summarizeGnetPush({ rows, gnet: NO_GNET_STATE, booking: { status: 'completed', amount_eur: null } })
    expect(none.closePrefillEur).toBeNull()
  })

  it('closeRequested follows a live CLOSE row; a superseded one does not count', () => {
    const live = summarizeGnetPush({
      rows: [ledgerRow({ seq: 1, code: 'CLOSE', state: 'pending' })],
      gnet: NO_GNET_STATE,
      booking: { status: 'completed', amount_eur: 80 },
    })
    expect(live.closeRequested).toBe(true)
    const gone = summarizeGnetPush({
      rows: [ledgerRow({ seq: 1, code: 'CLOSE', state: 'superseded' })],
      gnet: NO_GNET_STATE,
      booking: { status: 'completed', amount_eur: 80 },
    })
    expect(gone.closeRequested).toBe(false)
  })

  it('a decline carries reason, comment and time', () => {
    const s = summarizeGnetPush({
      rows: [ledgerRow({ seq: 1, code: 'REJECT', state: 'delivered', delivered_at: '2026-12-18T09:00:00Z' })],
      gnet: {
        ...NO_GNET_STATE,
        declined_at: '2026-12-18T08:59:00Z',
        decline_reason_code: 'no_vehicle',
        decline_comment: 'Fully booked',
        exchange_closed_at: '2026-12-18T09:00:00Z',
        exchange_closed_code: 'REJECT',
      },
      booking: { status: 'cancelled', amount_eur: 80 },
    })
    expect(s.declined).toEqual({ reasonCode: 'no_vehicle', comment: 'Fully booked', at: '2026-12-18T08:59:00Z' })
    expect(s.furthestDelivered).toBeNull()
  })

  it('an update row never counts as the furthest delivered status code', () => {
    const s = summarizeGnetPush({
      rows: [
        ledgerRow({ seq: 1, code: 'ASSIGNED', state: 'delivered', delivered_at: '2026-12-18T09:00:00Z' }),
        ledgerRow({ seq: 2, code: 'ASSIGNED', kind: 'update', state: 'pending' }),
      ],
      gnet: NO_GNET_STATE,
      booking: { status: 'assigned', amount_eur: 80 },
    })
    expect(s.furthestDelivered).toBe('ASSIGNED')
    expect(s.waiting).toBe(1)
  })
})

describe('summarizeGnetPush: the correction window of a CLOSE (Phase 98, D-21)', () => {
  const CLOSED_AT = '2026-12-21T10:00:00Z'
  const closedBy = (code: string) => ({
    ...NO_GNET_STATE,
    exchange_closed_at: CLOSED_AT,
    exchange_closed_code: code,
    closed_total_eur: 100,
  })
  const closeDelivered = ledgerRow({ seq: 1, code: 'CLOSE', state: 'delivered', delivered_at: CLOSED_AT })
  const correction = (over: Partial<GnetLedgerSummaryRow> = {}) =>
    ledgerRow({ seq: 2, code: 'CLOSE', kind: 'update', state: 'failed', failed_attempts: 1, ...over })
  const T = Date.parse(CLOSED_AT)
  const DAY = 24 * 60 * 60 * 1000
  const run = (code: string, rows: GnetLedgerSummaryRow[], nowMs: number) =>
    summarizeGnetPush({ rows, gnet: closedBy(code), booking: { status: 'completed', amount_eur: 80 }, nowMs })

  it('a CLOSE-closed exchange is correctable until T + 30 days; correctionOpen is true before, false after', () => {
    const inside = run('CLOSE', [closeDelivered], T + 29 * DAY)
    expect(inside.correctableUntil).toBe(new Date(T + 30 * DAY).toISOString())
    expect(inside.correctionOpen).toBe(true)
    // the window is inclusive: a correction at exactly 30 days is still accepted by the database
    expect(run('CLOSE', [closeDelivered], T + 30 * DAY).correctionOpen).toBe(true)
    const after = run('CLOSE', [closeDelivered], T + 30 * DAY + 1)
    expect(after.correctableUntil).toBe(new Date(T + 30 * DAY).toISOString())
    expect(after.correctionOpen).toBe(false)
  })

  it('a CANCEL-closed exchange has no window; an open exchange has none either', () => {
    const cancelled = run('CANCEL', [], T + DAY)
    expect(cancelled.correctableUntil).toBeNull()
    expect(cancelled.correctionOpen).toBe(false)
    const open = summarizeGnetPush({ rows: [], gnet: NO_GNET_STATE, booking: { status: 'completed', amount_eur: 80 } })
    expect(open.correctableUntil).toBeNull()
    expect(open.correctionOpen).toBe(false)
  })

  it('without nowMs the real clock decides', () => {
    const s = summarizeGnetPush({
      rows: [closeDelivered],
      gnet: { ...NO_GNET_STATE, exchange_closed_at: new Date(Date.now() - DAY).toISOString(), exchange_closed_code: 'CLOSE' },
      booking: { status: 'completed', amount_eur: 80 },
    })
    expect(s.correctionOpen).toBe(true)
  })

  it('canResend is true for one failed update/CLOSE row on a CLOSE-closed exchange inside the window, false after it', () => {
    expect(run('CLOSE', [closeDelivered, correction()], T + 5 * DAY).canResend).toBe(true)
    expect(run('CLOSE', [closeDelivered, correction()], T + 31 * DAY).canResend).toBe(false)
  })

  it('canResend stays false on a closed exchange when the open row is not a CLOSE correction', () => {
    const otherUpdate = ledgerRow({ seq: 2, code: 'ASSIGNED', kind: 'update', state: 'failed' })
    const statusRow = ledgerRow({ seq: 2, code: 'CLOSE', kind: 'status', state: 'failed' })
    expect(run('CLOSE', [closeDelivered, otherUpdate], T + DAY).canResend).toBe(false)
    expect(run('CLOSE', [closeDelivered, statusRow], T + DAY).canResend).toBe(false)
    // mixed open rows: one non-correction row keeps it false
    expect(run('CLOSE', [closeDelivered, correction(), otherUpdate], T + DAY).canResend).toBe(false)
    // a CANCEL-closed exchange never resends, even with a CLOSE update row
    expect(run('CANCEL', [correction()], T + DAY).canResend).toBe(false)
  })

  it('nothing waiting means nothing to resend even inside the window', () => {
    expect(run('CLOSE', [closeDelivered, correction({ state: 'delivered', delivered_at: CLOSED_AT })], T + DAY).canResend).toBe(false)
  })

  it('an open exchange keeps the old rule: waiting rows can be resent', () => {
    const s = summarizeGnetPush({
      rows: [ledgerRow({ seq: 1, code: 'ASSIGNED', state: 'failed' })],
      gnet: NO_GNET_STATE,
      booking: { status: 'assigned', amount_eur: 80 },
    })
    expect(s.canResend).toBe(true)
  })
})

describe('attachGnetInfo: the push summary (Phase 97)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.restoreAllMocks()
  })

  const gnetRow = (id: string, over: Record<string, unknown> = {}) => ({
    booking_id: id,
    requested_vehicle_type: 'SEDAN',
    mapped_vehicle_class: 'business',
    mapping_exact: true,
    price_calc_state: 'done',
    partner: null,
    exchange_closed_at: null,
    exchange_closed_code: null,
    declined_at: null,
    decline_reason_code: null,
    decline_comment: null,
    closed_total_eur: null,
    agreed_amount_eur: null,
    ...over,
  })

  it('sets gnet.push per row from one ledger query for every gnet id on the page', async () => {
    wireQuery(
      { data: [gnetRow('g1'), gnetRow('g2', { agreed_amount_eur: 72.89 })], error: null },
      {
        data: [
          { booking_id: 'g1', ...ledgerRow({ seq: 2, code: 'ASSIGNED', state: 'failed', failed_attempts: 1, last_error: 'boom' }) },
          { booking_id: 'g1', ...ledgerRow({ seq: 1, code: 'CONFIRMED', state: 'delivered', delivered_at: '2026-12-18T09:00:00Z' }) },
        ],
        error: null,
      },
    )
    const out = await attachGnetInfo([
      { id: 'g1', booking_source: 'gnet', status: 'assigned', amount_eur: 80 },
      { id: 'g2', booking_source: 'gnet', status: 'completed', amount_eur: 80 },
      { id: 's1', booking_source: 'online', status: 'confirmed', amount_eur: 50 },
    ])
    expect(ledgerInMock).toHaveBeenCalledTimes(1)
    expect(ledgerInMock).toHaveBeenCalledWith('booking_id', ['g1', 'g2'])
    expect(out[0].gnet?.push?.furthestDelivered).toBe('CONFIRMED')
    expect(out[0].gnet?.push?.failed?.code).toBe('ASSIGNED')
    expect(out[1].gnet?.push?.waiting).toBe(0)
    expect(out[1].gnet?.push?.furthestDelivered).toBeNull()
    expect(out[1].gnet?.push?.awaitingClose).toBe(true)
    expect(out[1].gnet?.push?.closePrefillEur).toBe(72.89)
    expect('gnet' in out[2]).toBe(false)
  })

  it('a ledger read error sets push null and keeps the rest of gnet', async () => {
    wireQuery({ data: [gnetRow('g1')], error: null }, { data: null, error: { message: 'ledger down' } })
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const out = await attachGnetInfo([{ id: 'g1', booking_source: 'gnet', status: 'assigned', amount_eur: 80 }])
    expect(out[0].gnet?.push).toBeNull()
    expect(out[0].gnet?.requested_vehicle_type).toBe('SEDAN')
    expect(spy).toHaveBeenCalledTimes(1)
  })

  it('a ledger query that throws sets push null and never breaks the list', async () => {
    wireQuery({ data: [gnetRow('g1')], error: null })
    ledgerInMock.mockRejectedValue(new Error('network'))
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const out = await attachGnetInfo([{ id: 'g1', booking_source: 'gnet', status: 'assigned', amount_eur: 80 }])
    expect(out[0].gnet?.push).toBeNull()
    expect(out[0].gnet?.mapped_vehicle_class).toBe('business')
  })

  it('selects explicit columns on both queries: no raw_payload, no extras, no star', async () => {
    wireQuery({ data: [], error: null })
    await attachGnetInfo([{ id: 'g1', booking_source: 'gnet', status: 'assigned', amount_eur: 80 }])
    const gnetSelect = String(selectMock.mock.calls[0][0])
    for (const col of [
      'exchange_closed_at', 'exchange_closed_code', 'declined_at', 'decline_reason_code',
      'decline_comment', 'closed_total_eur', 'agreed_amount_eur',
    ]) {
      expect(gnetSelect).toContain(col)
    }
    expect(gnetSelect).not.toContain('raw_payload')
    const ledgerSelect = String(ledgerSelectMock.mock.calls[0][0])
    expect(ledgerSelect).not.toContain('extras')
    expect(ledgerSelect).not.toContain('lease_until')
    expect(ledgerSelect).not.toContain('*')
  })

  it('a row of the failed gnet read still comes back unchanged', async () => {
    wireQuery({ data: null, error: { message: 'x' } })
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const rows = [{ id: 'g1', booking_source: 'gnet' }]
    expect(await attachGnetInfo(rows)).toEqual(rows)
    expect(ledgerInMock).not.toHaveBeenCalled()
  })
})

// == Phase 99: the partner change summary ============================================================================

function eventRow(
  over: Partial<PartnerEventRow> & { id: string; booking_id?: string },
): PartnerEventRow & { booking_id: string } {
  return {
    booking_id: 'g1',
    kind: 'update',
    outcome: 'applied',
    reason_code: null,
    fields: ['pickup_time'],
    driver_notice: false,
    assignment_removed: false,
    price_check: false,
    pickup_moved_inside_hour: false,
    created_at: '2026-12-22T09:00:00Z',
    reviewed_at: null,
    driver_seen_at: null,
    driver_id: 'drv-1',
    assignment: null,
    ...over,
  }
}

const partnerGnetRow = (id: string, over: Record<string, unknown> = {}) => ({
  booking_id: id,
  requested_vehicle_type: 'SEDAN',
  mapped_vehicle_class: 'business',
  mapping_exact: true,
  price_calc_state: 'done',
  partner: { id: 'p1', name: 'Acme', account_number: 'A-1', review_state: 'reviewed' },
  exchange_closed_at: null,
  exchange_closed_code: null,
  declined_at: null,
  decline_reason_code: null,
  decline_comment: null,
  closed_total_eur: null,
  agreed_amount_eur: null,
  reference_amount_eur: null,
  ...over,
})

const EVENT_FILTER = 'reviewed_at.is.null,outcome.eq.cancelled,and(driver_notice.is.true,driver_seen_at.is.null)'

const EMPTY_SUMMARY = {
  unreviewed: [],
  cancelRefusedAt: null,
  updateRefusedAt: null,
  changedAt: null,
  driverNotSeenAt: null,
  cancelledByPartnerAt: null,
  priceCheck: null,
}

describe('attachGnetInfo: the partner change summary (Phase 99)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.restoreAllMocks()
  })

  const twoRows = [
    { id: 'g1', booking_source: 'gnet', status: 'assigned', amount_eur: 80, driver_id: 'drv-1' },
    { id: 'g2', booking_source: 'gnet', status: 'confirmed', amount_eur: 80, driver_id: null },
    { id: 's1', booking_source: 'online', status: 'confirmed', amount_eur: 50, driver_id: null },
  ]

  it('issues one events query for every gnet id on the page, with the .or filter, newest first', async () => {
    wireQuery({ data: [partnerGnetRow('g1'), partnerGnetRow('g2')], error: null })

    await attachGnetInfo(twoRows)

    expect(fromMock.mock.calls.filter(c => c[0] === 'gnet_partner_events')).toHaveLength(1)
    expect(eventsInMock).toHaveBeenCalledTimes(1)
    expect(eventsInMock).toHaveBeenCalledWith('booking_id', ['g1', 'g2'])
    expect(eventsOrMock).toHaveBeenCalledWith(EVENT_FILTER)
    expect(eventsOrderMock).toHaveBeenCalledWith('created_at', { ascending: false })
  })

  it('sets partner_changes per row from its own events, booking and reference figure', async () => {
    const own = [
      eventRow({ id: 'e2', kind: 'cancel', outcome: 'refused', reason_code: 'too_close', fields: [], created_at: '2026-12-22T11:00:00Z' }),
      eventRow({
        id: 'e1',
        price_check: true,
        driver_notice: true,
        assignment: { status: 'accepted', released_at: null },
      }),
    ]
    wireQuery(
      { data: [partnerGnetRow('g1', { reference_amount_eur: 96 }), partnerGnetRow('g2')], error: null },
      undefined,
      { data: own, error: null },
    )

    const out = await attachGnetInfo(twoRows)

    expect(out[0].gnet?.partner_changes).toMatchObject({
      cancelRefusedAt: '2026-12-22T11:00:00Z',
      updateRefusedAt: null,
      changedAt: '2026-12-22T09:00:00Z',
      driverNotSeenAt: '2026-12-22T09:00:00Z',
      cancelledByPartnerAt: null,
    })
    expect(out[0].gnet?.partner_changes?.priceCheck).toEqual({
      referenceAmountEur: 96,
      state: null,
      at: '2026-12-22T09:00:00Z',
    })
    expect(out[0].gnet?.partner_changes?.unreviewed.map(e => e.id)).toEqual(['e2', 'e1'])
    expect(out[1].gnet?.partner_changes).toEqual(EMPTY_SUMMARY)
    expect('gnet' in out[2]).toBe(false)
  })

  it('passes each booking its own status and driver, and the reference state of its row', async () => {
    const told = { driver_notice: true, price_check: true, assignment: { status: 'accepted', released_at: null } }
    wireQuery(
      {
        data: ['g1', 'g2', 'g3'].map(id => partnerGnetRow(id, { reference_calc_state: 'pending' })),
        error: null,
      },
      undefined,
      {
        data: ['g1', 'g2', 'g3'].map(id => eventRow({ id: `e-${id}`, booking_id: id, ...told })),
        error: null,
      },
    )

    const out = await attachGnetInfo([
      { id: 'g1', booking_source: 'gnet', status: 'assigned', driver_id: 'drv-1' },
      { id: 'g2', booking_source: 'gnet', status: 'completed', driver_id: 'drv-1' },
      { id: 'g3', booking_source: 'gnet', status: 'assigned', driver_id: 'drv-2' },
    ])

    expect(out.map(r => r.gnet?.partner_changes?.driverNotSeenAt)).toEqual(['2026-12-22T09:00:00Z', null, null])
    expect(out[0].gnet?.partner_changes?.priceCheck).toEqual({
      referenceAmountEur: null,
      state: 'pending',
      at: '2026-12-22T09:00:00Z',
    })
  })

  it('selects the reference figure and explicit event columns, never raw data, passengers or a star', async () => {
    wireQuery({ data: [partnerGnetRow('g1')], error: null })

    await attachGnetInfo(twoRows)

    const gnetSelect = String(selectMock.mock.calls[0][0])
    expect(gnetSelect).toContain('reference_amount_eur')
    expect(gnetSelect).toContain('reference_calc_state')
    expect(gnetSelect).not.toContain('raw_payload')
    expect(gnetSelect).not.toContain('pickup_tz')
    expect(gnetSelect).not.toContain('passenger')

    const eventsSelect = String(eventsSelectMock.mock.calls[0][0])
    for (const column of [
      'id', 'booking_id', 'kind', 'outcome', 'reason_code', 'fields', 'driver_notice', 'assignment_removed',
      'price_check', 'pickup_moved_inside_hour', 'created_at', 'reviewed_at', 'driver_seen_at', 'driver_id',
      'assignment:driver_assignments(status, released_at)',
    ]) {
      expect(eventsSelect).toContain(column)
    }
    expect(eventsSelect).not.toContain('raw_payload')
    expect(eventsSelect).not.toContain('passenger')
    expect(eventsSelect).not.toContain('*')
  })

  it.each([
    ['answers an error', () => eventsOrderMock.mockResolvedValue({ data: null, error: { code: 'PGRST200', message: 'events down' } }), 'PGRST200'],
    ['throws', () => eventsOrderMock.mockRejectedValue(new Error('events down')), 'exception'],
  ])('an events read that %s leaves partner_changes null and the rest of gnet intact', async (_name, fail, code) => {
    wireQuery({ data: [partnerGnetRow('g1')], error: null })
    fail()
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})

    const out = await attachGnetInfo([twoRows[0], twoRows[2]])

    expect(out[0].gnet?.partner_changes).toBeNull()
    expect(out[0].gnet?.partner?.name).toBe('Acme')
    expect(out[0].gnet?.mapped_vehicle_class).toBe('business')
    expect(out[0].gnet?.push?.waiting).toBe(0)
    expect('gnet' in out[1]).toBe(false)
    expect(spy.mock.calls).toEqual([[`[gnet-booking-info] partner events read failed code=${code}`]])
  })
})

describe('loadPartnerChangeSummary (Phase 99)', () => {
  const eqMock = vi.fn()
  const maybeSingleMock = vi.fn()
  const bookingSelectMock = vi.fn()
  const bookingEqMock = vi.fn()
  const bookingSingleMock = vi.fn()

  beforeEach(() => {
    vi.clearAllMocks()
    vi.restoreAllMocks()
  })

  type Answer = { data: unknown; error: { code?: string; message: string } | null }
  const OPEN_TRIP: Answer = { data: { status: 'assigned', driver_id: 'drv-1' }, error: null }

  function wireOne(gnet: Answer, events: Answer = { data: [], error: null }, booking: Answer = OPEN_TRIP) {
    wireQuery({ data: [], error: null }, undefined, events)
    maybeSingleMock.mockResolvedValue(gnet)
    eqMock.mockReturnValue({ maybeSingle: maybeSingleMock })
    selectMock.mockReturnValue({ eq: eqMock })
    bookingSingleMock.mockResolvedValue(booking)
    bookingEqMock.mockReturnValue({ maybeSingle: bookingSingleMock })
    bookingSelectMock.mockReturnValue({ eq: bookingEqMock })
    const route = fromMock.getMockImplementation()!
    fromMock.mockImplementation((table: string) => (table === 'bookings' ? { select: bookingSelectMock } : route(table)))
  }

  const failedLine = (code: string) => [`[gnet-booking-info] partner summary read failed booking=g1 code=${code}`]
  const told = { driver_notice: true, price_check: true, assignment: { status: 'accepted', released_at: null } }
  const GNET: Answer = { data: { reference_amount_eur: 96, reference_calc_state: 'done' }, error: null }

  it('reads that booking events, status, driver and reference columns and returns the summary', async () => {
    wireOne(GNET, { data: [eventRow({ id: 'e1', ...told })], error: null })

    await expect(loadPartnerChangeSummary('g1')).resolves.toMatchObject({
      changedAt: '2026-12-22T09:00:00Z',
      driverNotSeenAt: '2026-12-22T09:00:00Z',
      cancelRefusedAt: null,
      priceCheck: { referenceAmountEur: 96, state: 'done', at: '2026-12-22T09:00:00Z' },
    })

    expect(eventsInMock).toHaveBeenCalledWith('booking_id', ['g1'])
    expect(eventsOrMock).toHaveBeenCalledWith(EVENT_FILTER)
    expect(String(eventsSelectMock.mock.calls[0][0])).toContain('assignment:driver_assignments(status, released_at)')
    expect(selectMock).toHaveBeenCalledWith('reference_amount_eur, reference_calc_state')
    expect(eqMock).toHaveBeenCalledWith('booking_id', 'g1')
    expect(bookingSelectMock).toHaveBeenCalledWith('status, driver_id')
    expect(bookingEqMock).toHaveBeenCalledWith('id', 'g1')
  })

  it.each([
    ['the trip has ended', { status: 'completed', driver_id: 'drv-1' }],
    ['another driver has the trip', { status: 'assigned', driver_id: 'drv-2' }],
    ['the booking has no driver', { status: 'pending', driver_id: null }],
  ])('has no driver mark when %s', async (_name, booking) => {
    wireOne(GNET, { data: [eventRow({ id: 'e1', ...told })], error: null }, { data: booking, error: null })

    await expect(loadPartnerChangeSummary('g1')).resolves.toMatchObject({
      changedAt: '2026-12-22T09:00:00Z',
      driverNotSeenAt: null,
    })
  })

  it('returns the empty summary for a GNet booking without events', async () => {
    wireOne({ data: { reference_amount_eur: null, reference_calc_state: null }, error: null })
    await expect(loadPartnerChangeSummary('g1')).resolves.toEqual(EMPTY_SUMMARY)
  })

  const fail = (code: string): Answer => ({ data: null, error: { code, message: 'partner text' } })
  const none: Answer = { data: null, error: null }
  const empty: Answer = { data: [], error: null }

  it.each<[string, Answer, Answer, Answer, string]>([
    ['the events read fails', GNET, fail('57014'), OPEN_TRIP, 'unknown'],
    ['the gnet read fails', fail('42703'), empty, OPEN_TRIP, '42703'],
    ['the booking read fails', GNET, empty, fail('42501'), '42501'],
    ['the booking has no gnet row', none, empty, OPEN_TRIP, 'unknown'],
    ['there is no booking row', GNET, empty, none, 'unknown'],
  ])('returns null when %s and logs the booking id and a code', async (_name, gnet, events, booking, code) => {
    wireOne(gnet, events, booking)
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})

    await expect(loadPartnerChangeSummary('g1')).resolves.toBeNull()

    expect(spy.mock.calls).toContainEqual(failedLine(code))
    expect(spy.mock.calls.flat().join(' ')).not.toContain('partner text')
  })

  it('returns null when the client throws and logs the booking id only', async () => {
    fromMock.mockImplementation(() => { throw new Error('client down') })
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})

    await expect(loadPartnerChangeSummary('g1')).resolves.toBeNull()

    expect(spy.mock.calls).toContainEqual(failedLine('exception'))
    expect(spy.mock.calls.flat().join(' ')).not.toContain('client down')
  })
})

describe('loadGnetPushSummary: the log carries codes only', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.restoreAllMocks()
  })

  it('logs the booking id and the error code of the failed read', async () => {
    const failed = { data: null, error: { code: '57014', message: 'partner text' } }
    const single = { eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }
    fromMock.mockImplementation((table: string) => ({
      select: () => (table === 'gnet_status_pushes' ? { eq: async () => failed } : single),
    }))
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})

    await expect(loadGnetPushSummary('g1')).resolves.toBeNull()

    expect(spy.mock.calls).toEqual([['[gnet-booking-info] push summary read failed booking=g1 code=57014']])
  })

  it('logs exception, never the text, when the client throws', async () => {
    fromMock.mockImplementation(() => { throw new Error('partner text') })
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})

    await expect(loadGnetPushSummary('g1')).resolves.toBeNull()

    expect(spy.mock.calls).toEqual([['[gnet-booking-info] push summary failed booking=g1 code=exception']])
  })
})
