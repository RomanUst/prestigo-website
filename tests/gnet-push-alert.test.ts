// @vitest-environment node
/**
 * Phase 97, plan 97-11 (STAT-10, D-11): the two operator alerts of the GNet push engine.
 *  - exhausted: one email when the sixth failed attempt of a code stops the automatic retries;
 *  - signin: one email, at most one per hour, when GNet refuses our sign-in.
 * Resend is mocked; the engine runs over the in-memory ledger double, so there is no network, no
 * database and no real mail.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const { sendStub, mockFrom } = vi.hoisted(() => ({ sendStub: vi.fn(), mockFrom: vi.fn() }))

// Only the default reader of the test flag reaches the database here; everything else of the engine is injected.
vi.mock('@/lib/supabase', () => ({ createSupabaseServiceClient: () => ({ from: mockFrom }) }))

vi.mock('resend', () => ({
  Resend: function MockResend() {
    return { emails: { send: sendStub } }
  },
}))

process.env.RESEND_API_KEY = 're_test_key'

import { sendGnetPushAlert } from '@/lib/email'
import { drainGnetPushes, pushGnetForTransition, type GnetPushEngineDeps } from '@/lib/gnet-push'
import { GnetClientError, pushGnetStatus } from '@/lib/gnet-client'
import { GnetTokenError } from '@/lib/gnet-token'
import { GNET_AUTH_ALERT_WINDOW_SECONDS } from '@/lib/gnet-push-state'
import { createLedgerDouble, type LedgerDouble } from './helpers/gnet-ledger-double'

const savedManager = process.env.MANAGER_EMAIL
const savedSite = process.env.NEXT_PUBLIC_SITE_URL
const savedPw = process.env.GNET_PW

let errSpy: ReturnType<typeof vi.spyOn>

/** bookings.is_test as the default reader selects it: select('is_test').eq('id', x).maybeSingle(). */
function serveBookingFlag(answer: { data: unknown; error: unknown }) {
  mockFrom.mockImplementation(() => ({ select: () => ({ eq: () => ({ maybeSingle: async () => answer }) }) }))
}

beforeEach(() => {
  mockFrom.mockReset()
  serveBookingFlag({ data: { is_test: false }, error: null })
  sendStub.mockReset()
  sendStub.mockResolvedValue({ data: { id: 'e1' }, error: null })
  process.env.MANAGER_EMAIL = 'office@example.com'
  delete process.env.NEXT_PUBLIC_SITE_URL
  errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  errSpy.mockRestore()
  if (savedManager === undefined) delete process.env.MANAGER_EMAIL
  else process.env.MANAGER_EMAIL = savedManager
  if (savedSite === undefined) delete process.env.NEXT_PUBLIC_SITE_URL
  else process.env.NEXT_PUBLIC_SITE_URL = savedSite
  if (savedPw === undefined) delete process.env.GNET_PW
  else process.env.GNET_PW = savedPw
})

function setup(d: LedgerDouble, send: NonNullable<GnetPushEngineDeps['send']>) {
  const alerts = {
    exhausted: vi.fn().mockResolvedValue(true),
    signin: vi.fn().mockResolvedValue(true),
    notQueued: vi.fn().mockResolvedValue(true),
  }
  const deps: GnetPushEngineDeps = {
    ledger: d.ledger,
    send,
    sleep: vi.fn().mockResolvedValue(undefined),
    publish: vi.fn().mockResolvedValue(true),
    loadContext: d.loadContext,
    loadBookingReference: vi.fn().mockResolvedValue('PRG-20990510-AAAAAA'),
    alerts,
  }
  return { deps, alerts }
}

async function planConfirmed(d: LedgerDouble) {
  await d.ledger.plan({ bookingId: d.bookingId, target: 'CONFIRMED', kind: 'status' })
}

