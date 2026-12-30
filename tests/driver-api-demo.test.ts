// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createFakeDriverCabinetDb, type FakeDriverCabinetDb, type Row } from './helpers/fake-driver-cabinet-db'
import { expectApiHeaders } from './helpers/driver-api-answers'

// Phase 104 plan 104-11 (API-08; O-2, O-3): the sign-in of the store reviewers. A fixed address and an 8-digit code
// open the one demo driver and nothing else, only while both server settings are there and the office has not disabled
// him. The routes and the modules behind them are the real ones; the database, the limiter's store and the mail senders
// are doubled.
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
}))

vi.mock('@/lib/supabase', () => ({ createSupabaseServiceClient: () => h.client }))
vi.mock('@/lib/rate-limit', async (importOriginal) => {
  h.realCheckRateLimit = (await importOriginal<typeof import('@/lib/rate-limit')>()).checkRateLimit
  return { checkRateLimit: h.checkRateLimit, getClientIp: () => '203.0.113.7' }
})
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => undefined }) }))
vi.mock('next/server', async () => {
  const actual = await vi.importActual<typeof import('next/server')>('next/server')
  return { ...actual, after: (fn: () => unknown) => void fn() }
})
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
import { POST as webVerify } from '@/app/api/driver/cabinet/verify/route'
import { POST as adminCabinet } from '@/app/api/admin/drivers/[id]/cabinet/route'
import { demoCredentials, isDemoAddress, verifyDemoCode } from '@/lib/driver-api/demo'
import { hashLoginCode, sha256Hex } from '@/lib/driver-cabinet/auth'
import { findAppSession } from '@/lib/driver-api/auth'
import { verifyCodeResponseSchema } from '@/shared/driver-api'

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
  for (const fn of Object.values(h.mails)) {
    fn.mockReset()
    fn.mockResolvedValue(true)
  }
  vi.stubEnv('UPSTASH_REDIS_REST_URL', '')
  vi.stubEnv('UPSTASH_REDIS_REST_TOKEN', '')
  setting(DEMO_EMAIL, DEMO_CODE)
  seed()
})

afterEach(() => {
  const all = printed.join('\n').toLowerCase()
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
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

  it('a driver table that cannot be read gives the same wrong_code', async () => {
    h.client = {
      from: () => {
        throw new Error(`boom about ${'secret'}@example.com`)
      },
      rpc: db.client.rpc,
    }
    expect(await answer(await reqVerify(DEMO_EMAIL, DEMO_CODE))).toEqual(WRONG)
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
