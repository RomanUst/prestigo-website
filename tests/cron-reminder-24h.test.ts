import { describe, it, expect, beforeEach, vi } from 'vitest'

// ── Set CRON_SECRET before any vi.mock calls ───────────────────────────────────
process.env.CRON_SECRET = 'test-cron-secret'

// ── vi.hoisted stubs (must be declared before vi.mock factories) ───────────────

const {
  mockLogEmail,
  mockSendClientReminderEmail,
  mockSendDriverReminderEmail,
  mockFrom,
  mockSelect,
  mockEq,
  mockGte,
  mockLte,
  mockIn,
  mockOrder,
  mockLimit,
  mockBuildPolicyBlock,
} = vi.hoisted(() => ({
  mockLogEmail:                  vi.fn(),
  mockSendClientReminderEmail:   vi.fn(),
  mockSendDriverReminderEmail:   vi.fn(),
  mockFrom:                      vi.fn(),
  mockSelect:                    vi.fn(),
  mockEq:                        vi.fn(),
  mockGte:                       vi.fn(),
  mockLte:                       vi.fn(),
  mockIn:                        vi.fn(),
  mockOrder:                     vi.fn(),
  mockLimit:                     vi.fn(),
  mockBuildPolicyBlock:          vi.fn(),
}))

// ── Module mocks ──────────────────────────────────────────────────────────────

vi.mock('@/lib/supabase', () => ({
  createSupabaseServiceClient: vi.fn(() => ({
    from: mockFrom,
  })),
}))

// Phase 89 plan 89-18: the box and Manage button of a booking that stored a policy ('' otherwise).
vi.mock('@/lib/payments/emails/policy-block', () => ({
  buildPolicyBlockHtml: mockBuildPolicyBlock,
}))

// Plan 96-05: the real driver reminder builder renders the booking the cron hands over (Resend is stubbed).
const { resendSend } = vi.hoisted(() => ({ resendSend: vi.fn() }))
vi.mock('resend', () => ({
  Resend: function MockResend() {
    return { emails: { send: resendSend } }
  },
}))

vi.mock('@/lib/email-log', () => ({
  logEmail: mockLogEmail,
}))

vi.mock('@/lib/email', () => ({
  sendClientReminderEmail: mockSendClientReminderEmail,
  sendDriverReminderEmail: mockSendDriverReminderEmail,
  // Pure function — provide real implementation so route logic works unchanged
  getAcceptedDriver: (assignments: Array<{ status: string; drivers?: unknown }> | null | undefined) => {
    const a = (assignments ?? []).find(da => da.status === 'accepted')
    return a?.drivers
  },
}))

// ── Import route after mocks are set up ──────────────────────────────────────
// NOTE: This import will FAIL (RED) until the route is created in Plan 02.
import { GET } from '@/app/api/cron/reminder-24h/route'

// ── Fixtures ──────────────────────────────────────────────────────────────────

const BASE_BOOKING = {
  id: 'booking-uuid-0001',
  booking_reference: 'PRG-001',
  pickup_date: '2026-04-14',
  pickup_time: '10:00',
  origin_address: 'Václavské náměstí, Prague',
  destination_address: 'Václav Havel Airport Prague',
  vehicle_class: 'business',
  client_email: 'client@example.com',
  client_first_name: 'John',
  client_last_name: 'Doe',
  client_phone: '+420123456789',
  driver_id: null,
  driver_assignments: [],
}

const FLEET_VEHICLE = { make: 'Mercedes-Benz', model: 'E-Class', color: 'Black', plate: '1AB 2345' }
const FLEET_LABEL = 'Mercedes-Benz E-Class, Black, 1AB 2345'

function assignment(over: Record<string, unknown> = {}) {
  return {
    id: 'asg-1',
    status: 'accepted',
    driver_id: 'drv-1',
    created_at: '2026-04-13T08:00:00Z',
    released_at: null,
    drivers: { name: 'Karel Novák', email: 'driver@example.com' },
    fleet_vehicles: FLEET_VEHICLE,
    ...over,
  }
}