describe('exhausted alert (D-11b, D-20)', () => {
  it('fires once, after the sixth failed attempt, and never for failures one to five', async () => {
    const d = createLedgerDouble({ gnet: { agreedAmountEur: 120 } })
    await planConfirmed(d)
    const send = vi.fn().mockRejectedValue(new Error('GNet down'))
    const { deps, alerts } = setup(d, send)

    for (let n = 1; n <= 5; n += 1) {
      const r = await drainGnetPushes(d.bookingId, { source: 'retry', deps })
      expect(r.stop.reason).toBe('failed')
      expect(alerts.exhausted).not.toHaveBeenCalled()
      d.advance(61_000)
    }

    const sixth = await drainGnetPushes(d.bookingId, { source: 'retry', deps })
    expect(sixth.stop.reason).toBe('exhausted')
    expect(alerts.exhausted).toHaveBeenCalledTimes(1)
    expect(alerts.exhausted).toHaveBeenCalledWith({
      bookingReference: 'PRG-20990510-AAAAAA',
      code: 'CONFIRMED',
      lastError: 'GNet down',
      attempts: 6,
    })

    // a later drain finds the row exhausted and does not alert again
    d.advance(61_000)
    await drainGnetPushes(d.bookingId, { source: 'retry', deps })
    await drainGnetPushes(d.bookingId, { source: 'manual', deps })
    expect(alerts.exhausted).toHaveBeenCalledTimes(1)
  })

  it('an alert that throws leaves the drain result unchanged', async () => {
    const d = createLedgerDouble({ gnet: { agreedAmountEur: 120 } })
    await planConfirmed(d)
    const send = vi.fn().mockRejectedValue(new Error('GNet down'))
    const { deps, alerts } = setup(d, send)
    alerts.exhausted.mockRejectedValue(new Error('mail down'))

    let last
    for (let n = 1; n <= 6; n += 1) {
      last = await drainGnetPushes(d.bookingId, { source: 'retry', deps })
      d.advance(61_000)
    }
    expect(alerts.exhausted).toHaveBeenCalledTimes(1)
    expect(last?.stop.reason).toBe('exhausted')
    expect(last?.stop.exhausted).toBe(true)
  })

  it('a failing booking lookup still sends the alert and never changes the drain result', async () => {
    const d = createLedgerDouble({ gnet: { agreedAmountEur: 120 } })
    await planConfirmed(d)
    const send = vi.fn().mockRejectedValue(new Error('GNet down'))
    const { deps, alerts } = setup(d, send)
    deps.loadBookingReference = vi.fn().mockRejectedValue(new Error('db down'))

    let last
    for (let n = 1; n <= 6; n += 1) {
      last = await drainGnetPushes(d.bookingId, { source: 'retry', deps })
      d.advance(61_000)
    }
    expect(last?.stop.reason).toBe('exhausted')
    expect(alerts.exhausted).toHaveBeenCalledTimes(1)
    expect(alerts.exhausted.mock.calls[0][0].bookingReference).toBe('unknown')
  })
})

describe('sendGnetPushAlert, exhausted kind', () => {
  const data = {
    kind: 'exhausted' as const,
    bookingReference: 'PRG-20990510-AAAAAA',
    code: 'ASSIGNED',
    lastError: 'GNet returned 500',
    attempts: 6,
  }

  it('sends one plain-text mail to MANAGER_EMAIL with the subject and lines of the plan', async () => {
    await sendGnetPushAlert(data)
    expect(sendStub).toHaveBeenCalledTimes(1)
    const mail = sendStub.mock.calls[0][0] as Record<string, unknown>
    expect(mail.subject).toBe('GNet status not delivered: PRG-20990510-AAAAAA')
    expect(mail.to).toEqual(['office@example.com'])
    expect(mail.replyTo).toBe('office@example.com')
    expect(mail.from).toBe('PRESTIGO System <bookings@rideprestigo.com>')
    expect(mail).not.toHaveProperty('html')
    const text = mail.text as string
    expect(text).toContain(
      'GNet did not accept the ASSIGNED status for booking PRG-20990510-AAAAAA after 6 attempts. Automatic retries have stopped.',
    )
    expect(text).toContain('Last error: GNet returned 500')
    expect(text).toContain('Open the booking and press Send again once GNet is reachable.')
    expect(text).toContain('https://rideprestigo.com/admin/bookings?search=PRG-20990510-AAAAAA')
  })

  it('says "none recorded" when there is no last error', async () => {
    await sendGnetPushAlert({ ...data, lastError: null })
    expect((sendStub.mock.calls[0][0] as { text: string }).text).toContain('Last error: none recorded')
  })

  it('uses NEXT_PUBLIC_SITE_URL for the admin link', async () => {
    process.env.NEXT_PUBLIC_SITE_URL = 'https://staging.example.com '
    await sendGnetPushAlert(data)
    expect((sendStub.mock.calls[0][0] as { text: string }).text).toContain(
      'https://staging.example.com/admin/bookings?search=PRG-20990510-AAAAAA',
    )
  })

  it('T-97-19: CR/LF in the reference or the error arrives on one line, in the subject too', async () => {
    await sendGnetPushAlert({
      ...data,
      bookingReference: 'PRG-1\r\nBcc: evil@example.com',
      lastError: 'boom\nInjected: line\r\nmore',
    })
    const mail = sendStub.mock.calls[0][0] as { subject: string; text: string }
    expect(mail.subject).not.toMatch(/[\r\n]/)
    expect(mail.subject).toBe('GNet status not delivered: PRG-1 Bcc: evil@example.com')
    expect(mail.text).toContain('Last error: boom Injected: line more')
    expect(mail.text.split('\n').some((l) => l.startsWith('Injected:') || l.startsWith('Bcc:'))).toBe(false)
  })

  it('returns true when Resend accepted the mail', async () => {
    await expect(sendGnetPushAlert(data)).resolves.toBe(true)
  })

  it('a missing MANAGER_EMAIL is logged as an error and returns false, nothing is sent (WR-09)', async () => {
    delete process.env.MANAGER_EMAIL
    await expect(sendGnetPushAlert(data)).resolves.toBe(false)
    expect(sendStub).not.toHaveBeenCalled()
    expect(errSpy).toHaveBeenCalledWith(expect.stringContaining('MANAGER_EMAIL not set, GNet push alert not sent kind=exhausted'))
  })

  it('returns false and never throws on a Resend error or exception', async () => {
    sendStub.mockResolvedValueOnce({ data: null, error: { name: 'rate_limit', message: 'x' } })
    await expect(sendGnetPushAlert(data)).resolves.toBe(false)
    sendStub.mockRejectedValueOnce(new Error('network'))
    await expect(sendGnetPushAlert(data)).resolves.toBe(false)
  })
})

