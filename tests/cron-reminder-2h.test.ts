import { describe, it, expect, beforeEach, vi } from 'vitest'

// ── vi.hoisted stubs (must be declared before vi.mock factories) ───────────────

const {
  mockLogEmail,
  mockSendClientReminderEmail,
  mockSendDriverReminderEmail,
  mockReceiverVerify,
  mockFrom,
  mockBuildPolicyBlock,
} = vi.hoisted(() => ({
  mockLogEmail:                  vi.fn(),
  mockSendClientReminderEmail:   vi.fn(),
  mockSendDriverReminderEmail:   vi.fn(),
  mockReceiverVerify:            vi.fn(),
  mockFrom:                      vi.fn(),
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

vi.mock('@upstash/qstash', () => ({
  // Must use regular function (not arrow) so that `new Receiver(...)` works with Reflect.construct
  Receiver: vi.fn().mockImplementation(function () {
    return { verify: mockReceiverVerify }
  }),
  Client: vi.fn().mockImplementation(function () {
    return { publishJSON: vi.fn().mockResolvedValue({ messageId: 'test-msg-id' }) }
  }),
}))

// ── Import route after mocks are set up ──────────────────────────────────────
// NOTE: This import will FAIL (RED) until the route is created in Plan 02.
import { POST } from '@/app/api/cron/reminder-2h/route'

// ── Fixtures ──────────────────────────────────────────────────────────────────

const BASE_BOOKING = {
  id: '00000000-0000-0000-0000-000000000002',
  booking_reference: 'PRG-002',
  status: 'confirmed',
  pickup_date: '2026-04-14',
  pickup_time: '12:00',
  origin_address: 'Václavské náměstí, Prague',
  destination_address: 'Václav Havel Airport Prague',
  vehicle_class: 'business',
  client_email: 'client@example.com',
  client_first_name: 'Jane',
  client_last_name: 'Smith',
  client_phone: '+420987654321',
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
    created_at: '2026-04-14T08:00:00Z',
    released_at: null,
    drivers: { name: 'Pavel Novotný', email: 'driver2@example.com' },
    fleet_vehicles: FLEET_VEHICLE,
    ...over,
  }
}

const BOOKING_WITH_DRIVER = {
  ...BASE_BOOKING,
  driver_id: 'drv-1',
  driver_assignments: [assignment()],
}

const CANCELLED_BOOKING = {
  ...BASE_BOOKING,
  status: 'cancelled',
}

const PRICING_GLOBALS_FLAGS_ON = {
  notification_flags: { reminder_24h: true, reminder_2h: true },
}

const PRICING_GLOBALS_FLAGS_2H_OFF = {
  notification_flags: { reminder_24h: true, reminder_2h: false },
}

// ── Helper ────────────────────────────────────────────────────────────────────

function makeRequest(body: Record<string, unknown> = { booking_id: '00000000-0000-0000-0000-000000000002' }) {
  return new Request('http://localhost/api/cron/reminder-2h', {
    method: 'POST',
    body: JSON.stringify(body),
    headers: {
      'content-type': 'application/json',
      'upstash-signature': 'valid-sig',
    },
  })
}

// ── Setup ─────────────────────────────────────────────────────────────────────

beforeEach(() => {
  vi.clearAllMocks()

  // Default: QStash signature verification passes
  mockReceiverVerify.mockResolvedValue(true)

  // Default: logEmail allows send
  mockLogEmail.mockResolvedValue(true)

  // Default: the booking stored no policy, so no block
  mockBuildPolicyBlock.mockResolvedValue('')

  // Default chainable query builder for pricing_globals
  const mockSinglePricing = vi.fn().mockResolvedValue({ data: PRICING_GLOBALS_FLAGS_ON, error: null })
  const mockEqPricing = vi.fn().mockReturnValue({ single: mockSinglePricing })
  const mockSelectPricing = vi.fn().mockReturnValue({ eq: mockEqPricing })

  // Default: booking query
  const mockSingleBooking = vi.fn().mockResolvedValue({ data: BASE_BOOKING, error: null })
  const mockEqBooking = vi.fn().mockReturnValue({ single: mockSingleBooking })
  const mockSelectBooking = vi.fn().mockReturnValue({ eq: mockEqBooking })

  mockFrom.mockImplementation((table: string) => {
    if (table === 'pricing_globals') return { select: mockSelectPricing }
    if (table === 'bookings') return { select: mockSelectBooking }
    return {}
  })
})

// ── Tests ─────────────────────────────────────────────────────────────────────

describe('NOTIF-05/DRIVER-07: 2h QStash reminder', () => {
  it('returns 401 on invalid QStash signature', async () => {
    mockReceiverVerify.mockRejectedValue(new Error('Invalid signature'))

    const res = await POST(makeRequest())
    expect(res.status).toBe(401)
    expect(mockSendClientReminderEmail).not.toHaveBeenCalled()
  })

  it('skips cancelled booking and returns 200', async () => {
    const mockSingleCancelled = vi.fn().mockResolvedValue({ data: CANCELLED_BOOKING, error: null })
    const mockEqCancelled = vi.fn().mockReturnValue({ single: mockSingleCancelled })
    const mockSelectCancelled = vi.fn().mockReturnValue({ eq: mockEqCancelled })

    mockFrom.mockImplementation((table: string) => {
      if (table === 'pricing_globals') {
        const single = vi.fn().mockResolvedValue({ data: PRICING_GLOBALS_FLAGS_ON, error: null })
        const eq = vi.fn().mockReturnValue({ single })
        return { select: vi.fn().mockReturnValue({ eq }) }
      }
      if (table === 'bookings') return { select: mockSelectCancelled }
      return {}
    })

    const res = await POST(makeRequest())
    expect(res.status).toBe(200)
    expect(mockSendClientReminderEmail).not.toHaveBeenCalled()
    const body = await res.json()
    expect(body.skipped).toBe(true)
  })

  it('skips when reminder_2h flag is false', async () => {
    const mockSingleOff = vi.fn().mockResolvedValue({ data: PRICING_GLOBALS_FLAGS_2H_OFF, error: null })
    const mockEqOff = vi.fn().mockReturnValue({ single: mockSingleOff })
    mockFrom.mockImplementation((table: string) => {
      if (table === 'pricing_globals') return { select: vi.fn().mockReturnValue({ eq: mockEqOff }) }
      if (table === 'bookings') {
        const single = vi.fn().mockResolvedValue({ data: BASE_BOOKING, error: null })
        const eq = vi.fn().mockReturnValue({ single })
        return { select: vi.fn().mockReturnValue({ eq }) }
      }
      return {}
    })

    const res = await POST(makeRequest())
    expect(res.status).toBe(200)
    expect(mockSendClientReminderEmail).not.toHaveBeenCalled()
  })

  it('skips when logEmail returns false (dedup)', async () => {
    mockLogEmail.mockResolvedValue(false)

    const res = await POST(makeRequest())
    expect(res.status).toBe(200)
    expect(mockSendClientReminderEmail).not.toHaveBeenCalled()
  })

  it('sends client 2h reminder for confirmed booking', async () => {
    const res = await POST(makeRequest())
    expect(res.status).toBe(200)
    expect(mockSendClientReminderEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        booking_reference: BASE_BOOKING.booking_reference,
        client_email: BASE_BOOKING.client_email,
      }),
      '2h'
    )
  })

  it('sends driver 2h reminder when driver assigned+accepted', async () => {
    const mockSingleWithDriver = vi.fn().mockResolvedValue({ data: BOOKING_WITH_DRIVER, error: null })
    const mockEqWithDriver = vi.fn().mockReturnValue({ single: mockSingleWithDriver })
    mockFrom.mockImplementation((table: string) => {
      if (table === 'pricing_globals') {
        const single = vi.fn().mockResolvedValue({ data: PRICING_GLOBALS_FLAGS_ON, error: null })
        const eq = vi.fn().mockReturnValue({ single })
        return { select: vi.fn().mockReturnValue({ eq }) }
      }
      if (table === 'bookings') return { select: vi.fn().mockReturnValue({ eq: mockEqWithDriver }) }
      return {}
    })

    const res = await POST(makeRequest())
    expect(res.status).toBe(200)
    expect(mockSendDriverReminderEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        driver_email: 'driver2@example.com',
        driver_name: 'Pavel Novotný',
      }),
      '2h'
    )
  })

  it('does not send driver 2h reminder when no driver assigned', async () => {
    // BASE_BOOKING has empty driver_assignments
    const res = await POST(makeRequest())
    expect(res.status).toBe(200)
    expect(mockSendDriverReminderEmail).not.toHaveBeenCalled()
  })

  it('Phase 89: a booking with a stored policy gets the block in the client mail only, never the driver mail', async () => {
    mockBuildPolicyBlock.mockResolvedValue('<div>POLICY-BLOCK</div>')
    const mockSingleWithDriver = vi.fn().mockResolvedValue({ data: BOOKING_WITH_DRIVER, error: null })
    const mockEqWithDriver = vi.fn().mockReturnValue({ single: mockSingleWithDriver })
    mockFrom.mockImplementation((table: string) => {
      if (table === 'pricing_globals') {
        const single = vi.fn().mockResolvedValue({ data: PRICING_GLOBALS_FLAGS_ON, error: null })
        const eq = vi.fn().mockReturnValue({ single })
        return { select: vi.fn().mockReturnValue({ eq }) }
      }
      if (table === 'bookings') return { select: vi.fn().mockReturnValue({ eq: mockEqWithDriver }) }
      return {}
    })

    const res = await POST(makeRequest())
    expect(res.status).toBe(200)
    expect(mockBuildPolicyBlock).toHaveBeenCalledWith(expect.objectContaining({ id: BASE_BOOKING.id }))
    expect(mockSendClientReminderEmail.mock.calls[0][0]).toMatchObject({ policyBlockHtml: '<div>POLICY-BLOCK</div>' })
    expect(mockSendDriverReminderEmail.mock.calls[0][0]).not.toHaveProperty('policyBlockHtml')
  })

  it('Phase 89: no stored policy leaves the reminder data unchanged', async () => {
    const res = await POST(makeRequest())
    expect(res.status).toBe(200)
    expect(mockSendClientReminderEmail.mock.calls[0][0]).not.toHaveProperty('policyBlockHtml')
  })

  it('Phase 89: a deduplicated reminder builds no block', async () => {
    mockLogEmail.mockResolvedValue(false)
    await POST(makeRequest())
    expect(mockBuildPolicyBlock).not.toHaveBeenCalled()
  })

  // Plan 96-05 (D-06, RECV-04): a driver reminder carries date, route and reference only.
  it('the driver reminder gets no client name or phone and renders with no PASSENGER section', async () => {
    const mockSingleWithDriver = vi.fn().mockResolvedValue({ data: BOOKING_WITH_DRIVER, error: null })
    const mockEqWithDriver = vi.fn().mockReturnValue({ single: mockSingleWithDriver })
    const selectSpy = vi.fn().mockReturnValue({ eq: mockEqWithDriver })
    mockFrom.mockImplementation((table: string) => {
      if (table === 'pricing_globals') {
        const single = vi.fn().mockResolvedValue({ data: PRICING_GLOBALS_FLAGS_ON, error: null })
        const eq = vi.fn().mockReturnValue({ single })
        return { select: vi.fn().mockReturnValue({ eq }) }
      }
      if (table === 'bookings') return { select: selectSpy }
      return {}
    })
    const res = await POST(makeRequest())
    expect(res.status).toBe(200)
    expect(mockSendDriverReminderEmail).toHaveBeenCalledTimes(1)
    const arg = mockSendDriverReminderEmail.mock.calls[0][0]
    expect(arg).not.toHaveProperty('client_first_name')
    expect(arg).not.toHaveProperty('client_last_name')
    expect(arg).not.toHaveProperty('client_phone')
    expect(JSON.stringify(arg)).not.toMatch(/Jane|Smith|\+420987654321/)

    // Render it with the real builder: no PASSENGER heading, no name, no phone.
    process.env.RESEND_API_KEY = 're_test_key'
    resendSend.mockResolvedValue({ data: { id: 'x' }, error: null })
    const actual = await vi.importActual<typeof import('@/lib/email')>('@/lib/email')
    await actual.sendDriverReminderEmail(arg, '2h')
    const html = String(resendSend.mock.calls[0][0].html)
    expect(html).not.toContain('PASSENGER')
    expect(html).not.toMatch(/Jane|Smith|\+420987654321/)
    expect(html).toContain(arg.booking_reference)
    expect(html).toContain('Passenger details are in the app. Phone numbers appear one hour before pickup.')
  })

  it('the bookings query no longer selects the client name or phone', async () => {
    const mockSingleWithDriver = vi.fn().mockResolvedValue({ data: BOOKING_WITH_DRIVER, error: null })
    const mockEqWithDriver = vi.fn().mockReturnValue({ single: mockSingleWithDriver })
    const selectSpy = vi.fn().mockReturnValue({ eq: mockEqWithDriver })
    mockFrom.mockImplementation((table: string) => {
      if (table === 'pricing_globals') {
        const single = vi.fn().mockResolvedValue({ data: PRICING_GLOBALS_FLAGS_ON, error: null })
        const eq = vi.fn().mockReturnValue({ single })
        return { select: vi.fn().mockReturnValue({ eq }) }
      }
      if (table === 'bookings') return { select: selectSpy }
      return {}
    })
    await POST(makeRequest())
    const columns = String(selectSpy.mock.calls[0][0])
    expect(columns).not.toMatch(/client_first_name|client_last_name|client_phone/)
    expect(columns).toContain('client_email')
  })

  // ── Phase 98 plan 98-14: assigned bookings, fleet vehicle, accepted current assignment (D-02, D-12, D-23) ──

  // Mounts one booking row for the bookings query and returns the select spy.
  function mountBooking(row: Record<string, unknown>) {
    const single = vi.fn().mockResolvedValue({ data: row, error: null })
    const selectSpy = vi.fn().mockReturnValue({ eq: vi.fn().mockReturnValue({ single }) })
    mockFrom.mockImplementation((table: string) => {
      if (table === 'pricing_globals') {
        const flagSingle = vi.fn().mockResolvedValue({ data: PRICING_GLOBALS_FLAGS_ON, error: null })
        return { select: vi.fn().mockReturnValue({ eq: vi.fn().mockReturnValue({ single: flagSingle }) }) }
      }
      if (table === 'bookings') return { select: selectSpy }
      return {}
    })
    return selectSpy
  }

  it('D-23: an assigned booking is no longer skipped and gets the client reminder', async () => {
    mountBooking({ ...BASE_BOOKING, status: 'assigned' })
    const res = await POST(makeRequest())
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true })
    expect(mockSendClientReminderEmail).toHaveBeenCalledTimes(1)
  })

  it.each(['pending', 'cancelled', 'completed'])('a %s booking is skipped with not_confirmed_or_assigned', async (status) => {
    mountBooking({ ...BASE_BOOKING, status })
    const res = await POST(makeRequest())
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true, skipped: true, reason: 'not_confirmed_or_assigned' })
    expect(mockSendClientReminderEmail).not.toHaveBeenCalled()
    expect(mockSendDriverReminderEmail).not.toHaveBeenCalled()
  })

  it('the query reads the embedded fleet assignment and driver_id, with no free-text vehicle column', async () => {
    const selectSpy = mountBooking({ ...BOOKING_WITH_DRIVER, status: 'assigned' })
    await POST(makeRequest())
    const columns = String(selectSpy.mock.calls[0][0])
    expect(columns).toContain('fleet_vehicles(make, model, color, plate)')
    expect(columns).toContain('driver_id')
    expect(columns).not.toContain('vehicle_info')
  })

  it('an assigned booking with an accepted current assignment sends the driver name and the full vehicle label', async () => {
    mountBooking({ ...BOOKING_WITH_DRIVER, status: 'assigned' })
    await POST(makeRequest())
    expect(mockSendClientReminderEmail.mock.calls[0][0]).toMatchObject({
      driver_name: 'Pavel Novotný',
      vehicle_label: FLEET_LABEL,
    })
    expect(mockSendClientReminderEmail.mock.calls[0][1]).toBe('2h')
  })

  it('a current assignment still pending sends the client reminder without driver or vehicle, and no driver reminder', async () => {
    mountBooking({ ...BOOKING_WITH_DRIVER, status: 'assigned', driver_assignments: [assignment({ status: 'pending' })] })
    await POST(makeRequest())
    const arg = mockSendClientReminderEmail.mock.calls[0][0]
    expect(arg.driver_name).toBeUndefined()
    expect(arg.vehicle_label).toBeUndefined()
    expect(mockSendDriverReminderEmail).not.toHaveBeenCalled()
  })

  it('an accepted current assignment without a vehicle sends the driver name and no vehicle label', async () => {
    mountBooking({ ...BOOKING_WITH_DRIVER, driver_assignments: [assignment({ fleet_vehicles: null })] })
    await POST(makeRequest())
    const arg = mockSendClientReminderEmail.mock.calls[0][0]
    expect(arg.driver_name).toBe('Pavel Novotný')
    expect(arg.vehicle_label).toBeUndefined()
  })

  it('R11: an older accepted assignment of a replaced driver is ignored', async () => {
    mountBooking({
      ...BOOKING_WITH_DRIVER,
      driver_id: 'drv-2',
      driver_assignments: [
        assignment({ id: 'asg-old', driver_id: 'drv-1', released_at: '2026-04-14T09:00:00Z' }),
        assignment({ id: 'asg-new', driver_id: 'drv-2', status: 'pending', created_at: '2026-04-14T10:00:00Z', drivers: { name: 'New Driver', email: 'new@example.com' } }),
      ],
    })
    await POST(makeRequest())
    const arg = mockSendClientReminderEmail.mock.calls[0][0]
    expect(arg.driver_name).toBeUndefined()
    expect(arg.vehicle_label).toBeUndefined()
    expect(mockSendDriverReminderEmail).not.toHaveBeenCalled()
  })

  it('96 D-06: the driver reminder gets no vehicle label and its html has no vehicle', async () => {
    mountBooking(BOOKING_WITH_DRIVER)
    await POST(makeRequest())
    const arg = mockSendDriverReminderEmail.mock.calls[0][0]
    expect(arg).not.toHaveProperty('vehicle_label')
    expect(JSON.stringify(arg)).not.toMatch(/E-Class|1AB 2345|Black/)

    process.env.RESEND_API_KEY = 're_test_key'
    resendSend.mockResolvedValue({ data: { id: 'x' }, error: null })
    const actual = await vi.importActual<typeof import('@/lib/email')>('@/lib/email')
    await actual.sendDriverReminderEmail(arg, '2h')
    const html = String(resendSend.mock.calls[0][0].html)
    expect(html).not.toMatch(/Vehicle|E-Class|1AB 2345/)
  })

  it('T-98-38: a vehicle label with markup is escaped in the client html', async () => {
    mountBooking({ ...BOOKING_WITH_DRIVER, driver_assignments: [assignment({ fleet_vehicles: { ...FLEET_VEHICLE, model: '<i>E</i>' } })] })
    await POST(makeRequest())
    const arg = mockSendClientReminderEmail.mock.calls[0][0]

    process.env.RESEND_API_KEY = 're_test_key'
    resendSend.mockResolvedValue({ data: { id: 'x' }, error: null })
    const actual = await vi.importActual<typeof import('@/lib/email')>('@/lib/email')
    await actual.sendClientReminderEmail(arg, '2h')
    const html = String(resendSend.mock.calls[0][0].html)
    expect(html).toContain('Mercedes-Benz &lt;i&gt;E&lt;/i&gt;, Black, 1AB 2345')
    expect(html).not.toContain('<i>E</i>')
  })

  // ── Phase 98 plan 98-19: CR-01, partner passengers get no client reminder (D-12, D-23) ──

  const PARTNER_BOOKING = {
    ...BOOKING_WITH_DRIVER,
    booking_source: 'gnet',
    client_email: 'noreply@gnet.local',
  }

  it('CR-01: a gnet partner booking in status assigned gets no client reminder, no client log row, no policy block; the driver reminder is sent', async () => {
    mountBooking({ ...PARTNER_BOOKING, status: 'assigned' })
    const res = await POST(makeRequest())
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true })
    expect(mockSendClientReminderEmail).not.toHaveBeenCalled()
    expect(mockBuildPolicyBlock).not.toHaveBeenCalled()
    expect(mockLogEmail).not.toHaveBeenCalledWith(expect.objectContaining({ recipient: 'noreply@gnet.local' }))
    expect(mockLogEmail).toHaveBeenCalledWith(
      expect.objectContaining({ emailType: 'reminder_2h', recipient: 'driver2@example.com' })
    )
    expect(mockSendDriverReminderEmail).toHaveBeenCalledTimes(1)
    expect(mockSendDriverReminderEmail.mock.calls[0][0]).toMatchObject({ driver_email: 'driver2@example.com' })
    expect(mockSendDriverReminderEmail.mock.calls[0][1]).toBe('2h')
  })

  it('CR-01: a gnet partner booking in status confirmed with no driver answers 200 and sends nothing', async () => {
    mountBooking({ ...BASE_BOOKING, booking_source: 'gnet', client_email: 'noreply@gnet.local', status: 'confirmed' })
    const res = await POST(makeRequest())
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true })
    expect(mockLogEmail).not.toHaveBeenCalled()
    expect(mockSendClientReminderEmail).not.toHaveBeenCalled()
    expect(mockSendDriverReminderEmail).not.toHaveBeenCalled()
  })

  it('CR-01: a site booking in status assigned still gets the client reminder with the vehicle line', async () => {
    mountBooking({ ...BOOKING_WITH_DRIVER, booking_source: 'site', status: 'assigned' })
    await POST(makeRequest())
    expect(mockSendClientReminderEmail).toHaveBeenCalledTimes(1)
    expect(mockSendClientReminderEmail.mock.calls[0][0]).toMatchObject({
      client_email: 'client@example.com',
      driver_name: 'Pavel Novotný',
      vehicle_label: FLEET_LABEL,
    })
  })
})