const BOOKING_WITH_DRIVER = {
  ...BASE_BOOKING,
  status: 'assigned',
  driver_id: 'drv-1',
  driver_assignments: [assignment()],
}

const PRICING_GLOBALS_FLAGS_ON = {
  notification_flags: { reminder_24h: true, reminder_2h: true },
}

const PRICING_GLOBALS_FLAGS_OFF = {
  notification_flags: { reminder_24h: false, reminder_2h: true },
}

// ── Helper ────────────────────────────────────────────────────────────────────

function makeRequest(authHeader?: string) {
  return new Request('http://localhost/api/cron/reminder-24h', {
    method: 'GET',
    headers: authHeader ? { authorization: authHeader } : {},
  })
}

// ── Setup ─────────────────────────────────────────────────────────────────────

beforeEach(() => {
  vi.clearAllMocks()

  // Default: logEmail allows send
  mockLogEmail.mockResolvedValue(true)

  // Default: the booking stored no policy, so no block
  mockBuildPolicyBlock.mockResolvedValue('')

  // Default chainable query builder
  // pricing_globals → single()
  const mockSingle = vi.fn().mockResolvedValue({ data: PRICING_GLOBALS_FLAGS_ON, error: null })
  const mockEqForPricing = vi.fn().mockReturnValue({ single: mockSingle })
  const mockSelectForPricing = vi.fn().mockReturnValue({ eq: mockEqForPricing })

  // bookings → gte().lte().order().limit()
  mockLimit.mockResolvedValue({ data: [BASE_BOOKING], error: null })
  mockOrder.mockReturnValue({ limit: mockLimit })
  mockLte.mockReturnValue({ order: mockOrder })
  mockGte.mockReturnValue({ lte: mockLte })
  mockIn.mockReturnValue({ gte: mockGte })
  mockSelect.mockReturnValue({ in: mockIn })
  mockEq.mockReturnValue({ select: mockSelect })

  mockFrom.mockImplementation((table: string) => {
    if (table === 'pricing_globals') {
      return { select: mockSelectForPricing }
    }
    if (table === 'bookings') {
      return { select: mockSelect }
    }
    return {}
  })
})

// ── Tests ─────────────────────────────────────────────────────────────────────

