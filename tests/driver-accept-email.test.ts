import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

/**
 * Phase 87-15 (87-UAT gap 1): after the driver taps Accept the driver receives one email with the
 * order details and the permanent trip link. End to end through the real route, the real
 * lib/driver-accept-email.ts and the real lib/email.ts. Only Supabase, the email log, Resend and
 * next/server after() are mocked.
 */

const { sendStub, logEmailStub, state } = vi.hoisted(() => {
  const state = {
    // driver_assignments token lookup (route)
    lookup: null as unknown,
    // driver_assignments update (route)
    updated: null as unknown,
    // driver_assignments join read (helper)
    joinRow: null as unknown,
    joinError: null as unknown,
    // pricing_globals
    flags: null as unknown,
    joinSelects: [] as string[],
    updateCalls: 0,
    // Phase 100 (D-09): the separate drivers.is_test read of lib/gnet-test-flag-read.ts.
    driverFlag: { data: null as unknown, error: null as unknown },
    driverFlagReads: [] as string[],
  }
  return { sendStub: vi.fn(), logEmailStub: vi.fn(), state }
})

// These checks compare the letter as the builders write it. The last step, tables for mail apps (lib/email-layout.ts),
// has its own suite: tests/email-layout.test.ts.
vi.mock('@/lib/email-layout', () => ({ withEmailLayout: <T,>(client: T) => client, tableizeEmailHtml: (html: string) => html }))

vi.mock('next/server', async () => {
  const actual = await vi.importActual<typeof import('next/server')>('next/server')
  return {
    ...actual,
    after: (fn: () => unknown) => {
      try {
        void fn()
      } catch {
        /* noop */
      }
    },
  }
})

// The client's letter (Backlog 999.14) has its own suite: tests/client-chauffeur-email.test.ts.
vi.mock('@/lib/client-chauffeur-email', () => ({ sendClientChauffeurAssignedNotice: vi.fn().mockResolvedValue('skipped') }))

vi.mock('@/lib/supabase', () => ({
  createSupabaseServiceClient: () => ({
    from: (table: string) => {
      if (table === 'pricing_globals') {
        return {
          select: () => ({
            eq: () => ({
              single: () => Promise.resolve({ data: { notification_flags: state.flags }, error: null }),
            }),
          }),
        }
      }
      if (table === 'drivers') {
        return {
          select: (cols: string) => ({
            eq: () => ({
              maybeSingle: () => {
                state.driverFlagReads.push(cols)
                return Promise.resolve(state.driverFlag)
              },
            }),
          }),
        }
      }
      // driver_assignments: lookup / join read (select) and single-use update
      return {
        select: (cols: string) => {
          if (cols.includes('token_used_at')) {
            return {
              eq: () => ({ single: () => Promise.resolve({ data: state.lookup, error: null }) }),
            }
          }
          state.joinSelects.push(cols)
          return {
            eq: () => ({
              single: () => Promise.resolve({ data: state.joinRow, error: state.joinError }),
            }),
          }
        },
        update: () => {
          state.updateCalls++
          return {
            eq: () => ({
              gt: () => ({
                // token_used_at guard, then the released_at guard (98-20, WR-03)
                is: () => ({
                  is: () => ({
                    select: () => ({ single: () => Promise.resolve({ data: state.updated, error: null }) }),
                  }),
                }),
              }),
            }),
          }
        },
      }
    },
  }),
}))

vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit: vi.fn().mockResolvedValue({ allowed: true }),
  getClientIp: () => '203.0.113.7',
}))

vi.mock('@/lib/email-log', () => ({ logEmail: logEmailStub }))

// Phase 91-14: the stored stops are read through one loader; the table itself is not part of this mock.
const { loadStopsSafeMock } = vi.hoisted(() => ({ loadStopsSafeMock: vi.fn() }))
vi.mock('@/lib/booking-stops', () => ({ loadStopsSafe: loadStopsSafeMock }))

vi.mock('resend', () => ({
  Resend: function MockResend() {
    return { emails: { send: sendStub } }
  },
}))