describe('sendGnetPushAlert, not_queued kind (review WR-05)', () => {
  const data = { kind: 'not_queued' as const, bookingReference: 'PRG-1', code: 'CANCEL' }

  it('sends one plain-text mail to MANAGER_EMAIL naming the booking and the status code', async () => {
    await sendGnetPushAlert(data)
    expect(sendStub).toHaveBeenCalledTimes(1)
    const mail = sendStub.mock.calls[0][0] as Record<string, unknown>
    expect(mail.subject).toBe('GNet status not queued: PRG-1')
    expect(mail.to).toEqual(['office@example.com'])
    expect(mail).not.toHaveProperty('html')
    const text = mail.text as string
    expect(text).toContain(
      'The CANCEL status of booking PRG-1 could not be queued for GNet because the database did not answer. GNet has not been told and nothing will retry it.',
    )
    expect(text).toContain('Tell the partner on GNet directly. A driver or price change can also be saved again in the admin once it works.')
    expect(text).toContain('https://rideprestigo.com/admin/bookings?search=PRG-1')
  })

  it('code UPDATE uses the driver-or-price wording', async () => {
    await sendGnetPushAlert({ ...data, code: 'UPDATE' })
    const text = (sendStub.mock.calls[0][0] as { text: string }).text
    expect(text).toContain(
      'The driver or price change of booking PRG-1 could not be queued for GNet because the database did not answer. GNet has not been told and nothing will retry it.',
    )
  })

  it('CR/LF in the reference arrives on one line, in the subject too', async () => {
    await sendGnetPushAlert({ ...data, bookingReference: 'PRG-1\r\nBcc: evil@example.com', code: 'CANCEL\nX: y' })
    const mail = sendStub.mock.calls[0][0] as { subject: string; text: string }
    expect(mail.subject).not.toMatch(/[\r\n]/)
    expect(mail.text.split('\n').some((l) => l.startsWith('Bcc:') || l.startsWith('X:'))).toBe(false)
  })

  it('returns true on success; without MANAGER_EMAIL it logs and returns false; a Resend failure returns false', async () => {
    await expect(sendGnetPushAlert(data)).resolves.toBe(true)
    sendStub.mockClear()
    delete process.env.MANAGER_EMAIL
    await expect(sendGnetPushAlert(data)).resolves.toBe(false)
    expect(sendStub).not.toHaveBeenCalled()
    expect(errSpy).toHaveBeenCalledWith(expect.stringContaining('MANAGER_EMAIL not set, GNet push alert not sent kind=not_queued'))
    process.env.MANAGER_EMAIL = 'office@example.com'
    sendStub.mockRejectedValueOnce(new Error('network'))
    await expect(sendGnetPushAlert(data)).resolves.toBe(false)
  })
})

