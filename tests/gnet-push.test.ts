// @vitest-environment node
/**
 * Phase 97 (plan 97-04): entry-point guards of pushGnetForTransition and the RPC wiring of the
 * default ledger. The claim-then-push model this file used to cover is gone; the order, once-only,
 * back-fill, terminal-code, retry and exhausted rules are tested in tests/gnet-push-engine.test.ts
 * (against the in-memory ledger that follows migration 111). Here the real createGnetPushLedger runs
 * against a mocked Supabase client, so the RPC names and parameter names are pinned.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'

const { mockPushGnetStatus, mockRpc, mockFrom, mockPublish, mockEnqueue } = vi.hoisted(() => ({
  mockPushGnetStatus: vi.fn(),
  mockRpc: vi.fn(),
  mockFrom: vi.fn(),
  mockPublish: vi.fn(),
  mockEnqueue: vi.fn(),
}))

vi.mock('@/lib/gnet-client', async (importActual) => {
  const actual = await importActual<typeof import('@/lib/gnet-client')>()
  return { ...actual, pushGnetStatus: mockPushGnetStatus }
})

vi.mock('@/lib/supabase', () => ({
  createSupabaseServiceClient: () => ({ rpc: mockRpc, from: mockFrom }),
}))

vi.mock('@/lib/outbox', async (importActual) => ({
  ...(await importActual<typeof import('@/lib/outbox')>()),
  publishOutboxDispatch: mockPublish,
  enqueueOutboxEventOutcome: mockEnqueue,
}))

import { createGnetPushLedger, drainGnetPushes, pushGnetForTransition, type GnetSendContext } from '@/lib/gnet-push'

const BOOKING_ID = 'a1b2c3d4-e5f6-4789-a1b2-c3d4e5f6a7b8'

function push(status: string, bookingSource: string | null = 'gnet', kind?: 'status' | 'update') {
  return pushGnetForTransition(
    {
      bookingId: BOOKING_ID,
      bookingSource,
      status,
      amountEur: 120,
      logTag: '[test-push]',
      kind,
    },
    // The plan retry waits 500 ms between attempts; the tests do not.
    { sleep: async () => undefined },
  )
}

let errSpy: ReturnType<typeof vi.spyOn>

beforeEach(() => {
  vi.clearAllMocks()
  mockPublish.mockResolvedValue(true)
  mockEnqueue.mockResolvedValue('inserted')
  errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  errSpy.mockRestore()
})

describe('pushGnetForTransition entry guards', () => {
  it('a non-GNet booking makes no RPC and no push', async () => {
    await push('en_route', 'online')
    await push('en_route', null)
    expect(mockRpc).not.toHaveBeenCalled()
    expect(mockFrom).not.toHaveBeenCalled()
    expect(mockPushGnetStatus).not.toHaveBeenCalled()
  })

  it.each(['pending', 'unpaid'])('status %s has no GNet mapping: no RPC and no push', async (status) => {
    await push(status)
    expect(mockRpc).not.toHaveBeenCalled()
    expect(mockPushGnetStatus).not.toHaveBeenCalled()
  })

  it('an RPC error never rejects into the caller: the plan is tried three times, then one re-plan row is queued', async () => {
    mockRpc.mockResolvedValue({ data: null, error: { code: '57014', message: 'db down' } })

    await expect(push('en_route')).resolves.toBeUndefined()

    expect(mockRpc).toHaveBeenCalledTimes(3)
    expect(mockRpc.mock.calls.every((c) => c[0] === 'gnet_push_plan')).toBe(true)
    expect(mockPushGnetStatus).not.toHaveBeenCalled()
    expect(mockEnqueue).toHaveBeenCalledTimes(1)
    expect(mockEnqueue.mock.calls[0][0]).toMatchObject({
      eventType: 'gnet.push',
      aggregateType: 'booking',
      aggregateId: BOOKING_ID,
    })
    expect((mockEnqueue.mock.calls[0][0] as { idempotencyKey: string }).idempotencyKey).toMatch(/:p\d{10}$/)
    expect(mockPublish).toHaveBeenCalledTimes(1)
    const planFailed = errSpy.mock.calls.map((c: unknown[]) => String(c[0])).filter((l: string) => l.includes('[test-push] plan failed'))
    expect(planFailed).toHaveLength(3)
  })

  it('an RPC that throws never rejects either', async () => {
    mockRpc.mockRejectedValue(new Error('socket hang up'))
    await expect(push('en_route')).resolves.toBeUndefined()
    expect(mockPushGnetStatus).not.toHaveBeenCalled()
    expect(mockEnqueue).toHaveBeenCalledTimes(1)
  })

  it('kind update plans with a null target', async () => {
    // plan: nothing delivered yet; the drain that follows finds nothing open
    mockRpc.mockResolvedValueOnce({ data: { planned: 0, reason: 'nothing_delivered', watchdog_key: null }, error: null })
    mockRpc.mockResolvedValueOnce({ data: { row: null, reason: 'nothing_open', code: null, next_attempt_at: null }, error: null })

    await push('assigned', 'gnet', 'update')

    expect(mockRpc).toHaveBeenNthCalledWith(1, 'gnet_push_plan', {
      p_booking_id: BOOKING_ID,
      p_target: null,
      p_kind: 'update',
      p_extras: {},
    })
    expect(mockPushGnetStatus).not.toHaveBeenCalled()
  })
})

describe('createGnetPushLedger RPC wiring', () => {
  it('plan, claim and record call the migration 111 functions with their parameter names', async () => {
    const ledger = createGnetPushLedger()

    mockRpc.mockResolvedValueOnce({ data: { planned: 2, reason: null, watchdog_key: 'gnet.push:x:s1' }, error: null })
    await expect(ledger.plan({ bookingId: BOOKING_ID, target: 'ASSIGNED', kind: 'status', extras: { a: 1 } })).resolves.toEqual({
      planned: 2,
      reason: null,
      watchdogKey: 'gnet.push:x:s1',
    })
    expect(mockRpc).toHaveBeenLastCalledWith('gnet_push_plan', {
      p_booking_id: BOOKING_ID,
      p_target: 'ASSIGNED',
      p_kind: 'status',
      p_extras: { a: 1 },
    })

    const row = { id: 'r1', booking_id: BOOKING_ID, seq: 4, code: 'ASSIGNED', kind: 'status', extras: {}, failed_attempts: 0 }
    mockRpc.mockResolvedValueOnce({ data: { row, reason: null, code: 'ASSIGNED', next_attempt_at: null }, error: null })
    await expect(ledger.claim(BOOKING_ID, 45)).resolves.toEqual({ row, reason: null, code: 'ASSIGNED', nextAttemptAt: null })
    expect(mockRpc).toHaveBeenLastCalledWith('gnet_push_claim', { p_booking_id: BOOKING_ID, p_lease_seconds: 45 })

    mockRpc.mockResolvedValueOnce({
      data: { state: 'failed', failed_attempts: 1, exhausted: false, closed: false, next_attempt_at: '2026-12-18T12:01:00Z' },
      error: null,
    })
    await expect(
      ledger.record({ id: 'r1', result: 'failed', error: 'boom', retrySeconds: 60, maxAutoRetries: 5 }),
    ).resolves.toEqual({ state: 'failed', failedAttempts: 1, exhausted: false, closed: false, nextAttemptAt: '2026-12-18T12:01:00Z', stale: false })
    expect(mockRpc).toHaveBeenLastCalledWith('gnet_push_record', {
      p_id: 'r1',
      p_result: 'failed',
      p_error: 'boom',
      p_retry_seconds: 60,
      p_max_auto_retries: 5,
    })
  })

  it('record passes p_lease_until when given, and maps stale', async () => {
    const ledger = createGnetPushLedger()
    mockRpc.mockResolvedValueOnce({
      data: { state: 'sending', failed_attempts: 0, exhausted: false, closed: false, next_attempt_at: null, stale: true },
      error: null,
    })

    await expect(
      ledger.record({
        id: 'r1',
        result: 'failed',
        error: 'boom',
        retrySeconds: 60,
        maxAutoRetries: 5,
        leaseUntil: '2026-12-18T12:00:45.123456+00:00',
      }),
    ).resolves.toEqual({ state: 'sending', failedAttempts: 0, exhausted: false, closed: false, nextAttemptAt: null, stale: true })
    expect(mockRpc).toHaveBeenLastCalledWith('gnet_push_record', {
      p_id: 'r1',
      p_result: 'failed',
      p_error: 'boom',
      p_retry_seconds: 60,
      p_max_auto_retries: 5,
      p_lease_until: '2026-12-18T12:00:45.123456+00:00',
    })
  })

  it('a direct record without a token sends no p_lease_until key, so the database default applies', async () => {
    const ledger = createGnetPushLedger()
    mockRpc.mockResolvedValueOnce({
      data: { state: 'delivered', failed_attempts: 0, exhausted: false, closed: false, next_attempt_at: null, stale: false },
      error: null,
    })

    await ledger.record({ id: 'r1', result: 'delivered', error: null, retrySeconds: 60, maxAutoRetries: 5 })

    const params = mockRpc.mock.calls[mockRpc.mock.calls.length - 1][1] as Record<string, unknown>
    expect(Object.keys(params).sort()).toEqual(['p_error', 'p_id', 'p_max_auto_retries', 'p_result', 'p_retry_seconds'])
  })

  it("a drain hands the claim's lease_until to the record unchanged", async () => {
    const TOKEN = '2026-12-18T12:00:45.123456+00:00'
    const row = {
      id: 'r1',
      booking_id: BOOKING_ID,
      seq: 4,
      code: 'ASSIGNED',
      kind: 'status',
      extras: {},
      failed_attempts: 0,
      lease_until: TOKEN,
    }
    let claims = 0
    mockRpc.mockImplementation(async (fn: string) => {
      if (fn === 'gnet_push_claim') {
        claims += 1
        return claims === 1
          ? { data: { row, reason: null, code: 'ASSIGNED', next_attempt_at: null }, error: null }
          : { data: { row: null, reason: 'nothing_open', code: null, next_attempt_at: null }, error: null }
      }
      if (fn === 'gnet_push_record') {
        return {
          data: { state: 'delivered', failed_attempts: 0, exhausted: false, closed: false, next_attempt_at: null, stale: false },
          error: null,
        }
      }
      return { data: null, error: null }
    })
    const ctx: GnetSendContext = {
      gnetResNo: 'RES-1',
      agreedAmountEur: 120,
      closedTotalEur: null,
      bookingAmountEur: 120,
      declineReasonCode: null,
      declineComment: null,
      details: { transactionId: 'TX-1' },
    }

    const result = await drainGnetPushes(BOOKING_ID, {
      source: 'after',
      deps: { send: mockPushGnetStatus.mockResolvedValue(undefined), loadContext: async () => ctx, sleep: async () => {} },
    })

    expect(result.sent).toEqual(['ASSIGNED'])
    const recordCall = mockRpc.mock.calls.find((c) => c[0] === 'gnet_push_record')
    expect(recordCall?.[1]).toMatchObject({ p_id: 'r1', p_result: 'delivered', p_lease_until: TOKEN })
    expect((recordCall?.[1] as { p_lease_until: string }).p_lease_until).toBe(TOKEN)
  })

  it('every method throws on an RPC error', async () => {
    const ledger = createGnetPushLedger()
    mockRpc.mockResolvedValue({ data: null, error: { code: '42883', message: 'function does not exist' } })

    await expect(ledger.plan({ bookingId: BOOKING_ID, target: 'CONFIRMED', kind: 'status' })).rejects.toThrow('gnet_push_plan failed')
    await expect(ledger.claim(BOOKING_ID, 45)).rejects.toThrow('gnet_push_claim failed')
    await expect(
      ledger.record({ id: 'r1', result: 'delivered', error: null, retrySeconds: 60, maxAutoRetries: 5 }),
    ).rejects.toThrow('gnet_push_record failed')
  })
})

// == Review WR-09: the sign-in alert window is released with a single filtered delete =================================

describe('createGnetPushLedger.releaseAuthAlert (plan 97-17, WR-09)', () => {
  it("deletes only the integration_config row 'gnet_auth_alert_at'", async () => {
    const eq = vi.fn().mockResolvedValue({ error: null })
    const del = vi.fn().mockReturnValue({ eq })
    mockFrom.mockReturnValue({ delete: del })

    await createGnetPushLedger().releaseAuthAlert()

    expect(mockFrom).toHaveBeenCalledTimes(1)
    expect(mockFrom).toHaveBeenCalledWith('integration_config')
    expect(del).toHaveBeenCalledTimes(1)
    expect(eq).toHaveBeenCalledWith('key', 'gnet_auth_alert_at')
  })

  it('an error answer or a throw is logged and never rethrown', async () => {
    const eq = vi.fn().mockResolvedValueOnce({ error: { code: '42501' } }).mockRejectedValueOnce(new Error('socket hang up'))
    mockFrom.mockReturnValue({ delete: vi.fn().mockReturnValue({ eq }) })
    const ledger = createGnetPushLedger()

    await expect(ledger.releaseAuthAlert()).resolves.toBeUndefined()
    await expect(ledger.releaseAuthAlert()).resolves.toBeUndefined()

    expect(errSpy).toHaveBeenCalledTimes(2)
    expect(String(errSpy.mock.calls[0][0])).toContain('[gnet-push] sign-in alert window release failed')
  })
})

// == Review WR-06: a failed read while building the message is a failed attempt =====================================

describe('review WR-06: booking read error is a failed attempt, never a send without the chauffeur', () => {
  const TOKEN = '2026-12-18T12:00:45.123456+00:00'
  const claimRow = {
    id: 'r1',
    booking_id: BOOKING_ID,
    seq: 2,
    code: 'ASSIGNED',
    kind: 'status',
    extras: {},
    failed_attempts: 0,
    lease_until: TOKEN,
  }
  type Answer = { data: unknown; error: { code: string } | null } | 'throw'

  /**
   * The default context loader against a mocked client: gnet_bookings, the bookings amount read, the bookings read of
   * loadPushDetails (second bookings call), the drivers read, and (only when the driver row exists) the two reads of
   * loadCurrentAssignment: the bookings driver_id read (third bookings call) and the driver_assignments read, each
   * answers what the test says. The assignment answer is the rows of driver_assignments with an embedded fleet vehicle.
   */
  function wire(answers: { bookingDetails: Answer; driver?: Answer; assignment?: Answer; rawPayload?: unknown; closeVersions?: Answer; claim?: Record<string, unknown> }) {
    const driverIdOfBooking =
      answers.bookingDetails !== 'throw' && answers.bookingDetails.data
        ? ((answers.bookingDetails.data as { driver_id?: string | null }).driver_id ?? null)
        : null
    const bookingsReads: Answer[] = [
      { data: { amount_eur: 120 }, error: null },
      answers.bookingDetails,
      { data: { driver_id: driverIdOfBooking }, error: null },
    ]
    mockFrom.mockImplementation((table: string) => {
      const answer = (): Promise<unknown> => {
        let a: Answer
        if (table === 'gnet_bookings') {
          a = { data: { gnet_res_no: 'RES-1', transaction_id: 'TX-1', raw_payload: answers.rawPayload ?? null, agreed_amount_eur: 120, closed_total_eur: null, decline_reason_code: null, decline_comment: null }, error: null }
        } else if (table === 'bookings') {
          a = bookingsReads.shift() as Answer
        } else if (table === 'driver_assignments') {
          a = answers.assignment ?? { data: [], error: null }
        } else if (table === 'gnet_close_versions') {
          a = answers.closeVersions ?? { data: [], error: null }
        } else {
          a = answers.driver ?? { data: null, error: null }
        }
        return a === 'throw' ? Promise.reject(new Error('socket hang up')) : Promise.resolve(a)
      }
      // driver_assignments is awaited right after .eq(); the other reads end in .maybeSingle()
      const thenable = { maybeSingle: answer, then: (res: never, rej: never) => answer().then(res, rej) }
      return { select: () => ({ eq: () => ({ ...thenable, order: () => thenable }) }) }
    })
    let claims = 0
    mockRpc.mockImplementation(async (fn: string) => {
      if (fn === 'gnet_push_claim') {
        claims += 1
        return claims === 1
          ? { data: { row: { ...claimRow, ...(answers.claim ?? {}) }, reason: null, code: 'ASSIGNED', next_attempt_at: null }, error: null }
          : { data: { row: null, reason: 'nothing_open', code: null, next_attempt_at: null }, error: null }
      }
      if (fn === 'gnet_push_record') {
        const failed = (mockRpc.mock.calls[mockRpc.mock.calls.length - 1][1] as { p_result: string }).p_result === 'failed'
        return {
          data: { state: failed ? 'failed' : 'delivered', failed_attempts: failed ? 1 : 0, exhausted: false, closed: false, next_attempt_at: failed ? '2026-12-18T12:01:00Z' : null, stale: false },
          error: null,
        }
      }
      return { data: null, error: null }
    })
    mockPushGnetStatus.mockResolvedValue(undefined)
  }

  const recorded = () => mockRpc.mock.calls.filter((c) => c[0] === 'gnet_push_record').map((c) => c[1] as { p_result: string })
  const drain = () => drainGnetPushes(BOOKING_ID, { source: 'after', deps: { sleep: async () => undefined } })
  const bookingOk = { data: { booking_reference: 'PRG-1', vehicle_class: 'business', driver_id: 'drv-1' }, error: null }

  it('a booking read error is a failed attempt: nothing is sent, the row is recorded failed', async () => {
    wire({ bookingDetails: { data: null, error: { code: '57014' } } })

    const result = await drain()

    expect(mockPushGnetStatus).not.toHaveBeenCalled()
    expect(recorded().map((r) => r.p_result)).toEqual(['failed'])
    expect(result.stop.reason).toBe('failed')
    expect(result.sent).toEqual([])
  })

  it('a drivers read error is a failed attempt: not sent without the chauffeur, recorded failed', async () => {
    wire({ bookingDetails: bookingOk, driver: { data: null, error: { code: '57014' } } })

    await drain()

    expect(mockPushGnetStatus).not.toHaveBeenCalled()
    expect(recorded().map((r) => r.p_result)).toEqual(['failed'])
  })

  it('a drivers read that throws is a failed attempt too', async () => {
    wire({ bookingDetails: bookingOk, driver: 'throw' })

    await drain()

    expect(mockPushGnetStatus).not.toHaveBeenCalled()
    expect(recorded().map((r) => r.p_result)).toEqual(['failed'])
  })

  it('a booking with no driver (driver_id null) is sent without a chauffeur and recorded delivered', async () => {
    wire({ bookingDetails: { data: { booking_reference: 'PRG-1', vehicle_class: 'business', driver_id: null }, error: null } })

    const result = await drain()

    expect(mockPushGnetStatus).toHaveBeenCalledTimes(1)
    const details = mockPushGnetStatus.mock.calls[0][3] as { chauffeur?: unknown }
    expect(details.chauffeur).toBeUndefined()
    expect(recorded().map((r) => r.p_result)).toEqual(['delivered'])
    expect(result.sent).toEqual(['ASSIGNED'])
  })

  it('a driver_id with no driver row (no error) is sent without a chauffeur and recorded delivered', async () => {
    wire({ bookingDetails: bookingOk, driver: { data: null, error: null } })

    await drain()

    expect(mockPushGnetStatus).toHaveBeenCalledTimes(1)
    expect((mockPushGnetStatus.mock.calls[0][3] as { chauffeur?: unknown }).chauffeur).toBeUndefined()
    expect(recorded().map((r) => r.p_result)).toEqual(['delivered'])
  })
  // == Phase 98 (plan 98-05): chauffeur from the driver card, vehicle from the fleet record ==========================

  const fleetVehicle = {
    id: 'veh-1',
    make: 'Mercedes-Benz',
    model: 'E-Class',
    color: 'Black',
    plate: '1AB 2345',
    year: 2024,
    vehicle_class: 'business',
    active: true,
  }
  const assignmentOn = (vehicle: unknown): Answer => ({
    data: [
      {
        id: 'as-1',
        booking_id: BOOKING_ID,
        driver_id: 'drv-1',
        status: 'accepted',
        created_at: '2026-12-18T10:00:00Z',
        released_at: null,
        vehicle_id: vehicle ? 'veh-1' : null,
        fleet_vehicles: vehicle,
      },
    ],
    error: null,
  })
  const driverCard = (name: string, phone: string | null): Answer => ({
    data: { id: 'drv-1', name, phone, vehicle_info: 'OLD 1234', email: 'jan@example.com' },
    error: null,
  })
  const sentDetails = () => mockPushGnetStatus.mock.calls[0][3] as { chauffeur?: Record<string, unknown>; vehicle?: Record<string, unknown> }

  it('ASSIGNED carries the driver card chauffeur and the fleet vehicle of the current assignment', async () => {
    wire({
      bookingDetails: bookingOk,
      driver: driverCard('Jan Novak Svoboda', ' +420 111 '),
      assignment: assignmentOn(fleetVehicle),
      rawPayload: { preferredVehicleType: 'SEDAN' },
    })

    await drain()

    expect(mockPushGnetStatus).toHaveBeenCalledTimes(1)
    expect(sentDetails().chauffeur).toEqual({
      chauffeurId: 'drv-1',
      firstName: 'Jan',
      lastName: 'Novak Svoboda',
      phoneNumber: '+420 111',
    })
    expect(sentDetails().vehicle).toEqual({
      vehicleType: 'SEDAN',
      vehicleId: 'veh-1',
      make: 'Mercedes-Benz',
      model: 'E-Class',
      plateNo: '1AB 2345',
      vColor: 'Black',
      year: '2024',
    })
    expect(recorded().map((r) => r.p_result)).toEqual(['delivered'])
  })

  it('the chauffeur block holds only id, name and the card phone (T-98-12): no email, no picture, no old free-text plate', async () => {
    wire({ bookingDetails: bookingOk, driver: driverCard('Jan Novak', '+420 111'), assignment: assignmentOn(fleetVehicle) })

    await drain()

    expect(Object.keys(sentDetails().chauffeur ?? {}).sort()).toEqual(['chauffeurId', 'firstName', 'lastName', 'phoneNumber'])
    expect(JSON.stringify(sentDetails())).not.toContain('OLD 1234')
  })

  it('a one-word driver name sends firstName only and an empty phone sends no phoneNumber', async () => {
    wire({ bookingDetails: bookingOk, driver: driverCard('  Jan ', '   '), assignment: assignmentOn(fleetVehicle) })

    await drain()

    expect(sentDetails().chauffeur).toEqual({ chauffeurId: 'drv-1', firstName: 'Jan' })
  })

  it('a null phone sends no phoneNumber', async () => {
    wire({ bookingDetails: bookingOk, driver: driverCard('Jan Novak', null), assignment: assignmentOn(fleetVehicle) })

    await drain()

    expect(sentDetails().chauffeur).toEqual({ chauffeurId: 'drv-1', firstName: 'Jan', lastName: 'Novak' })
  })

  it('a driver whose current assignment has no vehicle sends the chauffeur and no vehicle key at all', async () => {
    wire({
      bookingDetails: bookingOk,
      driver: driverCard('Jan Novak', '+420 111'),
      assignment: assignmentOn(null),
      rawPayload: { preferredVehicleType: 'SEDAN' },
    })

    await drain()

    expect(sentDetails().chauffeur).toBeDefined()
    expect('vehicle' in (sentDetails() as object)).toBe(false)
    expect(recorded().map((r) => r.p_result)).toEqual(['delivered'])
  })

  it('a driver with no assignment row at all sends the chauffeur and no vehicle', async () => {
    wire({ bookingDetails: bookingOk, driver: driverCard('Jan Novak', '+420 111') })

    await drain()

    expect(sentDetails().chauffeur).toBeDefined()
    expect('vehicle' in (sentDetails() as object)).toBe(false)
  })

  it('no driver: neither chauffeur nor vehicle, whatever the booking class is', async () => {
    wire({ bookingDetails: { data: { booking_reference: 'PRG-1', vehicle_class: 'first_class', driver_id: null }, error: null } })

    await drain()

    expect('chauffeur' in (sentDetails() as object)).toBe(false)
    expect('vehicle' in (sentDetails() as object)).toBe(false)
  })

  it('an assignment read error throws: the attempt is recorded failed and nothing is sent', async () => {
    wire({
      bookingDetails: bookingOk,
      driver: driverCard('Jan Novak', '+420 111'),
      assignment: { data: null, error: { code: '57014' } },
    })

    const result = await drain()

    expect(mockPushGnetStatus).not.toHaveBeenCalled()
    expect(recorded().map((r) => r.p_result)).toEqual(['failed'])
    expect(result.stop.reason).toBe('failed')
    const lastFailed = mockRpc.mock.calls.filter((c) => c[0] === 'gnet_push_record').map((c) => c[1] as { p_error: string })
    expect(lastFailed[0].p_error).toBe('assignment read failed')
  })

  it('an assignment read that throws is a failed attempt too', async () => {
    wire({ bookingDetails: bookingOk, driver: driverCard('Jan Novak', '+420 111'), assignment: 'throw' })

    await drain()

    expect(mockPushGnetStatus).not.toHaveBeenCalled()
    expect(recorded().map((r) => r.p_result)).toEqual(['failed'])
  })

  it('CLOSE through the default loader: the stored version rows (snake_case json) become the wire fees that add up', async () => {
    const lines = [
      { kind: 'pickup', position: null, minutes: 25, free_minutes: 0, charged_minutes: 25, blocks: 2, rate_eur: 12.5, amount_eur: 25 },
      { kind: 'stop', position: 1, minutes: 20, free_minutes: 0, charged_minutes: 20, blocks: 2, rate_eur: 12.5, amount_eur: 25 },
    ]
    wire({
      bookingDetails: bookingOk,
      driver: driverCard('Jan Novak', '+420 111'),
      assignment: assignmentOn(fleetVehicle),
      closeVersions: {
        data: [
          { version: 1, base_eur: '100.00', lines: [], total_eur: '100.00' },
          { version: 2, base_eur: '100.00', lines, total_eur: '150.00' },
        ],
        error: null,
      },
      claim: { code: 'CLOSE', kind: 'update', extras: { version: 2, total_eur: '150.00' } },
    })

    await drain()

    expect(mockPushGnetStatus).toHaveBeenCalledTimes(1)
    const [, status, total, details] = mockPushGnetStatus.mock.calls[0] as [string, string, string, { fees: Array<{ fee: string }>; chauffeur?: unknown; vehicle?: unknown }]
    expect(status).toBe('CLOSE')
    expect(total).toBe('150.00')
    expect(details.fees.map((f) => f.fee)).toEqual(['100.00', '25.00', '25.00'])
    expect(details.chauffeur).toBeDefined()
    expect(details.vehicle).toBeDefined()
  })

  it('a gnet_close_versions read error is a failed attempt', async () => {
    wire({ bookingDetails: bookingOk, closeVersions: { data: null, error: { code: '57014' } } })

    await drain()

    expect(mockPushGnetStatus).not.toHaveBeenCalled()
    expect(recorded().map((r) => r.p_result)).toEqual(['failed'])
  })

  it('lib/gnet-push.ts no longer holds the class model map, the fixed colour, the plate regex or the free-text column', async () => {
    const { readFileSync } = await import('node:fs')
    const source = readFileSync('lib/gnet-push.ts', 'utf8')
    expect(source).not.toMatch(/MODEL_BY_CLASS|FLEET_COLOUR|PLATE_RE|vehicle_info/)
  })
})