import { POST as respondPost } from '@/app/api/driver/respond/route'
import { createHash } from 'node:crypto'
import {
  buildDriverAcceptedEmailHtml,
  sendClientReminderEmail,
  sendDriverAssignmentEmail,
  sendDriverReminderEmail,
  type DriverAcceptedEmailData,
  type DriverAssignmentEmailData,
  type ReminderEmailBooking,
} from '@/lib/email'
import goldenAssignment from './fixtures/driver-assignment-email-golden.json'
import { sendDriverAcceptedTripEmail } from '@/lib/driver-accept-email'

const assignmentId = 'a1a2a3a4-0000-4000-8000-000000000001'
const bookingId = 'b0000001-0000-4000-8000-000000000001'
const driverId = 'd0000002-0000-4000-8000-000000000002'
const acceptToken = 'a0000003-0000-4000-8000-000000000003'
const tripToken = 'f0000004-0000-4000-8000-000000000004'

function makeRequest(action: 'accepted' | 'declined' = 'accepted'): Request {
  return new Request('http://localhost/api/driver/respond', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: acceptToken, action }),
  })
}

function joinRow(overrides: Record<string, unknown> = {}, bookingOverrides: Record<string, unknown> = {}) {
  return {
    id: assignmentId,
    driver_id: driverId,
    status: 'accepted',
    trip_token: tripToken,
    bookings: {
      id: bookingId,
      booking_reference: 'PRG-20260501-ABCDEF',
      pickup_date: '2026-05-01',
      pickup_time: '10:00',
      origin_address: 'Prague Airport, Terminal 2',
      destination_address: 'Hotel Alcron, Stepanska 40',
      client_first_name: 'Jan',
      client_last_name: 'Novak',
      client_phone: '+420123456789',
      vehicle_class: 'business',
      passengers: 2,
      luggage: 3,
      flight_number: 'OK123',
      special_requests: 'Child seat please',
      driver_price_czk: 2000,
      status: 'assigned',
      driver_id: driverId,
      ...bookingOverrides,
    },
    drivers: { name: 'Petr Driver', email: 'petr@example.com' },
    ...overrides,
  }
}

async function flush() {
  await new Promise((r) => setTimeout(r, 20))
}

/** POST accepted, assert the answer is the unchanged 200 { ok: true } (so a 429 can never fake a pass), then let after() settle. */
async function accept() {
  const res = await respondPost(makeRequest('accepted'))
  expect(res.status).toBe(200)
  expect(await res.json()).toEqual({ ok: true })
  await flush()
}

const savedSiteUrl = process.env.NEXT_PUBLIC_SITE_URL
const savedKey = process.env.RESEND_API_KEY

beforeEach(() => {
  vi.clearAllMocks()
  process.env.RESEND_API_KEY = 're_dummy_key'
  delete process.env.NEXT_PUBLIC_SITE_URL
  state.lookup = {
    id: assignmentId,
    booking_id: bookingId,
    driver_id: driverId,
    status: 'pending',
    token_used_at: null,
    released_at: null,
    token_expires_at: new Date(Date.now() + 48 * 60 * 60 * 1000).toISOString(),
  }
  state.updated = { id: assignmentId, status: 'accepted', token_used_at: new Date().toISOString() }
  state.joinRow = joinRow()
  state.joinError = null
  state.flags = null
  state.joinSelects = []
  state.updateCalls = 0
  state.driverFlag = { data: { is_test: false }, error: null }
  state.driverFlagReads = []
  logEmailStub.mockResolvedValue(true)
  sendStub.mockResolvedValue({ data: { id: 'em_1' }, error: null })
  loadStopsSafeMock.mockResolvedValue([])
})

afterEach(() => {
  if (savedSiteUrl === undefined) delete process.env.NEXT_PUBLIC_SITE_URL
  else process.env.NEXT_PUBLIC_SITE_URL = savedSiteUrl
  if (savedKey === undefined) delete process.env.RESEND_API_KEY
  else process.env.RESEND_API_KEY = savedKey
})