describe('NOTIF-04/DRIVER-06: 24h reminder cron', () => {
  it('returns 401 without CRON_SECRET', async () => {
    const res = await GET(makeRequest())
    expect(res.status).toBe(401)
  })

  it('returns 401 with wrong CRON_SECRET', async () => {
    const res = await GET(makeRequest('Bearer wrong-secret'))
    expect(res.status).toBe(401)
  })

  it('skips send when reminder_24h flag is false', async () => {
    // Override pricing_globals to have reminder_24h: false
    const mockSingleOff = vi.fn().mockResolvedValue({ data: PRICING_GLOBALS_FLAGS_OFF, error: null })
    const mockEqOff = vi.fn().mockReturnValue({ single: mockSingleOff })
    const mockSelectOff = vi.fn().mockReturnValue({ eq: mockEqOff })
    mockFrom.mockImplementation((table: string) => {
      if (table === 'pricing_globals') return { select: mockSelectOff }
      if (table === 'bookings') return { select: mockSelect }
      return {}
    })

    const res = await GET(makeRequest('Bearer test-cron-secret'))
    expect(res.status).toBe(200)
    expect(mockSendClientReminderEmail).not.toHaveBeenCalled()
    expect(mockSendDriverReminderEmail).not.toHaveBeenCalled()
  })

  it('skips booking when logEmail returns false (dedup)', async () => {
    mockLogEmail.mockResolvedValue(false)

    const res = await GET(makeRequest('Bearer test-cron-secret'))
    expect(res.status).toBe(200)
    expect(mockSendClientReminderEmail).not.toHaveBeenCalled()
  })

  it('sends client reminder email for qualifying booking', async () => {
    mockLogEmail.mockResolvedValue(true)

    const res = await GET(makeRequest('Bearer test-cron-secret'))
    expect(res.status).toBe(200)
    expect(mockSendClientReminderEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        booking_reference: BASE_BOOKING.booking_reference,
        client_email: BASE_BOOKING.client_email,
      }),
      '24h'
    )
  })

  it('sends driver reminder when driver assigned+accepted', async () => {
    // Override booking list to include booking with driver
    mockLimit.mockResolvedValue({ data: [BOOKING_WITH_DRIVER], error: null })

    const res = await GET(makeRequest('Bearer test-cron-secret'))
    expect(res.status).toBe(200)
    expect(mockSendDriverReminderEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        driver_email: 'driver@example.com',
        driver_name: 'Karel Novák',
      }),
      '24h'
    )
  })

  it('does not send driver reminder when no driver assigned', async () => {
    // BASE_BOOKING has empty driver_assignments
    const res = await GET(makeRequest('Bearer test-cron-secret'))
    expect(res.status).toBe(200)
    expect(mockSendDriverReminderEmail).not.toHaveBeenCalled()
  })

  it('double-run produces no duplicate sends — logEmail dedup', async () => {
    // First run: logEmail returns true → email sent
    // Second run: logEmail returns false → no email
    mockLogEmail
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce(false)

    const res1 = await GET(makeRequest('Bearer test-cron-secret'))
    expect(res1.status).toBe(200)
    expect(mockSendClientReminderEmail).toHaveBeenCalledTimes(1)

    vi.clearAllMocks()
    mockLogEmail.mockResolvedValue(false)
    mockLimit.mockResolvedValue({ data: [BASE_BOOKING], error: null })

    const res2 = await GET(makeRequest('Bearer test-cron-secret'))
    expect(res2.status).toBe(200)
    expect(mockSendClientReminderEmail).not.toHaveBeenCalled()
  })

  it('Phase 89: a booking with a stored policy gets the block in the client mail only, never the driver mail', async () => {
    mockBuildPolicyBlock.mockResolvedValue('<div>POLICY-BLOCK</div>')
    mockLimit.mockResolvedValue({ data: [BOOKING_WITH_DRIVER], error: null })

    const res = await GET(makeRequest('Bearer test-cron-secret'))
    expect(res.status).toBe(200)
    expect(mockBuildPolicyBlock).toHaveBeenCalledWith(expect.objectContaining({ id: BOOKING_WITH_DRIVER.id }))
    expect(mockSendClientReminderEmail.mock.calls[0][0]).toMatchObject({ policyBlockHtml: '<div>POLICY-BLOCK</div>' })
    expect(mockSendDriverReminderEmail.mock.calls[0][0]).not.toHaveProperty('policyBlockHtml')
  })

  it('Phase 89: no stored policy leaves the reminder data unchanged', async () => {
    const res = await GET(makeRequest('Bearer test-cron-secret'))
    expect(res.status).toBe(200)
    expect(mockSendClientReminderEmail.mock.calls[0][0]).not.toHaveProperty('policyBlockHtml')
  })

  it('Phase 89: the query reads the policy columns the block needs', async () => {
    await GET(makeRequest('Bearer test-cron-secret'))
    const columns = String(mockSelect.mock.calls[0][0])
    for (const col of ['locale', 'cancel_policy_version', 'cancel_policy', 'pickup_utc', 'payment_mode', 'amount_eur']) {
      expect(columns).toContain(col)
    }
  })

  // Plan 96-05 (D-06, RECV-04): a driver reminder carries date, route and reference only.
  it('the driver reminder gets no client name or phone and renders with no PASSENGER section', async () => {
    mockLimit.mockResolvedValue({ data: [BOOKING_WITH_DRIVER], error: null })
    const res = await GET(makeRequest('Bearer test-cron-secret'))
    expect(res.status).toBe(200)
    expect(mockSendDriverReminderEmail).toHaveBeenCalledTimes(1)
    const arg = mockSendDriverReminderEmail.mock.calls[0][0]
    expect(arg).not.toHaveProperty('client_first_name')
    expect(arg).not.toHaveProperty('client_last_name')
    expect(arg).not.toHaveProperty('client_phone')
    expect(JSON.stringify(arg)).not.toMatch(/John|Doe|\+420123456789/)

    // Render it with the real builder: no PASSENGER heading, no name, no phone.
    process.env.RESEND_API_KEY = 're_test_key'
    resendSend.mockResolvedValue({ data: { id: 'x' }, error: null })
    const actual = await vi.importActual<typeof import('@/lib/email')>('@/lib/email')
    await actual.sendDriverReminderEmail(arg, '24h')
    const html = String(resendSend.mock.calls[0][0].html)
    expect(html).not.toContain('PASSENGER')
    expect(html).not.toMatch(/John|Doe|\+420123456789/)
    expect(html).toContain(arg.booking_reference)
    expect(html).toContain('Passenger details are in the app. Phone numbers appear one hour before pickup.')
  })

  it('the bookings query no longer selects the client name or phone', async () => {
    
    await GET(makeRequest('Bearer test-cron-secret'))
    const columns = String(mockSelect.mock.calls[0][0])
    expect(columns).not.toMatch(/client_first_name|client_last_name|client_phone/)
    expect(columns).toContain('client_email')
  })

  // ── Phase 98 plan 98-14: fleet vehicle, accepted current assignment, assigned bookings (D-02, D-12, D-23) ──

  it('D-23: the query reads confirmed AND assigned bookings and the embedded fleet assignment', async () => {
    await GET(makeRequest('Bearer test-cron-secret'))
    expect(mockIn).toHaveBeenCalledWith('status', ['confirmed', 'assigned'])
    const columns = String(mockSelect.mock.calls[0][0])
    expect(columns).toContain('fleet_vehicles(make, model, color, plate)')
    expect(columns).toContain('driver_id')
    expect(columns).not.toContain('vehicle_info')
  })

  it('an assigned booking with an accepted current assignment sends the driver name and the full vehicle label', async () => {
    mockLimit.mockResolvedValue({ data: [BOOKING_WITH_DRIVER], error: null })
    await GET(makeRequest('Bearer test-cron-secret'))
    expect(mockSendClientReminderEmail.mock.calls[0][0]).toMatchObject({
      driver_name: 'Karel Novák',
      vehicle_label: FLEET_LABEL,
    })
    expect(mockSendClientReminderEmail.mock.calls[0][1]).toBe('24h')
  })

  it('an embedded fleet vehicle returned as a one-element array is read too', async () => {
    mockLimit.mockResolvedValue({
      data: [{ ...BOOKING_WITH_DRIVER, driver_assignments: [assignment({ fleet_vehicles: [FLEET_VEHICLE], drivers: [{ name: 'Karel Novák', email: 'driver@example.com' }] })] }],
      error: null,
    })
    await GET(makeRequest('Bearer test-cron-secret'))
    expect(mockSendClientReminderEmail.mock.calls[0][0]).toMatchObject({ driver_name: 'Karel Novák', vehicle_label: FLEET_LABEL })
  })

  it('a current assignment still pending sends the client reminder without driver or vehicle, and no driver reminder', async () => {
    mockLimit.mockResolvedValue({
      data: [{ ...BOOKING_WITH_DRIVER, driver_assignments: [assignment({ status: 'pending' })] }],
      error: null,
    })
    await GET(makeRequest('Bearer test-cron-secret'))
    expect(mockSendClientReminderEmail).toHaveBeenCalledTimes(1)
    const arg = mockSendClientReminderEmail.mock.calls[0][0]
    expect(arg.driver_name).toBeUndefined()
    expect(arg.vehicle_label).toBeUndefined()
    expect(mockSendDriverReminderEmail).not.toHaveBeenCalled()
  })

  it('an accepted current assignment without a vehicle sends the driver name and no vehicle label', async () => {
    mockLimit.mockResolvedValue({
      data: [{ ...BOOKING_WITH_DRIVER, driver_assignments: [assignment({ fleet_vehicles: null })] }],
      error: null,
    })
    await GET(makeRequest('Bearer test-cron-secret'))
    const arg = mockSendClientReminderEmail.mock.calls[0][0]
    expect(arg.driver_name).toBe('Karel Novák')
    expect(arg.vehicle_label).toBeUndefined()
  })

  it('R11: an older accepted assignment of a replaced driver is ignored', async () => {
    mockLimit.mockResolvedValue({
      data: [{
        ...BOOKING_WITH_DRIVER,
        driver_id: 'drv-2',
        driver_assignments: [
          assignment({ id: 'asg-old', driver_id: 'drv-1', released_at: '2026-04-13T09:00:00Z', drivers: { name: 'Old Driver', email: 'old@example.com' } }),
          assignment({ id: 'asg-new', driver_id: 'drv-2', status: 'pending', created_at: '2026-04-13T10:00:00Z', drivers: { name: 'New Driver', email: 'new@example.com' } }),
        ],
      }],
      error: null,
    })
    await GET(makeRequest('Bearer test-cron-secret'))
    const arg = mockSendClientReminderEmail.mock.calls[0][0]
    expect(arg.driver_name).toBeUndefined()
    expect(arg.vehicle_label).toBeUndefined()
    expect(mockSendDriverReminderEmail).not.toHaveBeenCalled()
  })

  it('a booking without driver_id shows no driver even when an accepted row exists', async () => {
    mockLimit.mockResolvedValue({ data: [{ ...BOOKING_WITH_DRIVER, driver_id: null }], error: null })
    await GET(makeRequest('Bearer test-cron-secret'))
    expect(mockSendClientReminderEmail.mock.calls[0][0].driver_name).toBeUndefined()
  })

  it('96 D-06: the driver reminder gets no vehicle label and its html has no Vehicle row or car text', async () => {
    mockLimit.mockResolvedValue({ data: [BOOKING_WITH_DRIVER], error: null })
    await GET(makeRequest('Bearer test-cron-secret'))
    const arg = mockSendDriverReminderEmail.mock.calls[0][0]
    expect(arg).not.toHaveProperty('vehicle_label')
    expect(JSON.stringify(arg)).not.toMatch(/E-Class|1AB 2345|Black/)

    process.env.RESEND_API_KEY = 're_test_key'
    resendSend.mockResolvedValue({ data: { id: 'x' }, error: null })
    const actual = await vi.importActual<typeof import('@/lib/email')>('@/lib/email')
    await actual.sendDriverReminderEmail(arg, '24h')
    const html = String(resendSend.mock.calls[0][0].html)
    expect(html).not.toMatch(/Vehicle|E-Class|1AB 2345/)
  })

  it('T-98-38: a vehicle label with markup is escaped in the client html', async () => {
    mockLimit.mockResolvedValue({
      data: [{ ...BOOKING_WITH_DRIVER, driver_assignments: [assignment({ fleet_vehicles: { ...FLEET_VEHICLE, color: '<b>Black</b>' } })] }],
      error: null,
    })
    await GET(makeRequest('Bearer test-cron-secret'))
    const arg = mockSendClientReminderEmail.mock.calls[0][0]

    process.env.RESEND_API_KEY = 're_test_key'
    resendSend.mockResolvedValue({ data: { id: 'x' }, error: null })
    const actual = await vi.importActual<typeof import('@/lib/email')>('@/lib/email')
    await actual.sendClientReminderEmail(arg, '24h')
    const html = String(resendSend.mock.calls[0][0].html)
    expect(html).toContain('Vehicle')
    expect(html).toContain('Mercedes-Benz E-Class, &lt;b&gt;Black&lt;/b&gt;, 1AB 2345')
    expect(html).not.toContain('<b>Black</b>')
  })

  it('UI S13: with a vehicle label the client html shows a Vehicle row, without it only the Name row', async () => {
    process.env.RESEND_API_KEY = 're_test_key'
    resendSend.mockResolvedValue({ data: { id: 'x' }, error: null })
    const actual = await vi.importActual<typeof import('@/lib/email')>('@/lib/email')
    const base = {
      booking_reference: 'PRG-001', pickup_date: '2026-04-14', pickup_time: '10:00',
      origin_address: 'A', destination_address: 'B', vehicle_class: 'business',
      client_email: 'client@example.com', driver_name: 'Karel Novák', driver_email: 'driver@example.com',
    }
    await actual.sendClientReminderEmail({ ...base, vehicle_label: FLEET_LABEL }, '24h')
    const withCar = String(resendSend.mock.calls[0][0].html)
    // The booking-details table already has a 'Vehicle' row for the booked class; the driver section adds a second.
    const vehicleRows = (html: string) => html.split('>Vehicle<').length - 1
    expect(withCar).toContain('YOUR DRIVER')
    expect(withCar).toContain(FLEET_LABEL)

    await actual.sendClientReminderEmail(base, '24h')
    const noCar = String(resendSend.mock.calls[1][0].html)
    expect(noCar).toContain('YOUR DRIVER')
    expect(noCar).toContain('Karel Novák')
    expect(noCar).not.toContain(FLEET_LABEL)
    expect(vehicleRows(withCar)).toBe(vehicleRows(noCar) + 1)
  })

  // ── Phase 98 plan 98-19: CR-01, partner passengers get no client reminder (D-12, D-23) ──

  const PARTNER_BOOKING = {
    ...BOOKING_WITH_DRIVER,
    id: 'booking-uuid-gnet',
    booking_reference: 'GNET-001',
    booking_source: 'gnet',
    client_email: 'noreply@gnet.local',
  }

  it('CR-01: a gnet partner booking gets no client reminder and no client log row, the driver reminder is sent', async () => {
    mockLimit.mockResolvedValue({ data: [PARTNER_BOOKING], error: null })

    const res = await GET(makeRequest('Bearer test-cron-secret'))
    expect(res.status).toBe(200)
    expect(mockSendClientReminderEmail).not.toHaveBeenCalled()
    expect(mockBuildPolicyBlock).not.toHaveBeenCalled()
    expect(mockLogEmail).not.toHaveBeenCalledWith(expect.objectContaining({ recipient: 'noreply@gnet.local' }))
    expect(mockLogEmail).toHaveBeenCalledWith(
      expect.objectContaining({ bookingId: 'booking-uuid-gnet', emailType: 'reminder_24h', recipient: 'driver@example.com' })
    )
    expect(mockSendDriverReminderEmail).toHaveBeenCalledTimes(1)
    expect(mockSendDriverReminderEmail.mock.calls[0][0]).toMatchObject({ driver_email: 'driver@example.com' })
    expect(mockSendDriverReminderEmail.mock.calls[0][1]).toBe('24h')
  })

  it('CR-01: with a site booking and a partner booking in one run, only the site booking gets the client reminder', async () => {
    mockLimit.mockResolvedValue({
      data: [{ ...BOOKING_WITH_DRIVER, booking_source: 'site' }, PARTNER_BOOKING],
      error: null,
    })

    await GET(makeRequest('Bearer test-cron-secret'))
    expect(mockSendClientReminderEmail).toHaveBeenCalledTimes(1)
    expect(mockSendClientReminderEmail.mock.calls[0][0]).toMatchObject({
      booking_reference: BOOKING_WITH_DRIVER.booking_reference,
      client_email: BOOKING_WITH_DRIVER.client_email,
      driver_name: 'Karel Novák',
      vehicle_label: FLEET_LABEL,
    })
    expect(mockLogEmail).not.toHaveBeenCalledWith(expect.objectContaining({ recipient: 'noreply@gnet.local' }))
  })

  it('CR-01: a partner booking with no accepted driver sends nothing at all and is still counted as processed', async () => {
    mockLimit.mockResolvedValue({
      data: [{ ...PARTNER_BOOKING, status: 'confirmed', driver_id: null, driver_assignments: [] }],
      error: null,
    })

    const res = await GET(makeRequest('Bearer test-cron-secret'))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body).toMatchObject({ ok: true, processed: 1, failed: 0 })
    expect(mockLogEmail).not.toHaveBeenCalled()
    expect(mockSendClientReminderEmail).not.toHaveBeenCalled()
    expect(mockSendDriverReminderEmail).not.toHaveBeenCalled()
  })
})

