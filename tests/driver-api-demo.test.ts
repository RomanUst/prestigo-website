// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createFakeDriverCabinetDb, type FakeDriverCabinetDb, type Row } from './helpers/fake-driver-cabinet-db'
import { expectApiHeaders, failingReads } from './helpers/driver-api-answers'

// Phase 104 plan 104-11 (API-08; O-2, O-3): the sign-in of the store reviewers. A fixed address and an 8-digit code
// open the one demo driver and nothing else, only while both server settings are there and the office has not disabled
// him. The three demo rides stay fresh, and a whole trip on them reaches nobody outside.
//
// The routes and the modules behind them are the real ones (status service, offer, step and no-show rules, accept
// letter, client notice, completion event). Doubled is only what is outside: the database, the limiter's store, every
// mail sender, the email log, the outbox, the payment modules, the GNet push, the reminder queue and fetch.
//
// The address and the code of this file are invented and built from pieces. No line that is printed while these tests
// run may hold either of them: every test checks that after itself.

const h = vi.hoisted(() => ({
  client: null as unknown,
  checkRateLimit: vi.fn(),
  realCheckRateLimit: null as unknown as (key: string, id: string, options?: { failClosed?: boolean }) => Promise<{
    allowed: boolean
  }>,
  /** Every function of lib/email whose name starts with 'send', by name. */
  mails: {} as Record<string, ReturnType<typeof vi.fn>>,
  after: [] as Array<Promise<unknown>>,
  logEmail: vi.fn(),
  enqueue: vi.fn(),
  dispatch: vi.fn(),
  gnetPush: vi.fn(),
  reminder: vi.fn(),
  fetch: vi.fn(),
  /** Everything that could ask for money, move it or write to a payer or the office about it. */
  money: {
    paymentEmail: vi.fn(),
    operatorAlert: vi.fn(),
    stripe: vi.fn(),
    deactivateLink: vi.fn(),
    settleCash: vi.fn(),
    openFeeCase: vi.fn(),
    transition: vi.fn(),
    ledger: vi.fn(),
  },
}))

vi.mock('@/lib/supabase', () => ({ createSupabaseServiceClient: () => h.client }))
vi.mock('@/lib/rate-limit', async (importOriginal) => {
  h.realCheckRateLimit = (await importOriginal<typeof import('@/lib/rate-limit')>()).checkRateLimit
  return { checkRateLimit: h.checkRateLimit, getClientIp: () => '203.0.113.7' }
})
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => undefined }) }))
vi.mock('next/server', async () => {
  const actual = await vi.importActual<typeof import('next/server')>('next/server')
  return { ...actual, after: (fn: () => unknown) => void h.after.push(Promise.resolve(fn())) }
})
vi.mock('@/lib/email-log', () => ({ logEmail: h.logEmail }))
vi.mock('@/lib/outbox', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/outbox')>()),
  enqueueOutboxEvent: h.enqueue,
  dispatchAfterResponse: h.dispatch,
}))
vi.mock('@/lib/gnet-push', () => ({ pushGnetForTransition: h.gnetPush }))
vi.mock('@/lib/qstash', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/qstash')>()),
  scheduleQStashReminder: h.reminder,
}))
vi.mock('@/lib/payments/emails/send', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/payments/emails/send')>()),
  sendPaymentEmail: h.money.paymentEmail,
}))
vi.mock('@/lib/payments/alerts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/payments/alerts')>()),
  sendPaymentOperatorAlert: h.money.operatorAlert,
}))
vi.mock('@/lib/payments/stripe', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/payments/stripe')>()),
  getPaymentsStripe: h.money.stripe,
}))
vi.mock('@/lib/stripe-payment-links', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/stripe-payment-links')>()),
  deactivateBookingPaymentLink: h.money.deactivateLink,
}))
vi.mock('@/lib/payments/cash', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/payments/cash')>()),
  settleCash: h.money.settleCash,
}))
vi.mock('@/lib/payments/fee', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/payments/fee')>()),
  openFeeCase: h.money.openFeeCase,
}))
vi.mock('@/lib/payments/state', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/payments/state')>()),
  applyTransition: h.money.transition,
  appendPaymentEvent: h.money.ledger,
}))
vi.mock('@/lib/email', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/email')>()
  const doubled: Record<string, unknown> = { ...actual }
  for (const name of Object.keys(actual)) {
    if (!name.startsWith('send')) continue
    h.mails[name] = vi.fn()
    doubled[name] = h.mails[name]
  }
  return doubled
})
vi.mock('@/lib/supabase/server', () => ({
  getAdminUser: vi.fn(async () => ({ user: { id: 'admin-1' }, error: null })),
}))