describe('87-15 tracer: accept -> one email with the order details and the trip link', () => {
  it('answers 200 { ok: true } and sends exactly one email to the driver', async () => {
    const res = await respondPost(makeRequest('accepted'))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true })

    await flush()
    expect(sendStub).toHaveBeenCalledTimes(1)
    const arg = sendStub.mock.calls[0][0]
    expect(arg.to).toEqual(['petr@example.com'])
    expect(arg.from).toBe('PRESTIGO Bookings <bookings@rideprestigo.com>')
    expect(arg.replyTo).toBeUndefined()
    expect(arg.subject.startsWith('Trip confirmed: PRG-20260501-ABCDEF')).toBe(true)
    expect(arg.html).toContain('PRG-20260501-ABCDEF')
    expect(arg.html).toContain('Prague Airport, Terminal 2')
    expect(arg.html).toContain('Hotel Alcron, Stepanska 40')
    // D-06 (96-05): the client's name, phone, notes, counts and flight never reach the driver.
    expectNoClientData(arg.html as string, arg.subject as string)
    expect(arg.html).not.toContain('Jan')
    expect(arg.html).not.toContain('Novak')
    expect(arg.html).not.toContain('+420123456789')
    expect(arg.html).toContain(APP_LINE)
    expect(arg.html).toContain(`href="https://rideprestigo.com/driver/trip/${tripToken}"`)
  })

  it('logs the dedupe key driver_accepted:<assignmentId> once, before the Resend call', async () => {
    const order: string[] = []
    logEmailStub.mockImplementation(async () => {
      order.push('log')
      return true
    })
    sendStub.mockImplementation(async () => {
      order.push('send')
      return { data: { id: 'x' }, error: null }
    })
    await accept()
    expect(logEmailStub).toHaveBeenCalledTimes(1)
    expect(logEmailStub).toHaveBeenCalledWith({
      bookingId: null,
      emailType: `driver_accepted:${assignmentId}`,
      recipient: 'petr@example.com',
    })
    expect(order).toEqual(['log', 'send'])
  })

  it('does not make the 200 answer wait for the send (it runs inside after())', async () => {
    let release: () => void = () => {}
    sendStub.mockImplementation(
      () => new Promise((resolve) => { release = () => resolve({ data: { id: 'x' }, error: null }) }),
    )
    const res = await respondPost(makeRequest('accepted'))
    expect(res.status).toBe(200)
    // The send is still pending when the response is already returned.
    await flush()
    release()
    await flush()
    expect(sendStub).toHaveBeenCalledTimes(1)
  })

  it('NEXT_PUBLIC_SITE_URL with a trailing slash and whitespace still yields exactly one slash', async () => {
    process.env.NEXT_PUBLIC_SITE_URL = 'https://rideprestigo.com/ \n'
    await accept()
    const html: string = sendStub.mock.calls[0][0].html
    expect(html).toContain(`href="https://rideprestigo.com/driver/trip/${tripToken}"`)
    expect(html).not.toContain('com//driver')
  })

  it('never selects the client price columns (D-06)', async () => {
    await accept()
    expect(state.joinSelects).toHaveLength(1)
    expect(state.joinSelects[0]).not.toMatch(/amount_(eur|czk)/)
    expect(state.joinSelects[0]).toContain('driver_price_czk')
  })

  it('never selects a client contact or note column (D-06, 96-05)', async () => {
    await accept()
    expect(state.joinSelects).toHaveLength(1)
    expect(state.joinSelects[0]).not.toMatch(
      /client_first_name|client_last_name|client_phone|client_email|passengers|luggage|flight_number|special_requests/,
    )
  })

  it('a hostile client on the booking row never reaches the accepted email', async () => {
    state.joinRow = joinRow(
      {},
      { client_first_name: HOSTILE.first, client_last_name: HOSTILE.last, client_phone: HOSTILE.phone, special_requests: HOSTILE.notes },
    )
    await accept()
    const arg = sendStub.mock.calls[0][0]
    expectNoClientData(arg.html as string, arg.subject as string)
  })
})