describe('sign-in alert (D-11a)', () => {
  it('a GnetTokenError AUTH_FAILED claims the alert once and sends the sign-in alert with the class and code', async () => {
    const d = createLedgerDouble({ gnet: { agreedAmountEur: 120 } })
    await planConfirmed(d)
    const send = vi.fn().mockRejectedValue(new GnetTokenError('AUTH_FAILED', 'GNet token request rejected (401)'))
    const { deps, alerts } = setup(d, send)
    const claim = vi.spyOn(d.ledger, 'claimAuthAlert')

    const r = await drainGnetPushes(d.bookingId, { source: 'after', deps })

    expect(claim).toHaveBeenCalledWith(GNET_AUTH_ALERT_WINDOW_SECONDS)
    expect(alerts.signin).toHaveBeenCalledTimes(1)
    expect(alerts.signin).toHaveBeenCalledWith('GnetTokenError AUTH_FAILED', 'refused')
    // D-10: still an ordinary failed attempt with a retry time
    expect(r.stop.reason).toBe('failed')
    expect(r.stop.nextAttemptAt).toEqual(expect.any(String))
    expect(d.rows[0]).toMatchObject({ state: 'failed', failed_attempts: 1 })
    expect(alerts.exhausted).not.toHaveBeenCalled()
  })

  it('MISSING_CREDENTIALS, a missing GNET_GRIDDID and GnetClientError AUTH_FAILED also alert, each with its cause', async () => {
    for (const [err, cause] of [
      [new GnetTokenError('MISSING_CREDENTIALS', 'GNET_UID or GNET_PW not set'), 'credentials_missing'],
      [new GnetClientError('MISSING_CONFIG', 'GNET_GRIDDID env var is not set'), 'griddid_missing'],
      [new GnetClientError('AUTH_FAILED', 'GNet rejected the token', 401), 'refused'],
      [new GnetTokenError('AUTH_FAILED', 'GNet login failed'), 'refused'],
    ] as const) {
      const d = createLedgerDouble({ gnet: { agreedAmountEur: 120 } })
      await planConfirmed(d)
      const { deps, alerts } = setup(d, vi.fn().mockRejectedValue(err))
      await drainGnetPushes(d.bookingId, { source: 'after', deps })
      expect(alerts.signin).toHaveBeenCalledTimes(1)
      expect(alerts.signin).toHaveBeenCalledWith(`${err.name} ${(err as GnetTokenError).code}`, cause)
    }
  })

  it('a missing GNET_GRIDDID, end to end, sends the settings mail and never says GNet refused anything', async () => {
    vi.stubEnv('GNET_UID', 'test-uid')
    vi.stubEnv('GNET_PW', 'test-pw-value')
    vi.stubEnv('GNET_GRIDDID', '')
    const d = createLedgerDouble({ gnet: { agreedAmountEur: 120 } })
    await planConfirmed(d)
    const deps: GnetPushEngineDeps = {
      ledger: d.ledger,
      send: pushGnetStatus,
      sleep: vi.fn().mockResolvedValue(undefined),
      loadContext: d.loadContext,
      loadBookingReference: vi.fn().mockResolvedValue('PRG-1'),
      // the default alerts: through sendGnetPushAlert and the mocked Resend
    }
    try {
      await drainGnetPushes(d.bookingId, { source: 'after', deps })
    } finally {
      vi.unstubAllEnvs()
    }
    expect(sendStub).toHaveBeenCalledTimes(1)
    const mail = sendStub.mock.calls[0][0] as { subject: string; text: string }
    expect(mail.subject).toBe('GNet settings missing: GNET_GRIDDID')
    expect(mail.text).toContain('Set GNET_GRIDDID in the Vercel environment and redeploy.')
    expect(mail.text).not.toContain('GNet refused our sign-in')
    expect(mail.text).not.toContain('GNET_UID / GNET_PW')
    expect(mail.text).not.toContain('test-pw-value')
  })

  it('at most one per hour: a second failure within the window sends nothing, the next window sends again', async () => {
    const d = createLedgerDouble({ gnet: { agreedAmountEur: 120 } })
    await planConfirmed(d)
    const send = vi.fn().mockRejectedValue(new GnetTokenError('AUTH_FAILED', 'rejected'))
    const { deps, alerts } = setup(d, send)

    await drainGnetPushes(d.bookingId, { source: 'after', deps })
    expect(alerts.signin).toHaveBeenCalledTimes(1)

    d.advance(61_000)
    await drainGnetPushes(d.bookingId, { source: 'retry', deps })
    expect(alerts.signin).toHaveBeenCalledTimes(1)

    d.advance(GNET_AUTH_ALERT_WINDOW_SECONDS * 1000 + 1000)
    // the row may be exhausted by now only after six failures; here there were two
    await drainGnetPushes(d.bookingId, { source: 'retry', deps })
    expect(alerts.signin).toHaveBeenCalledTimes(2)
  })

  it('NETWORK_ERROR, PARSE_ERROR, a 500 answer and a plain error never claim the alert', async () => {
    const errors = [
      new GnetTokenError('NETWORK_ERROR', 'timeout'),
      new GnetTokenError('PARSE_ERROR', 'bad json'),
      new GnetClientError('API_ERROR', 'GNet returned 500', 500),
      new Error('GNet down'),
    ]
    for (const err of errors) {
      const d = createLedgerDouble({ gnet: { agreedAmountEur: 120 } })
      await planConfirmed(d)
      const { deps, alerts } = setup(d, vi.fn().mockRejectedValue(err))
      const claim = vi.spyOn(d.ledger, 'claimAuthAlert')
      await drainGnetPushes(d.bookingId, { source: 'after', deps })
      expect(claim).not.toHaveBeenCalled()
      expect(alerts.signin).not.toHaveBeenCalled()
    }
  })

  it('a claim that throws or an alert that throws never changes the drain result', async () => {
    const d = createLedgerDouble({ gnet: { agreedAmountEur: 120 } })
    await planConfirmed(d)
    const send = vi.fn().mockRejectedValue(new GnetTokenError('AUTH_FAILED', 'rejected'))
    const { deps, alerts } = setup(d, send)
    vi.spyOn(d.ledger, 'claimAuthAlert').mockRejectedValueOnce(new Error('rpc down'))
    const first = await drainGnetPushes(d.bookingId, { source: 'after', deps })
    expect(first.stop.reason).toBe('failed')
    expect(alerts.signin).not.toHaveBeenCalled()

    d.advance(61_000)
    alerts.signin.mockRejectedValue(new Error('mail down'))
    const second = await drainGnetPushes(d.bookingId, { source: 'retry', deps })
    expect(second.stop.reason).toBe('failed')
    expect(alerts.signin).toHaveBeenCalledTimes(1)
  })

  it('the sixth sign-in failure sends both the exhausted alert and (when claimable) the sign-in alert', async () => {
    const d = createLedgerDouble({ gnet: { agreedAmountEur: 120 } })
    await planConfirmed(d)
    const send = vi.fn().mockRejectedValue(new GnetTokenError('AUTH_FAILED', 'rejected'))
    const { deps, alerts } = setup(d, send)
    for (let n = 1; n <= 6; n += 1) {
      await drainGnetPushes(d.bookingId, { source: 'retry', deps })
      d.advance(61_000)
    }
    expect(alerts.exhausted).toHaveBeenCalledTimes(1)
    expect(alerts.signin).toHaveBeenCalledTimes(1)
  })
})