import { POST as requestCode } from '@/app/api/driver/v1/auth/request-code/route'
import { POST as verify } from '@/app/api/driver/v1/auth/verify/route'
import { GET as getOffers } from '@/app/api/driver/v1/offers/route'
import { GET as getRides } from '@/app/api/driver/v1/rides/route'
import { GET as getMe } from '@/app/api/driver/v1/me/route'
import { GET as getTrip } from '@/app/api/driver/v1/trips/[assignmentId]/route'
import { POST as postAction } from '@/app/api/driver/v1/trips/[assignmentId]/actions/route'
import { POST as postPosition } from '@/app/api/driver/v1/trips/[assignmentId]/position/route'
import { POST as postRespond } from '@/app/api/driver/v1/offers/[assignmentId]/respond/route'
import { POST as webVerify } from '@/app/api/driver/cabinet/verify/route'
import { POST as adminCabinet } from '@/app/api/admin/drivers/[id]/cabinet/route'
import { demoCredentials, isDemoAddress, verifyDemoCode } from '@/lib/driver-api/demo'
import { hashLoginCode, sha256Hex } from '@/lib/driver-cabinet/auth'
import { findAppSession } from '@/lib/driver-api/auth'
import {
  offersResponseSchema,
  ridesPastResponseSchema,
  ridesUpcomingResponseSchema,
  tripResponseSchema,
  verifyCodeResponseSchema,
} from '@/shared/driver-api'

const DEMO_EMAIL = ['store.review', 'example.org'].join('@')
const DEMO_CODE = ['7302', '9514'].join('')
const OTHER_CODE = ['1111', '2222'].join('')
/** The demo address as a reviewer may type it. */
const TYPED_EMAIL = `  ${DEMO_EMAIL.replace('store', 'Store').replace('example', 'EXAMPLE')} `

const DEMO_DRIVER = 'de300000-0000-4000-8000-0000000000d1'
const REAL_DRIVER = 'a0000002-0000-4000-8000-000000000002'
const REAL_EMAIL = 'ana@example.com'
const PENDING_CODE_ID = 'e0000000-0000-4000-8000-000000000001'
const PENDING_CODE = '445566'

let db: FakeDriverCabinetDb
let printed: string[]

function demoDriver(patch: Row = {}): Row {
  return {
    id: DEMO_DRIVER,
    name: 'Demo Driver',
    email: DEMO_EMAIL,
    cabinet_enabled: true,
    is_test: true,
    is_demo: true,
    ...patch,
  }
}

function seed(world: { demo?: Row | null; codes?: Row[] } = {}) {
  db = createFakeDriverCabinetDb({
    drivers: [
      ...(world.demo === null ? [] : [demoDriver(world.demo)]),
      { id: REAL_DRIVER, name: 'Ana', email: REAL_EMAIL, cabinet_enabled: true, is_test: false },
    ],
    driver_login_codes: world.codes ?? [],
  })
  h.client = db.client
}

/** An emailed code that is still waiting, for the given driver. */
function pendingCode(driverId: string): Row {
  return {
    id: PENDING_CODE_ID,
    driver_id: driverId,
    code_hash: hashLoginCode(PENDING_CODE_ID, PENDING_CODE),
    expires_at: new Date(Date.now() + 10 * 60_000).toISOString(),
  }
}

function setting(email: string | undefined, code: string | undefined) {
  vi.stubEnv('DRIVER_DEMO_EMAIL', email)
  vi.stubEnv('DRIVER_DEMO_CODE', code)
}