describe('87-15 guards', () => {
  it('notification_flags { driver_assigned: false } -> no logEmail, no send', async () => {
    state.flags = { driver_assigned: false }
    await accept()
    expect(logEmailStub).not.toHaveBeenCalled()
    expect(sendStub).not.toHaveBeenCalled()
  })

  it('notification_flags null or a missing key -> sends', async () => {
    state.flags = null
    await accept()
    expect(sendStub).toHaveBeenCalledTimes(1)

    sendStub.mockClear()
    state.flags = { client_confirmed: true }
    await accept()
    expect(sendStub).toHaveBeenCalledTimes(1)
  })

  it('Resend error -> one send attempt, logged as send_failed, never as sent', async () => {
    sendStub.mockResolvedValue({ data: null, error: { message: 'boom' } })
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
    await accept()
    expect(sendStub).toHaveBeenCalledTimes(1)
    const errs = errSpy.mock.calls.map((c) => c.join(' '))
    expect(errs.some((l) => l.includes(`assignment=${assignmentId} outcome=send_failed`))).toBe(true)
    expect(logSpy.mock.calls.map((c) => c.join(' ')).some((l) => l.includes('outcome=sent'))).toBe(false)
    errSpy.mockRestore()
    logSpy.mockRestore()
  })

  it('logEmail returns false (dedupe window) -> no send', async () => {
    logEmailStub.mockResolvedValue(false)
    await accept()
    expect(logEmailStub).toHaveBeenCalledTimes(1)
    expect(sendStub).not.toHaveBeenCalled()
  })

  it('booking reassigned to another driver -> no send', async () => {
    state.joinRow = joinRow({}, { driver_id: 'd0000099-0000-4000-8000-000000000099' })
    await accept()
    expect(sendStub).not.toHaveBeenCalled()
  })

  it('booking has no driver -> no send', async () => {
    state.joinRow = joinRow({}, { driver_id: null })
    await accept()
    expect(sendStub).not.toHaveBeenCalled()
  })

  it('assignment status declined -> no send', async () => {
    state.joinRow = joinRow({ status: 'declined' })
    await accept()
    expect(sendStub).not.toHaveBeenCalled()
  })

  it.each(['completed', 'cancelled', 'no_show'])('booking status %s -> no send', async (status) => {
    state.joinRow = joinRow({}, { status })
    await accept()
    expect(logEmailStub).not.toHaveBeenCalled()
    expect(sendStub).not.toHaveBeenCalled()
  })

  it.each([null, ''])('driver email %j -> no send', async (email) => {
    state.joinRow = joinRow({ drivers: { name: 'Petr Driver', email } })
    await accept()
    expect(sendStub).not.toHaveBeenCalled()
  })

  it('trip_token missing -> no send', async () => {
    state.joinRow = joinRow({ trip_token: null })
    await accept()
    expect(sendStub).not.toHaveBeenCalled()
  })

  it('join read error or no row -> no send, one console.error with the assignment id and no token', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    state.joinRow = null
    state.joinError = { message: 'boom' }
    const res = await respondPost(makeRequest('accepted'))
    await flush()
    expect(res.status).toBe(200)
    expect(sendStub).not.toHaveBeenCalled()
    expect(errSpy).toHaveBeenCalledTimes(1)
    const line = String(errSpy.mock.calls[0].join(' '))
    expect(line).toContain(assignmentId)
    expect(line).not.toContain(tripToken)
    expect(line).not.toContain(acceptToken)
    errSpy.mockRestore()
  })

  it('Resend send rejects -> the route still answers 200 { ok: true } and nothing throws', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    sendStub.mockRejectedValue(new Error('resend down'))
    const res = await respondPost(makeRequest('accepted'))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true })
    await flush()
    expect(sendStub).toHaveBeenCalledTimes(1)
    errSpy.mockRestore()
  })

  it('a released row (vehicle switch-off, D-05) answers 400 invalid_token, no update and no accepted-trip email (98-20, WR-03)', async () => {
    state.lookup = {
      ...(state.lookup as Record<string, unknown>),
      status: 'declined',
      released_at: '2026-12-20T10:00:00.000Z',
    }
    for (const action of ['accepted', 'declined'] as const) {
      const res = await respondPost(makeRequest(action))
      expect(res.status).toBe(400)
      expect(await res.json()).toEqual({ error: 'invalid_token' })
    }
    await flush()
    expect(sendStub).not.toHaveBeenCalled()
    expect(logEmailStub).not.toHaveBeenCalled()
    expect(state.updateCalls).toBe(0)
  })

  it('declined sends no accept email', async () => {
    state.updated = { id: assignmentId, status: 'declined', token_used_at: new Date().toISOString() }
    const res = await respondPost(makeRequest('declined'))
    expect(res.status).toBe(200)
    await flush()
    expect(logEmailStub).not.toHaveBeenCalled()
  })

  it('outcome logs carry the assignment id and a code, never the token, name, email or phone', async () => {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
    await accept()
    const lines = logSpy.mock.calls.map((c) => c.join(' ')).filter((l) => l.includes('[driver-accept]'))
    expect(lines.length).toBeGreaterThan(0)
    for (const l of lines) {
      expect(l).toContain(assignmentId)
      expect(l).not.toContain(tripToken)
      expect(l).not.toContain('petr@example.com')
      expect(l).not.toContain('Novak')
      expect(l).not.toContain('+420')
    }
    logSpy.mockRestore()
  })
})