// ── Phase 100 plan 100-12: send-time guard of the driver reminder (D-08, D-09) ─────────────────────────────────────────

describe('D-09: the 24h driver reminder and the test flags', () => {
  // Serves the bookings of the run, the notification flags, the lead purge and the one-column drivers.is_test read.
  function mountFlagged(rows: Array<Record<string, unknown>>, driver: { isTest?: boolean; readFails?: boolean } = {}) {
    mockLimit.mockResolvedValue({ data: rows, error: null })
    const driverEq = vi.fn().mockReturnValue({
      maybeSingle: vi.fn().mockResolvedValue(
        driver.readFails
          ? { data: null, error: { code: '42703' } }
          : { data: { is_test: driver.isTest === true }, error: null },
      ),
    })
    const driverSelect = vi.fn().mockReturnValue({ eq: driverEq })
    mockFrom.mockImplementation((table: string) => {
      if (table === 'pricing_globals') {
        const single = vi.fn().mockResolvedValue({ data: PRICING_GLOBALS_FLAGS_ON, error: null })
        return { select: vi.fn().mockReturnValue({ eq: vi.fn().mockReturnValue({ single }) }) }
      }
      if (table === 'bookings') return { select: mockSelect }
      if (table === 'drivers') return { select: driverSelect }
      return {}
    })
    return { driverSelect, driverEq }
  }

  const TEST_BOOKING = { ...BOOKING_WITH_DRIVER, is_test: true }
  const run = () => GET(makeRequest('Bearer test-cron-secret'))

  it('a test booking with a real driver sends the driver nothing and writes no driver log row', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    const { driverEq } = mountFlagged([TEST_BOOKING], { isTest: false })

    const res = await run()

    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ ok: true, processed: 1, failed: 0 })
    expect(driverEq).toHaveBeenCalledWith('id', 'drv-1')
    expect(mockSendDriverReminderEmail).not.toHaveBeenCalled()
    expect(mockLogEmail).not.toHaveBeenCalledWith(expect.objectContaining({ recipient: 'driver@example.com' }))
    // Phase 104 (O-7): the client of a test booking is no longer reminded; up to Phase 103 he was.
    expect(mockSendClientReminderEmail).not.toHaveBeenCalled()
    expect(log).toHaveBeenCalledWith(
      `[cron/reminder-24h] driver notice skipped booking=${TEST_BOOKING.id} code=test_booking_real_driver`,
    )
    log.mockRestore()
  })

  it('D-08: a test driver on a test booking gets the reminder as usual', async () => {
    mountFlagged([TEST_BOOKING], { isTest: true })
    await run()
    expect(mockSendDriverReminderEmail).toHaveBeenCalledTimes(1)
    expect(mockLogEmail).toHaveBeenCalledWith(
      expect.objectContaining({ emailType: 'reminder_24h', recipient: 'driver@example.com' }),
    )
  })

  it('a real booking with a real driver is reminded as before, with no driver flag read', async () => {
    const { driverSelect } = mountFlagged([{ ...TEST_BOOKING, is_test: false }], { isTest: false })
    await run()
    expect(mockSendDriverReminderEmail).toHaveBeenCalledTimes(1)
    expect(driverSelect).not.toHaveBeenCalled()
  })

  it('a failed driver flag read allows the reminder', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    mountFlagged([TEST_BOOKING], { readFails: true })
    await run()
    expect(mockSendDriverReminderEmail).toHaveBeenCalledTimes(1)
    error.mockRestore()
  })

  it('a skipped test booking does not stop the reminders of the other bookings in the run', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    const real = {
      ...BOOKING_WITH_DRIVER,
      id: 'booking-uuid-0002',
      booking_reference: 'PRG-REAL',
      is_test: false,
    }
    mountFlagged([TEST_BOOKING, real], { isTest: false })

    const res = await run()

    expect(await res.json()).toMatchObject({ ok: true, processed: 2, failed: 0 })
    expect(mockSendDriverReminderEmail).toHaveBeenCalledTimes(1)
    expect(mockSendDriverReminderEmail.mock.calls[0][0]).toMatchObject({ booking_reference: 'PRG-REAL' })
    // Only the real booking's client (Phase 104, O-7).
    expect(mockSendClientReminderEmail).toHaveBeenCalledTimes(1)
    expect(mockSendClientReminderEmail.mock.calls[0][0]).toMatchObject({ booking_reference: 'PRG-REAL' })
    log.mockRestore()
  })

  it('the bookings query reads is_test and never the driver flag', async () => {
    mountFlagged([TEST_BOOKING], { isTest: true })
    await run()
    const columns = String(mockSelect.mock.calls[0][0])
    expect(columns).toMatch(/\bis_test\b/)
    expect(columns).toContain('drivers!inner(name, email)')
  })

  // ── Phase 104 plan 104-16 (O-7, API-08): the client of a test booking ────────────────────────────────────────────────

  const MANUAL_TEST = { ...TEST_BOOKING, booking_source: 'manual' }
  const clientLogRow = expect.objectContaining({ recipient: 'client@example.com' })

  it('O-7: a manual test booking reminds its test driver and sends the client nothing', async () => {
    mountFlagged([MANUAL_TEST], { isTest: true })

    const res = await run()

    expect(await res.json()).toMatchObject({ ok: true, processed: 1, failed: 0 })
    expect(mockSendClientReminderEmail).not.toHaveBeenCalled()
    expect(mockBuildPolicyBlock).not.toHaveBeenCalled()
    expect(mockLogEmail).not.toHaveBeenCalledWith(clientLogRow)
    expect(mockSendDriverReminderEmail).toHaveBeenCalledTimes(1)
  })

  it('O-7: the same manual booking without the mark reminds the client and the driver', async () => {
    mountFlagged([{ ...MANUAL_TEST, is_test: false }])
    await run()
    expect(mockSendClientReminderEmail).toHaveBeenCalledTimes(1)
    expect(mockLogEmail).toHaveBeenCalledWith(clientLogRow)
    expect(mockSendDriverReminderEmail).toHaveBeenCalledTimes(1)
  })

  it.each([undefined, null, 'true', 1])('O-7: only is_test stored as true counts: is_test %j still reminds the client', async (value) => {
    mountFlagged([{ ...MANUAL_TEST, is_test: value }])
    await run()
    expect(mockSendClientReminderEmail).toHaveBeenCalledTimes(1)
  })

  it('a partner booking marked test still reminds only the driver', async () => {
    mountFlagged([{ ...TEST_BOOKING, booking_source: 'gnet' }], { isTest: true })
    await run()
    expect(mockSendClientReminderEmail).not.toHaveBeenCalled()
    expect(mockSendDriverReminderEmail).toHaveBeenCalledTimes(1)
  })
})