function post(path: string, body: unknown, headers: Record<string, string> = {}): Request {
  return new Request(`http://localhost${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  })
}

const reqCode = (email: string) => requestCode(post('/api/driver/v1/auth/request-code', { email }))
const reqVerify = (email: string, code: string) => verify(post('/api/driver/v1/auth/verify', { email, code }))
const reqOffers = (token: string) =>
  getOffers(new Request('http://localhost/api/driver/v1/offers', { headers: { Authorization: `Bearer ${token}` } }))

async function demoSignIn(email = DEMO_EMAIL): Promise<string> {
  const res = await reqVerify(email, DEMO_CODE)
  expect(res.status).toBe(200)
  return verifyCodeResponseSchema.parse(await res.json()).token
}

async function answer(res: Response): Promise<{ status: number; text: string }> {
  return { status: res.status, text: await res.text() }
}

const WRONG = { status: 400, text: JSON.stringify({ error: 'wrong_code' }) }
const codeChecks = () => db.calls.filter((c) => c.op === 'rpc' && c.table === 'consume_driver_login_code').length
const limitCalls = () => h.checkRateLimit.mock.calls as Array<[string, string, { failClosed?: boolean }?]>
const sentMails = () => Object.entries(h.mails).filter(([, fn]) => fn.mock.calls.length > 0).map(([name]) => name)

beforeEach(() => {
  printed = []
  for (const level of ['log', 'info', 'warn', 'error', 'debug'] as const) {
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
      printed.push(args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' '))
    })
  }
  h.checkRateLimit.mockReset()
  h.checkRateLimit.mockResolvedValue({ allowed: true })
  h.after = []
  for (const fn of [
    ...Object.values(h.mails),
    ...Object.values(h.money),
    h.logEmail,
    h.enqueue,
    h.dispatch,
    h.gnetPush,
    h.reminder,
    h.fetch,
  ]) {
    fn.mockReset()
    fn.mockResolvedValue(true)
  }
  vi.stubGlobal('fetch', h.fetch)
  vi.stubEnv('UPSTASH_REDIS_REST_URL', '')
  vi.stubEnv('UPSTASH_REDIS_REST_TOKEN', '')
  setting(DEMO_EMAIL, DEMO_CODE)
  seed()
})

afterEach(() => {
  const all = printed.join('\n').toLowerCase()
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  vi.useRealTimers()
  expect(all, 'the demo address was printed').not.toContain(DEMO_EMAIL)
  expect(all, 'the demo code was printed').not.toContain(DEMO_CODE)
})

// == Task 1: the fixed code opens the demo driver and nothing else ====================================================

describe('the demo sign-in (O-2)', () => {
  it('right address in any letter case and with spaces, right code: a token of the demo driver, no code row, no email', async () => {
    const res = await reqVerify(TYPED_EMAIL, DEMO_CODE)
    expect(res.status).toBe(200)
    expectApiHeaders(res)
    const text = await res.text()
    expect(text).not.toContain(DEMO_CODE)
    expect(text.toLowerCase()).not.toContain(DEMO_EMAIL)
    const { token } = verifyCodeResponseSchema.parse(JSON.parse(text))

    expect(db.tables.driver_sessions).toHaveLength(1)
    expect(db.tables.driver_sessions[0]).toMatchObject({ driver_id: DEMO_DRIVER, client: 'app', token_hash: sha256Hex(token) })
    const found = await findAppSession(db.client, new Request('http://localhost/x', { headers: { Authorization: `Bearer ${token}` } }))
    expect(found).toMatchObject({ kind: 'ok', session: { driverId: DEMO_DRIVER, isDemo: true } })

    expect(db.tables.driver_login_codes).toEqual([])
    expect(codeChecks()).toBe(0)
    expect(sentMails()).toEqual([])
  })

  it('counts the try for the hashed demo address, failing closed, on top of the limit by the caller', async () => {
    await demoSignIn()
    expect(limitCalls()).toEqual(
      expect.arrayContaining([
        ['/api/driver/cabinet/verify', '203.0.113.7', { failClosed: true }],
        ['/api/driver/v1/auth/verify#demo', sha256Hex(DEMO_EMAIL), { failClosed: true }],
      ]),
    )
  })

  it('asks for all three demo rides to be made fresh', async () => {
    await demoSignIn()
    expect(db.demoEnsure.asked).toEqual([true])
  })

  it('a renewal that fails with a database error does not block the sign-in and is logged with its code', async () => {
    db.demoEnsure.failCode = '55P03'
    await demoSignIn()
    expect(printed).toContain('[driver-api/demo] renewal failed code=55P03')
    expect(printed.join('\n')).not.toContain('secret@example.com')
  })

  it('a renewal that throws does not block the sign-in either', async () => {
    db.demoEnsure.throws = true
    await demoSignIn()
    expect(printed).toContain('[driver-api/demo] renewal failed code=thrown')
  })

  it('a session that cannot be written is 503 and renews nothing', async () => {
    db.failWritesOn.add('driver_sessions')
    const res = await reqVerify(DEMO_EMAIL, DEMO_CODE)
    expect(await answer(res)).toEqual({ status: 503, text: JSON.stringify({ error: 'unavailable' }) })
    expect(db.demoEnsure.asked).toEqual([])
  })

  it.each([
    ['eight digits', OTHER_CODE],
    ['six digits', '123456'],
    ['ten digits that start with the code', `${DEMO_CODE}00`],
  ])('right address, wrong code of %s: wrong_code, and the normal code check is not asked', async (_name, code) => {
    seed({ codes: [pendingCode(DEMO_DRIVER)] })
    expect(await answer(await reqVerify(DEMO_EMAIL, code))).toEqual(WRONG)
    expect(codeChecks()).toBe(0)
    expect(db.tables.driver_login_codes[0].attempts).toBe(0)
    expect(db.tables.driver_sessions).toEqual([])
    expect(db.demoEnsure.asked).toEqual([])
  })

  it('never falls through: an emailed code of the demo driver does not open the app while the demo login is on', async () => {
    seed({ codes: [pendingCode(DEMO_DRIVER)] })
    expect(await answer(await reqVerify(DEMO_EMAIL, PENDING_CODE))).toEqual(WRONG)
    expect(codeChecks()).toBe(0)
    expect(db.tables.driver_sessions).toEqual([])
  })
})

describe('the fixed code opens nothing else', () => {
  it('with the address of a real driver the normal check runs and answers as for any wrong code', async () => {
    seed({ codes: [pendingCode(REAL_DRIVER)] })
    const fixed = await answer(await reqVerify(REAL_EMAIL, DEMO_CODE))
    const any = await answer(await reqVerify(REAL_EMAIL, OTHER_CODE))
    expect(fixed).toEqual(WRONG)
    expect(fixed).toEqual(any)
    expect(codeChecks()).toBe(2)
    expect(db.tables.driver_login_codes[0].attempts).toBe(2)
    expect(db.tables.driver_sessions).toEqual([])
    expect(limitCalls().map((c) => c[0])).not.toContain('/api/driver/v1/auth/verify#demo')
  })

  it('without a waiting code of that driver it answers code_expired, as any code does', async () => {
    const fixed = await answer(await reqVerify(REAL_EMAIL, DEMO_CODE))
    const any = await answer(await reqVerify(REAL_EMAIL, OTHER_CODE))
    expect(fixed).toEqual({ status: 400, text: JSON.stringify({ error: 'code_expired' }) })
    expect(fixed).toEqual(any)
    expect(db.demoEnsure.asked).toEqual([])
  })

  it('a real driver signs in with his emailed code and renews no demo ride', async () => {
    seed({ codes: [pendingCode(REAL_DRIVER)] })
    expect((await reqVerify(REAL_EMAIL, PENDING_CODE)).status).toBe(200)
    expect(db.demoEnsure.asked).toEqual([])
  })

  it('the cabinet on the web answers invalid_payload to the 8-digit code and opens no session', async () => {
    const res = await webVerify(post('/api/driver/cabinet/verify', { email: DEMO_EMAIL, code: DEMO_CODE }))
    expect(await answer(res)).toEqual({ status: 400, text: JSON.stringify({ error: 'invalid_payload' }) })
    expect(db.tables.driver_sessions).toEqual([])
    expect(db.calls).toEqual([])
  })

  it('the module itself refuses another address with the right code', async () => {
    expect(await verifyDemoCode(db.client, { email: REAL_EMAIL, code: DEMO_CODE })).toBeNull()
    expect(await verifyDemoCode(db.client, { email: DEMO_EMAIL, code: DEMO_CODE })).toEqual({ driverId: DEMO_DRIVER })
  })
})

describe('asking for a code with the demo address', () => {
  it('answers ok without a row, an email or a use of the budget by address', async () => {
    const res = await reqCode(TYPED_EMAIL)
    expectApiHeaders(res)
    expect(await answer(res)).toEqual({ status: 200, text: JSON.stringify({ ok: true }) })
    expect(db.tables.driver_login_codes).toEqual([])
    expect(db.calls).toEqual([])
    expect(sentMails()).toEqual([])
    expect(limitCalls().map((c) => c[0])).toEqual(['/api/driver/cabinet/request-code'])
  })

  it('still counts the caller: over that limit it is 429', async () => {
    h.checkRateLimit.mockResolvedValue({ allowed: false })
    expect((await reqCode(DEMO_EMAIL)).status).toBe(429)
  })

  it('answers the same as for an address nobody has', async () => {
    const demo = await answer(await reqCode(DEMO_EMAIL))
    const nobody = await answer(await reqCode('nobody@example.com'))
    expect(demo).toEqual(nobody)
  })
})

describe('switched off means off', () => {
  it.each<[string, string | undefined, string | undefined]>([
    ['no address', undefined, DEMO_CODE],
    ['no code', DEMO_EMAIL, undefined],
    ['neither', undefined, undefined],
    ['an empty code', DEMO_EMAIL, ''],
    ['a code of seven digits', DEMO_EMAIL, DEMO_CODE.slice(1)],
    ['a code of nine digits', DEMO_EMAIL, `${DEMO_CODE}1`],
    ['a code with a letter', DEMO_EMAIL, `${DEMO_CODE.slice(1)}a`],
  ])('%s: the demo address is an ordinary address', async (_name, email, code) => {
    setting(email, code)
    expect(demoCredentials()).toBeNull()
    expect(isDemoAddress(DEMO_EMAIL)).toBe(false)

    const refused = await answer(await reqVerify(DEMO_EMAIL, DEMO_CODE))
    expect(refused).toEqual({ status: 400, text: JSON.stringify({ error: 'code_expired' }) })
    expect(db.tables.driver_sessions).toEqual([])
    expect(await verifyDemoCode(db.client, { email: DEMO_EMAIL, code: DEMO_CODE })).toBeNull()

    // Its driver can still use an emailed code.
    await reqCode(DEMO_EMAIL)
    const mail = h.mails.sendDriverLoginCodeEmail
    expect(mail).toHaveBeenCalledTimes(1)
    const sent = (mail.mock.calls[0][0] as { code: string }).code
    expect((await reqVerify(DEMO_EMAIL, sent)).status).toBe(200)
  })

  it('a setting saved with a trailing "\\n" or capitals still works', async () => {
    setting(`${TYPED_EMAIL}\\n`, `${DEMO_CODE}\\n`)
    expect(demoCredentials()).toEqual({ email: DEMO_EMAIL, code: DEMO_CODE })
    await demoSignIn()
  })

  it('a malformed code is logged once per process, without its value', async () => {
    vi.resetModules()
    const fresh = await import('@/lib/driver-api/demo')
    setting(DEMO_EMAIL, DEMO_CODE.slice(1))
    expect(fresh.demoCredentials()).toBeNull()
    expect(fresh.demoCredentials()).toBeNull()
    expect(fresh.isDemoAddress(DEMO_EMAIL)).toBe(false)
    expect(printed).toEqual(['[driver-api/demo] DRIVER_DEMO_CODE is not eight digits, the demo sign-in is off'])
    expect(printed.join('\n')).not.toContain(DEMO_CODE.slice(1))
  })

  it.each<[string, Row | null]>([
    ['disabled in the admin', { cabinet_enabled: false }],
    ['not marked as test', { is_test: false }],
    ['not marked as demo', { is_demo: false }],
    ['missing', null],
    ['under another address', { email: 'someone.else@example.org' }],
  ])('the demo driver %s: wrong_code', async (_name, patch) => {
    seed({ demo: patch })
    expect(await answer(await reqVerify(DEMO_EMAIL, DEMO_CODE))).toEqual(WRONG)
    expect(db.tables.driver_sessions).toEqual([])
    expect(codeChecks()).toBe(0)
  })

  it.each(['answers an error', 'throws'])('a driver table that %s is 503 unavailable, never wrong_code', async (how) => {
    if (how === 'answers an error') h.client = failingReads(db.client, (table) => table === 'drivers')
    else h.client = {
      from: () => {
        throw new Error(`boom about ${'secret'}@example.com`)
      },
      rpc: db.client.rpc,
    }
    expect(await answer(await reqVerify(DEMO_EMAIL, DEMO_CODE))).toEqual({
      status: 503,
      text: JSON.stringify({ error: 'unavailable' }),
    })
    expect(db.tables.driver_sessions).toEqual([])
    // A wrong code is told so without the table being asked.
    expect(await answer(await reqVerify(DEMO_EMAIL, '00000001'))).toEqual(WRONG)
    expect(printed.join('\n')).not.toContain('secret@example.com')
  })

  it('disabling the demo driver in the admin ends every open demo session', async () => {
    const first = await demoSignIn()
    const second = await demoSignIn()
    expect((await reqOffers(first)).status).toBe(200)

    const disabled = await adminCabinet(post(`/api/admin/drivers/${DEMO_DRIVER}/cabinet`, { action: 'disable' }), {
      params: Promise.resolve({ id: DEMO_DRIVER }),
    })
    expect(disabled.status).toBe(200)

    expect((await reqOffers(first)).status).toBe(401)
    expect((await reqOffers(second)).status).toBe(401)
    expect(await answer(await reqVerify(DEMO_EMAIL, DEMO_CODE))).toEqual(WRONG)
  })
})

describe('guessing the fixed code', () => {
  /** The demo limit is counted by the real limiter (its in-memory store); every other limit allows. */
  function countDemoTries() {
    h.checkRateLimit.mockImplementation(async (key: string, id: string) =>
      key === '/api/driver/v1/auth/verify#demo' ? h.realCheckRateLimit(key, id) : { allowed: true },
    )
  }

  it('the 31st try within an hour is 429, also with the right code; an hour later it works again', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2027-03-01T10:00:00.000Z'))
    countDemoTries()
    for (let i = 0; i < 30; i += 1) {
      expect((await reqVerify(DEMO_EMAIL, OTHER_CODE)).status).toBe(400)
    }
    expect((await reqVerify(DEMO_EMAIL, DEMO_CODE)).status).toBe(429)
    vi.setSystemTime(new Date('2027-03-01T10:59:00.000Z'))
    expect((await reqVerify(DEMO_EMAIL, DEMO_CODE)).status).toBe(429)
    expect(db.tables.driver_sessions).toEqual([])
    vi.setSystemTime(new Date('2027-03-01T11:00:01.000Z'))
    expect((await reqVerify(DEMO_EMAIL, DEMO_CODE)).status).toBe(200)
  })

  it('a limiter that cannot be reached refuses with 429', async () => {
    h.checkRateLimit.mockImplementation(async (key: string, id: string, options?: { failClosed?: boolean }) =>
      key === '/api/driver/v1/auth/verify#demo' ? h.realCheckRateLimit(key, id, options) : { allowed: true },
    )
    expect((await reqVerify(DEMO_EMAIL, DEMO_CODE)).status).toBe(429)
    expect(db.tables.driver_sessions).toEqual([])
    expect(db.calls).toEqual([])
  })
})

// == Task 2: three rides always there, and a whole trip without a sound ===============================================

// Wednesday 10 March 2027, 10:00 in Prague.
const NOW = Date.parse('2027-03-10T09:00:00.000Z')
const MIN = 60_000
const iso = (ms: number) => new Date(ms).toISOString()

interface Ride {
  booking: string
  assignment: string
  trip: string
}

const ride = (n: 1 | 2 | 3): Ride => ({
  booking: `de300000-0000-4000-8000-00000000000${n}`,
  assignment: `de300000-0000-4000-8000-0000000000a${n}`,
  trip: `de300000-0000-4000-8000-0000000000c${n}`,
})
const OFFER = ride(1)
const UPCOMING = ride(2)
const READY = ride(3)
const PASSENGER_PHONE = '+447700900103'
const clientAddress = (slot: string) => `demo.${slot}@passenger.invalid`
const OFFICE = 'office@example.com'

/** The pickup as the database holds it: the instant and the Prague wall clock. */
function pickup(utc: string, date: string, time: string): Row {
  return { pickup_utc: utc, pickup_date: date, pickup_time: time }
}

function demoBooking(which: Ride, slot: string, when: Row): Row {
  return {
    id: which.booking,
    booking_reference: `PRG-DEMO-${slot.toUpperCase()}`,
    booking_source: 'manual',
    status: 'assigned',
    driver_id: DEMO_DRIVER,
    is_test: true,
    is_demo: true,
    vehicle_class: 'business',
    trip_type: 'transfer',
    passengers: 2,
    luggage: 2,
    amount_czk: 0,
    driver_price_czk: null,
    payment_mode: null,
    payment_state: null,
    completed_at: null,
    no_show_requested_at: null,
    // Columns the real row holds as NULL.
    distance_km: null,
    hours: null,
    flight_number: null,
    special_requests: null,
    client_first_name: 'Maria',
    client_last_name: 'Preview',
    client_email: clientAddress(slot),
    client_phone: PASSENGER_PHONE,
    origin_address: 'Old Town Square, 110 00 Prague 1',
    origin_lat: 50.0875,
    origin_lng: 14.4213,
    destination_address: 'Vaclav Havel Airport Prague, Terminal 1',
    destination_lat: 50.1067,
    destination_lng: 14.2668,
    ...when,
  }
}

function demoAssignment(which: Ride, status: string): Row {
  return {
    id: which.assignment,
    booking_id: which.booking,
    driver_id: DEMO_DRIVER,
    status,
    trip_token: which.trip,
    created_at: iso(Date.now()),
  }
}

/** The database functions the real modules call, over the fake tables. */
function withDatabaseFunctions(fake: FakeDriverCabinetDb) {
  return {
    from: fake.client.from,
    rpc: (name: string, args: Record<string, unknown>) => {
      const booking = fake.tables.bookings.find((b) => b.id === args.p_booking_id)
      if (name === 'advance_booking_status' && booking) {
        if (booking.status !== args.p_from) {
          return Promise.resolve({ data: { applied: false, current_status: booking.status }, error: null })
        }
        booking.status = args.p_to
        if (args.p_to === 'completed') booking.completed_at = iso(Date.now())
        fake.tables.booking_status_log.push({
          booking_id: booking.id,
          event: 'status_change',
          to_status: args.p_to,
          created_at: iso(Date.now()),
        })
        return Promise.resolve({ data: { applied: true, current_status: args.p_to, booking: { ...booking } }, error: null })
      }
      if (name === 'set_no_show_request' && booking) {
        booking.no_show_requested_at = iso(Date.now())
        return Promise.resolve({
          data: { applied: true, no_show_requested_at: booking.no_show_requested_at, status: booking.status },
          error: null,
        })
      }
      return fake.client.rpc(name, args)
    },
  }
}

/** The three demo rides as driver_demo_ensure leaves them, at the current time of the test. */
function seedRides(readyPickup: Row = pickup('2027-03-10T09:45:00.000Z', '2027-03-10', '10:45')) {
  db = createFakeDriverCabinetDb({
    drivers: [demoDriver(), { id: REAL_DRIVER, name: 'Ana', email: REAL_EMAIL, cabinet_enabled: true, is_test: false }],
    driver_login_codes: [pendingCode(REAL_DRIVER)],
    bookings: [
      demoBooking(OFFER, 'offer', pickup('2027-03-12T10:00:00.000Z', '2027-03-12', '11:00')),
      demoBooking(UPCOMING, 'upcoming', pickup('2027-03-11T10:00:00.000Z', '2027-03-11', '11:00')),
      demoBooking(READY, 'ready', readyPickup),
    ],
    driver_assignments: [
      demoAssignment(OFFER, 'pending'),
      demoAssignment(UPCOMING, 'accepted'),
      demoAssignment(READY, 'accepted'),
    ],
    pricing_globals: [{ id: 1, notification_flags: null, noshow_wait_city_min: 30, noshow_wait_airport_min: 60 }],
    booking_status_log: [],
  })
  h.client = withDatabaseFunctions(db)
}

function at(ms: number) {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(ms)
}

async function flush() {
  while (h.after.length > 0) await Promise.all(h.after.splice(0))
}

const bearer = (token: string): Record<string, string> => ({ Authorization: `Bearer ${token}` })
const read = (path: string, token: string) => new Request(`http://localhost${path}`, { headers: bearer(token) })
const ctx = (assignmentId: string) => ({ params: Promise.resolve({ assignmentId }) })

let actions = 0
const actionId = () => {
  actions += 1
  return `f0000000-0000-4000-8000-${String(actions).padStart(12, '0')}`
}

async function offers(token: string) {
  const res = await getOffers(read('/api/driver/v1/offers', token))
  expect(res.status).toBe(200)
  return offersResponseSchema.parse(await res.json()).offers
}

async function upcoming(token: string) {
  const res = await getRides(read('/api/driver/v1/rides', token))
  expect(res.status).toBe(200)
  return ridesUpcomingResponseSchema.parse(await res.json()).groups.flatMap((group) => group.rows)
}

async function past(token: string, month = '2027-03') {
  const res = await getRides(read(`/api/driver/v1/rides?view=past&month=${month}`, token))
  expect(res.status).toBe(200)
  return ridesPastResponseSchema.parse(await res.json()).groups.flatMap((group) => group.rows)
}

async function trip(token: string, which: Ride) {
  const res = await getTrip(read(`/api/driver/v1/trips/${which.assignment}`, token), ctx(which.assignment))
  expect(res.status).toBe(200)
  return tripResponseSchema.parse(await res.json())
}

async function respond(token: string, action: 'accepted' | 'declined') {
  const res = await postRespond(
    post(`/api/driver/v1/offers/${OFFER.assignment}/respond`, { action, actionId: actionId(), tapAgeMs: 500 }, bearer(token)),
    ctx(OFFER.assignment),
  )
  await flush()
  expect(res.status).toBe(200)
}

async function act(token: string, body: Record<string, unknown>) {
  const res = await postAction(
    post(`/api/driver/v1/trips/${READY.assignment}/actions`, { actionId: actionId(), tapAgeMs: 500, ...body }, bearer(token)),
    ctx(READY.assignment),
  )
  await flush()
  const answered = (await res.json()) as Record<string, unknown>
  expect([res.status, answered.error]).toEqual([200, undefined])
  return answered
}

async function position(token: string): Promise<string> {
  const res = await postPosition(
    post(
      `/api/driver/v1/trips/${READY.assignment}/position`,
      { lat: 50.0875, lng: 14.4213, accuracy: 12, ageMs: 500 },
      bearer(token),
    ),
    ctx(READY.assignment),
  )
  await flush()
  expect(res.status).toBe(200)
  return ((await res.json()) as { status: string }).status
}

/** Nothing that leaves the company, or reaches the office about money, was called. */
function expectSilence() {
  expect(h.enqueue).not.toHaveBeenCalled()
  expect(h.dispatch).not.toHaveBeenCalled()
  expect(h.gnetPush).not.toHaveBeenCalled()
  expect(h.reminder).not.toHaveBeenCalled()
  expect(h.fetch).not.toHaveBeenCalled()
  const paid = Object.entries(h.money).filter(([, fn]) => fn.mock.calls.length > 0)
  expect(paid.map(([name]) => name)).toEqual([])
  const recipients = h.logEmail.mock.calls.map((c) => (c[0] as { recipient: string }).recipient)
  expect(recipients.filter((to) => to !== DEMO_EMAIL)).toEqual([])
}

describe('the demo rides are renewed by the list reads only (O-3)', () => {
  beforeEach(() => {
    at(NOW)
    seedRides()
  })

  it('offers, upcoming rides and past rides ask for a renewal of stale rides only', async () => {
    const token = await demoSignIn()
    db.demoEnsure.asked = []
    await offers(token)
    await upcoming(token)
    await past(token)
    expect(db.demoEnsure.asked).toEqual([false, false, false])
  })

  it('the renewal comes before the read of the list', async () => {
    const token = await demoSignIn()
    db.calls.length = 0
    await offers(token)
    const order = db.calls.map((c) => c.table)
    expect(order.indexOf('driver_demo_ensure')).toBeGreaterThan(-1)
    expect(order.indexOf('driver_demo_ensure')).toBeLessThan(order.indexOf('driver_assignments'))
  })

  it('the trip, the profile and every write never renew: a ride is not replaced while it is open', async () => {
    const token = await demoSignIn()
    db.demoEnsure.asked = []
    await trip(token, READY)
    expect((await getMe(read('/api/driver/v1/me', token))).status).toBe(200)
    await respond(token, 'accepted')
    await act(token, { type: 'step', step: 'en_route' })
    await position(token)
    expect(db.demoEnsure.asked).toEqual([])
  })

  it('another driver never renews', async () => {
    const signed = await reqVerify(REAL_EMAIL, PENDING_CODE)
    const { token } = verifyCodeResponseSchema.parse(await signed.json())
    await offers(token)
    await upcoming(token)
    await past(token)
    expect(db.demoEnsure.asked).toEqual([])
  })

  it('a failing renewal still answers the list, with one log line that holds a code', async () => {
    const token = await demoSignIn()
    db.demoEnsure.failCode = '55P03'
    printed = []
    expect(await offers(token)).toHaveLength(1)
    expect(printed).toEqual(['[driver-api/demo] renewal failed code=55P03'])
    db.demoEnsure.failCode = null
    db.demoEnsure.throws = true
    printed = []
    expect((await upcoming(token)).length).toBeGreaterThanOrEqual(2)
    expect(printed).toEqual(['[driver-api/demo] renewal failed code=thrown'])
  })

  it('past midnight the ready ride of yesterday, not renewed yet, is still listed and can still be started', async () => {
    // 00:10 on Thursday in Prague; the pickup was 23:50 on Wednesday.
    at(Date.parse('2027-03-10T23:10:00.000Z'))
    seedRides(pickup('2027-03-10T22:50:00.000Z', '2027-03-10', '23:50'))
    const token = await demoSignIn()

    const rows = await upcoming(token)
    expect(rows.map((row) => row.assignmentId)).toContain(READY.assignment)
    expect(rows.find((row) => row.assignmentId === READY.assignment)?.pickupDate).toBe('2027-03-10')

    expect(await act(token, { type: 'step', step: 'en_route' })).toMatchObject({ ok: true, status: 'en_route' })
  })
})

describe('a reviewer does everything a driver can, and nobody outside notices (API-08, O-4, O-5, O-6)', () => {
  beforeEach(() => {
    at(NOW)
    seedRides()
    vi.stubEnv('MANAGER_EMAIL', OFFICE)
    // A map lookup, were one made, would reach the stubbed fetch.
    vi.stubEnv('GOOGLE_MAPS_API_KEY', 'not-a-key')
  })

  it('accepts the offer and drives the ready ride to the end', async () => {
    const token = await demoSignIn()

    const open = await offers(token)
    expect(open.map((o) => o.assignmentId)).toEqual([OFFER.assignment])
    expect(open[0]).toMatchObject({ feeLabel: null, isTest: false })
    await respond(token, 'accepted')

    const listed = await upcoming(token)
    expect(listed.map((row) => row.assignmentId)).toEqual([READY.assignment, UPCOMING.assignment, OFFER.assignment])
    expect(listed.map((row) => row.isTest)).toEqual([false, false, false])

    const { kind, trip: active } = await trip(token, READY)
    expect(kind).toBe('active')
    expect(active).toMatchObject({ positionSharing: true, driverFee: null, isTest: false, nextStep: 'en_route' })
    expect(active?.passengers.flatMap((p) => p.phones ?? [])).toContain(PASSENGER_PHONE)

    expect(await position(token)).toBe('closed')
    expect(await act(token, { type: 'step', step: 'en_route' })).toMatchObject({ status: 'en_route' })
    expect(await position(token)).toBe('accepted')
    expect(await act(token, { type: 'step', step: 'on_site' })).toMatchObject({ status: 'on_location' })
    expect(await act(token, { type: 'step', step: 'on_board' })).toMatchObject({ status: 'on_board' })
    expect(await act(token, { type: 'step', step: 'completed' })).toMatchObject({ status: 'completed' })
    expect(await position(token)).toBe('closed')

    expect(await trip(token, READY)).toMatchObject({ kind: 'closed', closed: { state: 'completed', feeLabel: null, isTest: false } })
    const done = await past(token)
    expect(done.map((row) => [row.assignmentId, row.bookingStatus])).toEqual([[READY.assignment, 'completed']])

    // The one mail: the driver's own, to the demo driver, for the trip he accepted.
    expect(sentMails()).toEqual(['sendDriverAcceptedEmail'])
    expect(h.mails.sendDriverAcceptedEmail).toHaveBeenCalledTimes(1)
    expect(h.mails.sendDriverAcceptedEmail.mock.calls[0][0]).toMatchObject({ driverEmail: DEMO_EMAIL })
    expect(h.logEmail.mock.calls.map((c) => (c[0] as { emailType: string }).emailType)).toEqual([
      `driver_accepted:${OFFER.assignment}`,
    ])
    expectSilence()
  })

  it('declines the offer and asks for a no-show', async () => {
    const token = await demoSignIn()
    await respond(token, 'declined')
    expect(await offers(token)).toEqual([])

    await act(token, { type: 'step', step: 'en_route' })
    await act(token, { type: 'step', step: 'on_site' })
    // The city waiting time of 30 minutes counts from the pickup at 10:45.
    vi.setSystemTime(NOW + 80 * MIN)
    const asked = await act(token, { type: 'request_no_show' })
    expect(asked.noShowRequestedAt).toBe(iso(NOW + 80 * MIN))

    expect(sentMails()).toEqual([])
    expect(h.logEmail).not.toHaveBeenCalled()
    expectSilence()
  })
})