// ─── Phase 100 (D-09): a test booking e-mails only a test driver ────────────

describe('100-11 accept email on a test booking', () => {
  it('real driver: not sent, reported as skipped, the acceptance stays, one code-only log line', async () => {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
    state.joinRow = joinRow({}, { is_test: true })
    await accept()
    expect(state.updateCalls).toBe(1)
    expect(sendStub).not.toHaveBeenCalled()
    // A notice that was never sent leaves no e-mail log row.
    expect(logEmailStub).not.toHaveBeenCalled()
    expect(logSpy.mock.calls).toEqual([
      [`[driver-accept] assignment=${assignmentId} booking=${bookingId} outcome=test_booking_real_driver`],
    ])
    await expect(sendDriverAcceptedTripEmail(assignmentId)).resolves.toBe('skipped')
    logSpy.mockRestore()
  })

  it('test driver: sent as before (D-08)', async () => {
    state.joinRow = joinRow({}, { is_test: true })
    state.driverFlag = { data: { is_test: true }, error: null }
    await expect(sendDriverAcceptedTripEmail(assignmentId)).resolves.toBe('sent')
    expect(sendStub).toHaveBeenCalledTimes(1)
    expect(sendStub.mock.calls[0][0].to).toEqual(['petr@example.com'])
  })

  it('real booking, real driver: sent, the driver flag is not read and never rides in the join', async () => {
    state.joinRow = joinRow({}, { is_test: false })
    await accept()
    expect(sendStub).toHaveBeenCalledTimes(1)
    expect(state.driverFlagReads).toEqual([])
    expect(state.joinSelects[0]).toContain('is_test')
    expect(state.joinSelects[0]).toContain('drivers(name, email)')
  })

  it('the driver flag cannot be read: sent', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    state.joinRow = joinRow({}, { is_test: true })
    state.driverFlag = { data: null, error: { code: '42703' } }
    await accept()
    expect(sendStub).toHaveBeenCalledTimes(1)
    expect(state.driverFlagReads).toEqual(['is_test'])
    errSpy.mockRestore()
  })
})

// ─── Task 3: shared detail rows ─────────────────────────────────────────────

const BASE_ASSIGNMENT: DriverAssignmentEmailData = {
  driverName: 'Petr',
  driverEmail: 'petr@example.com',
  bookingReference: 'PRG-20260415-ABCDEF',
  pickupDate: '2026-04-15',
  pickupTime: '14:00',
  originAddress: 'Prague Airport',
  destinationAddress: 'Hotel Alcron',
  driverPriceCzk: 2000,
  acceptUrl: 'https://rideprestigo.com/driver/response?token=a',
  declineUrl: 'https://rideprestigo.com/driver/response?token=d',
  tripUrl: 'https://rideprestigo.com/driver/trip/t',
}

const APP_LINE = 'Passenger details are in the app. Phone numbers appear one hour before pickup.'

// Plan 96-05 (D-06, RECV-04): no client data in any driver email. These tokens are the hostile client values used below.
const HOSTILE = {
  first: 'Zed',
  last: '<b>Hostile</b>',
  phone: '+420 999 111',
  notes: 'Gate 4',
}
const CLIENT_ROW_LABELS = ['Passenger', 'Passengers', 'Passenger Phone', 'Luggage', 'Flight', 'Notes']

function expectNoClientData(html: string, subject?: string) {
  for (const needle of [HOSTILE.first, 'Hostile', HOSTILE.phone, HOSTILE.notes, 'OK123', 'Child seat']) {
    expect(html).not.toContain(needle)
    if (subject !== undefined) expect(subject).not.toContain(needle)
  }
  for (const label of CLIENT_ROW_LABELS) {
    expect(html).not.toContain(`>${label}</td>`)
  }
  expect(html).not.toMatch(/>\s*PASSENGER\s*</)
}