describe('an alert that was not sent (review WR-09)', () => {
  const loggedLines = (): string[] => (errSpy.mock.calls as unknown[][]).map((c) => String(c[0]))

  it.each([
    ['resolves false', (f: ReturnType<typeof vi.fn>) => f.mockResolvedValue(false)],
    ['throws', (f: ReturnType<typeof vi.fn>) => f.mockRejectedValue(new Error('mail down'))],
  ])('a sign-in mail that was not sent releases the window (send %s) and the next failure tries again', async (_n, arrange) => {
    const d = createLedgerDouble({ gnet: { agreedAmountEur: 120 } })
    await planConfirmed(d)
    const send = vi.fn().mockRejectedValue(new GnetTokenError('AUTH_FAILED', 'rejected'))
    const { deps, alerts } = setup(d, send)
    arrange(alerts.signin)

    await drainGnetPushes(d.bookingId, { source: 'after', deps })
    expect(alerts.signin).toHaveBeenCalledTimes(1)
    expect(d.calls.releaseAuthAlert).toHaveLength(1)
    expect(loggedLines().some((l: string) => l.includes('sign-in alert not sent, window released'))).toBe(true)

    // a minute later the window is free again: the retry claims and tries the mail again
    d.advance(61_000)
    alerts.signin.mockResolvedValue(true)
    await drainGnetPushes(d.bookingId, { source: 'retry', deps })
    expect(alerts.signin).toHaveBeenCalledTimes(2)
    expect(d.calls.releaseAuthAlert).toHaveLength(1)
  })

  it('a sign-in alert that resolves true still holds the window for the hour', async () => {
    const d = createLedgerDouble({ gnet: { agreedAmountEur: 120 } })
    await planConfirmed(d)
    const send = vi.fn().mockRejectedValue(new GnetTokenError('AUTH_FAILED', 'rejected'))
    const { deps, alerts } = setup(d, send)

    await drainGnetPushes(d.bookingId, { source: 'after', deps })
    d.advance(61_000)
    await drainGnetPushes(d.bookingId, { source: 'retry', deps })

    expect(alerts.signin).toHaveBeenCalledTimes(1)
    expect(d.calls.releaseAuthAlert).toHaveLength(0)
  })

  it('a release that fails changes nothing for the drain', async () => {
    const d = createLedgerDouble({ gnet: { agreedAmountEur: 120 } })
    await planConfirmed(d)
    const send = vi.fn().mockRejectedValue(new GnetTokenError('AUTH_FAILED', 'rejected'))
    const { deps, alerts } = setup(d, send)
    alerts.signin.mockResolvedValue(false)
    vi.spyOn(d.ledger, 'releaseAuthAlert').mockRejectedValue(new Error('db down'))
    const r = await drainGnetPushes(d.bookingId, { source: 'after', deps })
    expect(r.stop.reason).toBe('failed')
  })

  it('an exhausted alert that resolves false logs one line with the booking id and the code; the result is unchanged', async () => {
    const d = createLedgerDouble({ gnet: { agreedAmountEur: 120 } })
    await planConfirmed(d)
    const { deps, alerts } = setup(d, vi.fn().mockRejectedValue(new Error('GNet down')))
    alerts.exhausted.mockResolvedValue(false)

    let last
    for (let n = 1; n <= 6; n += 1) {
      last = await drainGnetPushes(d.bookingId, { source: 'retry', deps })
      d.advance(61_000)
    }

    expect(last?.stop.reason).toBe('exhausted')
    expect(last?.stop.exhausted).toBe(true)
    const lines = loggedLines().filter((l: string) => l.includes('exhausted alert not sent'))
    expect(lines).toHaveLength(1)
    expect(lines[0]).toBe(`[gnet-push] exhausted alert not sent booking=${d.bookingId} code=CONFIRMED`)
  })

  it('a not_queued alert that resolves false logs one line with the booking id', async () => {
    const d = createLedgerDouble({ gnet: { agreedAmountEur: 120 } })
    const { deps, alerts } = setup(d, vi.fn())
    alerts.notQueued.mockResolvedValue(false)
    deps.loadBookingReference = vi.fn().mockResolvedValue('PRG-1')
    deps.ledger = { ...d.ledger, plan: vi.fn().mockRejectedValue(new Error('db down')) }
    deps.enqueue = vi.fn().mockResolvedValue('error')

    await pushGnetForTransition(
      { bookingId: d.bookingId, bookingSource: 'gnet', status: 'cancelled', amountEur: 120, logTag: '[t]' },
      deps,
    )

    expect(alerts.notQueued).toHaveBeenCalledTimes(1)
    const lines = loggedLines().filter((l: string) => l.includes('not_queued alert not sent'))
    expect(lines).toHaveLength(1)
    expect(lines[0]).toBe(`[gnet-push] not_queued alert not sent booking=${d.bookingId} code=CANCEL`)
  })
})

