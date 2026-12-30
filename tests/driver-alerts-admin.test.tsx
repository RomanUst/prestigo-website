import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { createFakeDriverCabinetDb, type FakeDriverCabinetDb, type Row } from './helpers/fake-driver-cabinet-db'

// Phase 106 plan 106-05 (PUSH-04, PUSH-05): the office sees what became of an alert.

const h = vi.hoisted(() => ({ denied: null as null | '401' | '403', client: null as unknown }))
vi.mock('@/lib/supabase/server', () => ({ getAdminUser: vi.fn(async () => ({ user: null, error: h.denied })) }))
vi.mock('@/lib/supabase', () => ({ createSupabaseServiceClient: () => h.client }))

import { GET, type BookingAlert } from '@/app/api/admin/bookings/[id]/driver-alerts/route'
import { DriverAlerts } from '@/components/admin/DriverAlerts'

const BOOKING = 'b0000000-0000-4000-8000-000000000001'
const NOW = Date.parse('2027-01-15T10:00:00Z')
const iso = (min: number) => new Date(NOW + min * 60_000).toISOString()
let db: FakeDriverCabinetDb

const row = (over: Row = {}): Row => ({
  id: 'al-1', driver_id: 'd-1', booking_id: BOOKING, kind: 'offer', event_key: 'offer:1', channel: 'app', created_at: iso(-31),
  sent_at: iso(-31), accepted_at: null, failed_at: null, seen_at: null, warn_due_at: iso(-1), warned_at: null, ...over,
})
const get = (id = BOOKING) => GET(new Request('https://x.example'), { params: Promise.resolve({ id }) })

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOW })
  vi.spyOn(console, 'error').mockImplementation(() => {})
  h.denied = null
  db = createFakeDriverCabinetDb({ drivers: [{ id: 'd-1', name: 'Ana' }] })
  h.client = db.client
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('the route', () => {
  it('is for the office only and wants a booking id', async () => {
    h.denied = '401'
    expect((await get()).status).toBe(401)
    h.denied = '403'
    expect((await get()).status).toBe(403)
    h.denied = null
    expect((await get('1')).status).toBe(400)
  })

  it('lists the alerts of this booking, newest first, and marks the unseen one', async () => {
    db.tables.driver_alerts.push(
      row(),
      row({ id: 'al-2', event_key: 'e2', kind: 'trip_changed', created_at: iso(-5), warn_due_at: iso(25) }),
      row({ id: 'al-3', event_key: 'e3', booking_id: 'other' }),
    )
    const res = await get()
    expect(res.headers.get('cache-control')).toBe('no-store')
    const { alerts } = (await res.json()) as { alerts: BookingAlert[] }
    expect(alerts.map((a) => [a.id, a.driverName, a.notSeen])).toEqual([['al-2', 'Ana', false], ['al-1', 'Ana', true]])
    expect(JSON.stringify(alerts)).not.toContain('event_key')
  })

  it('tells "could not be read" from "none"', async () => {
    const failing = (code: string) => {
      const answer = Promise.resolve({ data: null, error: { code } })
      const query: Record<string, unknown> = { limit: () => answer }
      for (const name of ['select', 'eq', 'order']) query[name] = () => query
      return { from: () => query }
    }
    h.client = failing('XX000')
    expect((await get()).status).toBe(503)
    h.client = failing('PGRST205')
    expect(await (await get()).json()).toEqual({ alerts: [] })
  })
})

describe('the block in the booking card', () => {
  const base: BookingAlert = {
    id: 'al-1', kind: 'offer', driverName: 'Ana', channel: 'app', createdAt: iso(-31), sentAt: iso(-31), acceptedAt: null,
    failedAt: null, seenAt: null, warnedAt: null, notSeen: false,
  }
  function show(answer: Response) {
    vi.stubGlobal('fetch', vi.fn(async () => answer))
    return render(<DriverAlerts bookingId={BOOKING} bookingStatus="assigned" pickupDate="2027-01-15" />)
  }
  const list = (over: Partial<BookingAlert>) => show(Response.json({ alerts: [{ ...base, ...over }] }))

  it.each<[Partial<BookingAlert>, RegExp]>([
    [{}, /Sent 10:29:00, not confirmed yet/],
    [{ acceptedAt: iso(-15) }, /Taken by Apple or Google 10:45:00, not seen yet/],
    [{ acceptedAt: iso(-15), channel: 'web' }, /Taken by the browser's service/],
    [{ seenAt: iso(-10) }, /Seen 10:50:00/],
    [{ sentAt: null, failedAt: iso(-31) }, /Could not be sent/],
    [{ sentAt: null, failedAt: iso(-31), channel: 'none' }, /no phone or browser/],
  ])('says how far the alert got: %o', async (over, text) => {
    const { container } = list(over)
    expect(await screen.findByText(text)).toBeTruthy()
    expect(container.textContent).not.toMatch(/delivered/i)
    expect(container.textContent).not.toMatch(/call the driver/)
  })

  it('marks an alert that was not seen in time', async () => {
    list({ notSeen: true, warnedAt: iso(-1) })
    expect(await screen.findByText(/Not seen: call the driver. The office got an email 10:59:00/)).toBeTruthy()
  })

  it('shows nothing without alerts and says when they could not be loaded', async () => {
    show(new Response('{}', { status: 503 }))
    expect(await screen.findByText('Could not load the alerts to the driver.')).toBeTruthy()
    cleanup()
    const { container } = show(Response.json({ alerts: [] }))
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(container.textContent).toBe('')
  })
})