describe('96-05 assignment email carries date, route and fee only (golden HTML)', () => {
  // The fixture was regenerated for plan 96-05: only the Passenger and Passenger Phone rows are gone and the app line is added.
  async function assignmentHtml(overrides: Partial<DriverAssignmentEmailData>): Promise<string> {
    sendStub.mockClear()
    await sendDriverAssignmentEmail({ ...BASE_ASSIGNMENT, ...overrides })
    return sendStub.mock.calls[0][0].html as string
  }

  it('fee', async () => {
    expect(await assignmentHtml({})).toBe(goldenAssignment.full)
  })
  it('no fee', async () => {
    expect(await assignmentHtml({ driverPriceCzk: null })).toBe(goldenAssignment.bare)
  })

  it('a hostile client in the booking never reaches the html or the subject (extra runtime fields are ignored)', async () => {
    sendStub.mockClear()
    await sendDriverAssignmentEmail({
      ...BASE_ASSIGNMENT,
      // Simulates a caller that still passes the removed fields: they must not render.
      ...({
        passengerFirstName: HOSTILE.first,
        passengerLastName: HOSTILE.last,
        passengerPhone: HOSTILE.phone,
        specialRequests: HOSTILE.notes,
      } as object),
    })
    const arg = sendStub.mock.calls[0][0]
    expectNoClientData(arg.html as string, arg.subject as string)
    expect(arg.subject).toBe('Trip assignment: PRG-20260415-ABCDEF - 15 April 2026 at 14:00')
  })

  it('keeps the reference, date, time, pickup, drop-off and fee and adds the app line once', async () => {
    const html = await assignmentHtml({})
    expect(html).toContain('PRG-20260415-ABCDEF')
    expect(html).toContain('15 April 2026 at 14:00')
    expect(html).toContain('>From</td>')
    expect(html).toContain('Prague Airport')
    expect(html).toContain('>To</td>')
    expect(html).toContain('Hotel Alcron')
    expect(html).toContain('>Your Fee</td>')
    expect(html.split(APP_LINE)).toHaveLength(2)
  })

  it('a hostile address still renders as escaped text', async () => {
    const html = await assignmentHtml({ originAddress: '<script>1</script>' })
    expect(html).toContain('&lt;script&gt;1&lt;/script&gt;')
    expect(html).not.toContain('<script>1</script>')
  })
})

const FULL_ACCEPT: DriverAcceptedEmailData = {
  driverName: 'Petr Driver',
  driverEmail: 'petr@example.com',
  bookingReference: 'PRG-20260501-ABCDEF',
  pickupDate: '2026-05-01',
  pickupTime: '10:00',
  originAddress: 'Prague Airport, Terminal 2',
  destinationAddress: 'Hotel Alcron',
  vehicleClass: 'business_van',
  driverPriceCzk: 2000,
  tripUrl: 'https://rideprestigo.com/driver/trip/tok',
}

const MINIMAL_ACCEPT: DriverAcceptedEmailData = {
  ...FULL_ACCEPT,
  destinationAddress: null,
  vehicleClass: null,
  driverPriceCzk: null,
}

/** The removed client fields, as a caller that still passes them would (they must never render). */
const LEGACY_CLIENT_FIELDS = {
  passengerFirstName: HOSTILE.first,
  passengerLastName: HOSTILE.last,
  passengerPhone: HOSTILE.phone,
  passengers: 3,
  luggage: 2,
  flightNumber: 'OK123',
  specialRequests: HOSTILE.notes,
} as object