describe('GNet login outage versus refusal, end to end (review WR-08)', () => {
  function stubLogin(core: () => Response | Promise<Response>) {
    vi.stubEnv('GNET_UID', 'test-uid')
    vi.stubEnv('GNET_PW', 'test-pw')
    vi.stubEnv('GNET_GRIDDID', 'grid-1')
    vi.stubEnv('UPSTASH_REDIS_REST_URL', '')
    vi.stubEnv('UPSTASH_REDIS_REST_TOKEN', '')
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (String(url).includes('getToken2')) return new Response(JSON.stringify('Unauthorized'), { status: 200 })
      return core()
    }))
  }

  afterEach(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
  })

  it('a Core login outage is not a sign-in refusal: failed with a retry time, no claim, no mail', async () => {
    stubLogin(() => new Response('upstream down', { status: 503 }))
    const d = createLedgerDouble({ gnet: { agreedAmountEur: 120 } })
    await planConfirmed(d)
    const { deps, alerts } = setup(d, pushGnetStatus)
    const claim = vi.spyOn(d.ledger, 'claimAuthAlert')

    const r = await drainGnetPushes(d.bookingId, { source: 'after', deps })

    expect(r.stop.reason).toBe('failed')
    expect(r.stop.nextAttemptAt).toEqual(expect.any(String))
    expect(d.rows[0]).toMatchObject({ state: 'failed', failed_attempts: 1 })
    expect(claim).not.toHaveBeenCalled()
    expect(alerts.signin).not.toHaveBeenCalled()
    expect(sendStub).not.toHaveBeenCalled()
  })

  it('a Core login outage that lasts six attempts ends in the exhausted alert naming the last error', async () => {
    stubLogin(() => new Response('upstream down', { status: 503 }))
    const d = createLedgerDouble({ gnet: { agreedAmountEur: 120 } })
    await planConfirmed(d)
    const { deps, alerts } = setup(d, pushGnetStatus)
    for (let n = 1; n <= 6; n += 1) {
      await drainGnetPushes(d.bookingId, { source: 'retry', deps })
      d.advance(61_000)
    }
    expect(alerts.signin).not.toHaveBeenCalled()
    expect(alerts.exhausted).toHaveBeenCalledTimes(1)
    expect(alerts.exhausted.mock.calls[0][0].lastError).toContain('core login returned 503')
  })

  it('a Core login that refuses (401, success false) claims the sign-in alert and sends it once', async () => {
    stubLogin(() => new Response(JSON.stringify({ success: false, message: 'Unauthorized' }), { status: 401 }))
    const d = createLedgerDouble({ gnet: { agreedAmountEur: 120 } })
    await planConfirmed(d)
    const { deps, alerts } = setup(d, pushGnetStatus)
    const claim = vi.spyOn(d.ledger, 'claimAuthAlert')

    const r = await drainGnetPushes(d.bookingId, { source: 'after', deps })

    expect(r.stop.reason).toBe('failed')
    expect(claim).toHaveBeenCalledTimes(1)
    expect(alerts.signin).toHaveBeenCalledTimes(1)
    expect(alerts.signin.mock.calls[0][0]).toBe('GnetTokenError AUTH_FAILED')
  })
})