// ── Phase 100 plan 100-12: send-time guard of the driver reminder (D-08, D-09) ─────────────────────────────────────────

describe('D-09: the 2h driver reminder and the test flags', () => {
  // Serves the booking, the notification flags and the one-column drivers.is_test read of the rule.
  function mountFlagged(row: Record<string, unknown>, driver: { isTest?: boolean; readFails?: boolean } = {}) {
    const bookingSelect = vi.fn().mockReturnValue({
      eq: vi.fn().mockReturnValue({ single: vi.fn().mockResolvedValue({ data: row, error: null }) }),
    })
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
      if (table === 'bookings') return { select: bookingSelect }
      if (table === 'drivers') return { select: driverSelect }
      return {}
    })
    return { bookingSelect, driverSelect, driverEq }
  }

  const TEST_BOOKING = { ...BOOKING_WITH_DRIVER, status: 'assigned', is_test: true }

  it('a test booking with a real driver sends the driver nothing and writes no driver log row', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    const { driverEq } = mountFlagged(TEST_BOOKING, { isTest: false })

    const res = await POST(makeRequest())

    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true })
    expect(driverEq).toHaveBeenCalledWith('id', 'drv-1')
    expect(mockSendDriverReminderEmail).not.toHaveBeenCalled()
    expect(mockLogEmail).not.toHaveBeenCalledWith(expect.objectContaining({ recipient: 'driver2@example.com' }))
    // Phase 104 (O-7): the client of a test booking is no longer reminded; up to Phase 103 he was.
    expect(mockSendClientReminderEmail).not.toHaveBeenCalled()
    expect(log).toHaveBeenCalledWith(
      `[cron/reminder-2h] driver notice skipped booking=${TEST_BOOKING.id} code=test_booking_real_driver`,
    )
    log.mockRestore()
  })

  it('D-08: a test driver on a test booking gets the reminder as usual', async () => {
    mountFlagged(TEST_BOOKING, { isTest: true })
    await POST(makeRequest())
    expect(mockSendDriverReminderEmail).toHaveBeenCalledTimes(1)
    expect(mockLogEmail).toHaveBeenCalledWith(
      expect.objectContaining({ emailType: 'reminder_2h', recipient: 'driver2@example.com' }),
    )
  })

  it('a real booking with a real driver is reminded as before, with no driver flag read', async () => {
    const { driverSelect } = mountFlagged({ ...TEST_BOOKING, is_test: false }, { isTest: false })
    await POST(makeRequest())
    expect(mockSendDriverReminderEmail).toHaveBeenCalledTimes(1)
    expect(driverSelect).not.toHaveBeenCalled()
  })

  it('a failed driver flag read allows the reminder', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    mountFlagged(TEST_BOOKING, { readFails: true })
    await POST(makeRequest())
    expect(mockSendDriverReminderEmail).toHaveBeenCalledTimes(1)
    error.mockRestore()
  })

  it('the bookings query reads is_test and never the driver flag', async () => {
    const { bookingSelect } = mountFlagged(TEST_BOOKING, { isTest: true })
    await POST(makeRequest())
    const columns = String(bookingSelect.mock.calls[0][0])
    expect(columns).toMatch(/\bis_test\b/)
    expect(columns).toContain('drivers!inner(name, email)')
  })

  // ── Phase 104 plan 104-16 (O-7, API-08): the client of a test booking ────────────────────────────────────────────────

  const MANUAL_TEST = { ...TEST_BOOKING, booking_source: 'manual' }
  const clientLogRow = expect.objectContaining({ recipient: 'client@example.com' })

  it('O-7: a manual test booking reminds its test driver and sends the client nothing', async () => {
    mountFlagged(MANUAL_TEST, { isTest: true })

    const res = await POST(makeRequest())

    expect(await res.json()).toEqual({ ok: true })
    expect(mockSendClientReminderEmail).not.toHaveBeenCalled()
    expect(mockBuildPolicyBlock).not.toHaveBeenCalled()
    expect(mockLogEmail).not.toHaveBeenCalledWith(clientLogRow)
    expect(mockSendDriverReminderEmail).toHaveBeenCalledTimes(1)
  })

  it('O-7: the same manual booking without the mark reminds the client and the driver', async () => {
    mountFlagged({ ...MANUAL_TEST, is_test: false })
    await POST(makeRequest())
    expect(mockSendClientReminderEmail).toHaveBeenCalledTimes(1)
    expect(mockLogEmail).toHaveBeenCalledWith(clientLogRow)
    expect(mockSendDriverReminderEmail).toHaveBeenCalledTimes(1)
  })

  it.each([undefined, null, 'true', 1])('O-7: only is_test stored as true counts: is_test %j still reminds the client', async (value) => {
    mountFlagged({ ...MANUAL_TEST, is_test: value })
    await POST(makeRequest())
    expect(mockSendClientReminderEmail).toHaveBeenCalledTimes(1)
  })

  it('a partner booking marked test still reminds only the driver', async () => {
    mountFlagged({ ...TEST_BOOKING, booking_source: 'gnet' }, { isTest: true })
    await POST(makeRequest())
    expect(mockSendClientReminderEmail).not.toHaveBeenCalled()
    expect(mockSendDriverReminderEmail).toHaveBeenCalledTimes(1)
  })
})