const ANY_ENTITY = /&(?:#\d+|[A-Za-z][A-Za-z0-9]*);/g

describe('87-15 accept email content', () => {
  it('shows the date, route, vehicle, fee and the OPEN TRIP anchor, and none of the client data or assignment-only text', () => {
    const html = buildDriverAcceptedEmailHtml(FULL_ACCEPT)
    expect(html).toContain('PRG-20260501-ABCDEF')
    expect(html).toContain('1 May 2026 at 10:00')
    for (const label of ['From', 'To', 'Vehicle', 'Your Fee']) {
      expect(html).toContain(`>${label}</td>`)
    }
    for (const label of CLIENT_ROW_LABELS) {
      expect(html).not.toContain(`>${label}</td>`)
    }
    expect(html).toContain('Prague Airport, Terminal 2')
    expect(html).toContain('Hotel Alcron')
    expect(html).toContain('Business Van')
    for (const gone of ['Jan', 'Novak', '+420123456789', 'OK123', 'Child seat please']) {
      expect(html).not.toContain(gone)
    }
    expect(html).toContain(APP_LINE)
    expect(html).toContain('href="https://rideprestigo.com/driver/trip/tok"')
    expect(html).toContain('OPEN TRIP')
    for (const gone of ['ACCEPT TRIP', 'DECLINE TRIP', '48 hours']) {
      expect(html).not.toContain(gone)
    }
  })

  it('the Your Fee text equals the assignment email fee text', async () => {
    const feeCell = (h: string) => /Your Fee<\/td>\s*<td[^>]*>([^<]*)<\/td>/.exec(h)?.[1]
    sendStub.mockClear()
    await sendDriverAssignmentEmail(BASE_ASSIGNMENT)
    const assignmentFee = feeCell(sendStub.mock.calls[0][0].html as string)
    const acceptFee = feeCell(buildDriverAcceptedEmailHtml({ ...FULL_ACCEPT, driverPriceCzk: 2000 }))
    expect(assignmentFee).toBeTruthy()
    expect(acceptFee).toBe(assignmentFee)
  })

  it('omits the optional rows when their values are null and renders a null destination as "As directed"', () => {
    const html = buildDriverAcceptedEmailHtml(MINIMAL_ACCEPT)
    for (const label of ['Vehicle', 'Your Fee']) {
      expect(html).not.toContain(`>${label}</td>`)
    }
    expect(html).toContain('As directed')
  })

  it('escapes the values that remain, and a hostile client name never renders', () => {
    const html = buildDriverAcceptedEmailHtml({
      ...FULL_ACCEPT,
      ...LEGACY_CLIENT_FIELDS,
      originAddress: '<b>&"x',
    })
    expect(html).toContain('&lt;b&gt;&amp;&quot;x')
    expect(html).not.toContain('<b>&"x')
    expectNoClientData(html)
  })

  it('uses no HTML entity other than &amp; &lt; &gt; &quot; &#39;', () => {
    const html = buildDriverAcceptedEmailHtml({
      ...FULL_ACCEPT,
      originAddress: "O'Neil & <Sons> \"hi\"",
    })
    const allowed = new Set(['&amp;', '&lt;', '&gt;', '&quot;', '&#39;'])
    const entities = html.match(ANY_ENTITY) ?? []
    expect(entities.length).toBeGreaterThan(0)
    expect(entities.filter((e) => !allowed.has(e))).toEqual([])
    expect(buildDriverAcceptedEmailHtml(MINIMAL_ACCEPT).match(ANY_ENTITY) ?? []).toEqual([])
  })

  it('never contains a client price label', () => {
    const html = buildDriverAcceptedEmailHtml(FULL_ACCEPT)
    expect(html).not.toMatch(/Total|Amount|Price Paid/i)
  })
})

// ─── Phase 91-14: landing, pickup and stops (STOP-04, STOP-05) ───────────────

const STORED_STOP = {
  position: 1,
  address: 'Karlovy Vary',
  lat: 50.23,
  lng: 12.87,
  waitMinutes: 45,
  freeMinutes: 15,
  blocks: 2,
  feePerBlockEur: 12,
  feeEur: 24,
}

describe('91-14 driver emails show landing, pickup and the stops', () => {
  it('accept: the join selects the landing columns and the email shows landing, pickup and the stop with its wait, no waiting amount', async () => {
    state.joinRow = joinRow({}, { landing_date: '2026-05-01', landing_time: '09:30', pickup_offset_min: 30 })
    loadStopsSafeMock.mockResolvedValue([STORED_STOP])
    await accept()
    expect(state.joinSelects[0]).toContain('landing_time')
    expect(loadStopsSafeMock).toHaveBeenCalledWith(bookingId)
    const html: string = sendStub.mock.calls[0][0].html
    expect(html).toContain('>Landing</td>')
    expect(html).toContain('09:30')
    expect(html).toContain('>Pickup</td>')
    expect(html).toContain('10:00')
    expect(html).toContain('>Stop 1</td>')
    expect(html).toContain('Karlovy Vary (wait 45 min)')
    expect(html).not.toContain('Waiting at stops')
    expect(html).not.toContain('€24')
  })

  it('accept: a stops read that fails still sends the email without stop rows', async () => {
    loadStopsSafeMock.mockRejectedValue(new Error('boom'))
    await accept()
    expect(sendStub).toHaveBeenCalledTimes(1)
    expect(sendStub.mock.calls[0][0].html).not.toContain('>Stop 1</td>')
  })

  it('assignment: bookingId, landing and one stop add the rows to TRIP DETAILS, still no amount', async () => {
    loadStopsSafeMock.mockResolvedValue([STORED_STOP])
    sendStub.mockClear()
    await sendDriverAssignmentEmail({
      ...BASE_ASSIGNMENT,
      bookingId,
      landingDate: '2026-04-15',
      landingTime: '13:30',
      pickupOffsetMin: 30,
    })
    const html: string = sendStub.mock.calls[0][0].html
    expect(html).toContain('>Landing</td>')
    expect(html).toContain('13:30')
    expect(html).toContain('>Stop 1</td>')
    expect(html).toContain('wait 45 min')
    expect(html).not.toContain('Waiting at stops')
    expect(html).not.toContain('€24')
  })

  it('assignment with a bookingId but no stops and no landing is still the golden HTML', async () => {
    sendStub.mockClear()
    await sendDriverAssignmentEmail({ ...BASE_ASSIGNMENT, bookingId })
    expect(sendStub.mock.calls[0][0].html).toBe(goldenAssignment.full)
  })
})

// ─── Plan 96-05: driver reminders (24 h, 2 h) and the client reminder that stays as it was ───────────────

const REMINDER_BOOKING: ReminderEmailBooking = {
  booking_reference: 'PRG-1',
  pickup_date: '2026-04-15',
  pickup_time: '14:00',
  origin_address: 'Prague Airport',
  destination_address: 'Hotel Alcron',
  vehicle_class: 'business',
  client_email: 'c@example.com',
  driver_name: 'Petr',
  driver_email: 'p@example.com',
  vehicle_label: 'E-Class 1AB',
}

describe('96-05 driver reminder emails carry no client data', () => {
  it.each(['24h', '2h'] as const)('%s: no PASSENGER section, name, phone or notes, and the app line is present', async (horizon) => {
    sendStub.mockClear()
    await sendDriverReminderEmail(
      {
        ...REMINDER_BOOKING,
        // A caller that still passes the removed fields: they must not render.
        ...({ client_first_name: HOSTILE.first, client_last_name: HOSTILE.last, client_phone: HOSTILE.phone } as object),
      },
      horizon,
    )
    const arg = sendStub.mock.calls[0][0]
    const html = arg.html as string
    expectNoClientData(html, arg.subject as string)
    expect(html).not.toContain('PASSENGER')
    expect(html).not.toContain('Not provided')
    // 96 D-06 / Phase 98: a vehicle label handed to the driver reminder is never printed.
    expect(html).not.toContain('E-Class 1AB')
    expect(html).toContain(APP_LINE)
    expect(html).toContain('PRG-1')
    expect(html).toContain('15 April 2026 at 14:00')
    expect(html).toContain('Prague Airport')
    expect(html).toContain('Hotel Alcron')
    expect(arg.subject).toBe('Trip reminder — PRG-1')
  })

  it('a hostile address is escaped in the reminder', async () => {
    sendStub.mockClear()
    await sendDriverReminderEmail({ ...REMINDER_BOOKING, origin_address: '<script>1</script>' }, '24h')
    const html = sendStub.mock.calls[0][0].html as string
    expect(html).toContain('&lt;script&gt;1&lt;/script&gt;')
    expect(html).not.toContain('<script>1</script>')
  })

  // SHA-256 of the client reminder HTML captured before plan 96-05: only the driver reminder loses the passenger block.
  it.each([
    ['24h', '6c7f80c9d216764cef9fce47fc9beeb5529073bdf61005e25be9f1671e436686'],
    ['2h', '6f2191e7bbbddac7b868f454c559b44bfe25d82b181488b021b34ff55039f04e'],
  ] as const)('the client %s reminder is byte-identical to before this change', async (horizon, sha) => {
    sendStub.mockClear()
    await sendClientReminderEmail(REMINDER_BOOKING, horizon)
    const html = sendStub.mock.calls[0][0].html as string
    expect(createHash('sha256').update(html).digest('hex')).toBe(sha)
    expect(html).not.toContain(APP_LINE)
  })
})