describe('sendGnetPushAlert, signin kind', () => {
  it('sends one plain-text mail with the sign-in subject and lines of the plan', async () => {
    await sendGnetPushAlert({ kind: 'signin', detail: 'GnetTokenError AUTH_FAILED' })
    expect(sendStub).toHaveBeenCalledTimes(1)
    const mail = sendStub.mock.calls[0][0] as { subject: string; text: string; to: string[] }
    expect(mail.subject).toBe('GNet sign-in refused')
    expect(mail.to).toEqual(['office@example.com'])
    expect(mail).not.toHaveProperty('html')
    expect(mail.text).toContain(
      'GNet refused our sign-in, so status updates to partners are not being delivered. They are retried automatically for a few minutes and stay on the booking with Send again.',
    )
    expect(mail.text).toContain('Detail: GnetTokenError AUTH_FAILED')
    expect(mail.text).toContain(
      'Check the GNet login in the Vercel environment (GNET_UID / GNET_PW). A second-factor prompt on that login breaks it.',
    )
    expect(mail.text).toContain('https://rideprestigo.com/admin/bookings')
  })

  it.each([
    [
      'credentials_missing',
      'GNet login settings missing',
      'GNET_UID or GNET_PW is not set, so status updates to partners are not being delivered. They are retried automatically for a few minutes and stay on the booking with Send again.',
      'Set GNET_UID and GNET_PW in the Vercel environment and redeploy.',
    ],
    [
      'griddid_missing',
      'GNet settings missing: GNET_GRIDDID',
      'GNET_GRIDDID is not set, so status updates to partners are not being delivered. They are retried automatically for a few minutes and stay on the booking with Send again.',
      'Set GNET_GRIDDID in the Vercel environment and redeploy.',
    ],
  ] as const)('cause %s has its own subject, first line and advice, and no refusal wording', async (cause, subject, first, advice) => {
    await sendGnetPushAlert({ kind: 'signin', detail: 'GnetTokenError MISSING_CREDENTIALS', cause })
    const mail = sendStub.mock.calls[0][0] as { subject: string; text: string }
    expect(mail.subject).toBe(subject)
    expect(mail.text).toContain(first)
    expect(mail.text).toContain('Detail: GnetTokenError MISSING_CREDENTIALS')
    expect(mail.text).toContain(advice)
    expect(mail.text).toContain('https://rideprestigo.com/admin/bookings')
    expect(mail.text).not.toContain('GNet refused our sign-in')
    expect(mail.text).not.toContain('second-factor')
  })

  it('cause refused is the 97-11 mail, the same as no cause', async () => {
    await sendGnetPushAlert({ kind: 'signin', detail: 'd', cause: 'refused' })
    await sendGnetPushAlert({ kind: 'signin', detail: 'd' })
    const [a, b] = sendStub.mock.calls.map((c) => c[0] as { subject: string; text: string })
    expect(a).toEqual(b)
    expect(a.subject).toBe('GNet sign-in refused')
  })

  it('T-97-20: neither the stubbed token nor the GNET_PW value reaches the mail text', async () => {
    process.env.GNET_PW = 'super-secret-pw-value'
    const token = 'tok_live_abcdef0123456789'
    const d = createLedgerDouble({ gnet: { agreedAmountEur: 120 } })
    await planConfirmed(d)
    // the error message carries the token and the password, the way a careless upstream could
    const send = vi
      .fn()
      .mockRejectedValue(new GnetTokenError('AUTH_FAILED', `rejected token=${token} pw=super-secret-pw-value`))
    const deps: GnetPushEngineDeps = {
      ledger: d.ledger,
      send,
      sleep: vi.fn().mockResolvedValue(undefined),
      loadContext: d.loadContext,
      loadBookingReference: vi.fn().mockResolvedValue('PRG-1'),
      // the default alerts: through sendGnetPushAlert and the mocked Resend
    }

    await drainGnetPushes(d.bookingId, { source: 'after', deps })

    expect(sendStub).toHaveBeenCalledTimes(1)
    const mail = sendStub.mock.calls[0][0] as { subject: string; text: string }
    const all = `${mail.subject}\n${mail.text}`
    expect(all).not.toContain(token)
    expect(all).not.toContain('super-secret-pw-value')
    expect(mail.text).toContain('Detail: GnetTokenError AUTH_FAILED')
  })

  it('CR/LF in the detail arrives on one line', async () => {
    await sendGnetPushAlert({ kind: 'signin', detail: 'X\r\nBcc: evil@example.com' })
    const text = (sendStub.mock.calls[0][0] as { text: string }).text
    expect(text).toContain('Detail: X Bcc: evil@example.com')
    expect(text.split('\n').some((l) => l.startsWith('Bcc:'))).toBe(false)
  })

  it('returns true on success; without MANAGER_EMAIL it logs and returns false and never throws', async () => {
    await expect(sendGnetPushAlert({ kind: 'signin', detail: 'x' })).resolves.toBe(true)
    sendStub.mockClear()
    delete process.env.MANAGER_EMAIL
    await expect(sendGnetPushAlert({ kind: 'signin', detail: 'x' })).resolves.toBe(false)
    expect(sendStub).not.toHaveBeenCalled()
    expect(errSpy).toHaveBeenCalledWith(expect.stringContaining('MANAGER_EMAIL not set, GNet push alert not sent kind=signin'))
    process.env.MANAGER_EMAIL = 'office@example.com'
    sendStub.mockRejectedValueOnce(new Error('network'))
    await expect(sendGnetPushAlert({ kind: 'signin', detail: 'x' })).resolves.toBe(false)
  })
})

// ── Phase 100 (D-11): the two alerts about a test reservation say so in the subject ───────────────────────────────

describe('"[TEST] " at the start of the push alert subjects (Phase 100, D-11)', () => {
  type PushAlert = Parameters<typeof sendGnetPushAlert>[0]
  const alerts: Array<[string, PushAlert, string]> = [
    [
      'exhausted',
      { kind: 'exhausted', bookingReference: 'PRG-1', code: 'CONFIRMED', lastError: 'GNet down', attempts: 6 },
      'GNet status not delivered: PRG-1',
    ],
    ['not_queued', { kind: 'not_queued', bookingReference: 'PRG-1', code: 'CANCEL' }, 'GNet status not queued: PRG-1'],
  ]
  const mailAt = (n: number) => sendStub.mock.calls[n][0] as { subject: string; text: string }

  it.each(alerts)('%s: prefixed for a test reservation only, the body unchanged', async (_kind, data, subject) => {
    await sendGnetPushAlert({ ...data, isTest: true })
    await sendGnetPushAlert({ ...data, isTest: false })
    await sendGnetPushAlert(data)
    expect([mailAt(0).subject, mailAt(1).subject, mailAt(2).subject]).toEqual([`[TEST] ${subject}`, subject, subject])
    expect(mailAt(0).text).toBe(mailAt(2).text)
    expect(mailAt(1).text).toBe(mailAt(2).text)
  })

  it('the sign-in subject takes the flag like every other subject of the function', async () => {
    await sendGnetPushAlert({ kind: 'signin', detail: 'GnetTokenError AUTH_FAILED', isTest: true })
    expect(mailAt(0).subject).toBe('[TEST] GNet sign-in refused')
  })

  /** Six failed attempts: the sixth raises the exhausted alert. */
  async function exhaust(over: Partial<GnetPushEngineDeps>) {
    const d = createLedgerDouble({ gnet: { agreedAmountEur: 120 } })
    await planConfirmed(d)
    const { deps, alerts: stubs } = setup(d, vi.fn().mockRejectedValue(new Error('GNet down')))
    Object.assign(deps, over)
    let last
    for (let n = 1; n <= 6; n += 1) {
      last = await drainGnetPushes(d.bookingId, { source: 'retry', deps })
      d.advance(61_000)
    }
    return { d, stubs, last }
  }

  /** The plan and the re-plan row both fail: the not-queued alert. */
  async function notQueue(over: Partial<GnetPushEngineDeps>) {
    const d = createLedgerDouble({ gnet: { agreedAmountEur: 120 } })
    const { deps, alerts: stubs } = setup(d, vi.fn())
    deps.ledger = { ...d.ledger, plan: vi.fn().mockRejectedValue(new Error('db down')) }
    deps.enqueue = vi.fn().mockResolvedValue('error')
    Object.assign(deps, over)
    await pushGnetForTransition(
      { bookingId: d.bookingId, bookingSource: 'gnet', status: 'cancelled', amountEur: 120, logTag: '[t]' },
      deps,
    )
    return { d, stubs }
  }

  it('the engine hands the flag of the booking to both alerts', async () => {
    const loadBookingIsTest = vi.fn().mockResolvedValue(true)
    const first = await exhaust({ loadBookingIsTest })
    expect(loadBookingIsTest).toHaveBeenCalledWith(first.d.bookingId)
    expect(first.stubs.exhausted).toHaveBeenCalledWith(expect.objectContaining({ isTest: true }))
    const second = await notQueue({ loadBookingIsTest })
    expect(second.stubs.notQueued).toHaveBeenCalledWith({
      bookingReference: 'PRG-20990510-AAAAAA',
      code: 'CANCEL',
      isTest: true,
    })
  })

  it('a reader that answers false or throws gives no prefix; the alert is still sent and the result unchanged', async () => {
    for (const loadBookingIsTest of [vi.fn().mockResolvedValue(false), vi.fn().mockRejectedValue(new Error('db down'))]) {
      const first = await exhaust({ loadBookingIsTest })
      expect(first.last?.stop.reason).toBe('exhausted')
      expect(first.stubs.exhausted).toHaveBeenCalledTimes(1)
      expect(first.stubs.exhausted.mock.calls[0][0]).not.toHaveProperty('isTest')
      const second = await notQueue({ loadBookingIsTest })
      expect(second.stubs.notQueued).toHaveBeenCalledTimes(1)
      expect(second.stubs.notQueued.mock.calls[0][0]).not.toHaveProperty('isTest')
    }
  })

  it('by default the flag is read by the tolerant reader and reaches the real mail', async () => {
    serveBookingFlag({ data: { is_test: true }, error: null })
    await exhaust({ alerts: {} })
    expect(mockFrom).toHaveBeenCalledWith('bookings')
    expect(mailAt(0).subject).toBe('[TEST] GNet status not delivered: PRG-20990510-AAAAAA')

    sendStub.mockClear()
    await notQueue({ alerts: {} })
    expect(mailAt(0).subject).toBe('[TEST] GNet status not queued: PRG-20990510-AAAAAA')
  })

  it('by default a failed read means no prefix, and only the code is logged', async () => {
    serveBookingFlag({ data: null, error: { code: 'XX001', message: 'secret row text' } })
    await exhaust({ alerts: {} })
    expect(mailAt(0).subject).toBe('GNet status not delivered: PRG-20990510-AAAAAA')
    const logged = JSON.stringify(errSpy.mock.calls)
    expect(logged).toContain('XX001')
    expect(logged).not.toContain('secret row text')
  })
})
