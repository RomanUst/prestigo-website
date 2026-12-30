import { describe, it, expect, vi, beforeEach } from 'vitest'
import { alertDriverOfOfficeChange } from '@/lib/driver-alerts/events'

/**
 * Backlog 999.15: the name sign of every booking. The rules of the text, the read-only sign link and the office route.
 * Supabase and the admin session are mocked.
 */

const { state, adminState } = vi.hoisted(() => ({
  state: {
    assignment: null as unknown,
    booking: null as unknown,
    notes: [] as Array<{ body: unknown }>,
    updates: [] as unknown[],
    updateError: null as unknown,
    readError: null as unknown,
  },
  adminState: { error: null as null | '401' | '403' },
}))

// Phase 106: what these two say and to whom is tested in tests/driver-alerts-events.test.ts.
vi.mock('@/lib/driver-alerts/events', () => ({
  alertDriverOfOfficeChange: vi.fn(async () => undefined),
}))
vi.mock('next/server', async (importActual) => ({
  ...(await importActual<typeof import('next/server')>()),
  after: (fn: () => unknown) => void fn(),
}))
vi.mock('@/lib/supabase', () => ({
  createSupabaseServiceClient: () => ({
    from: (table: string) => {
      if (table === 'driver_assignments') {
        return { select: () => ({ eq: () => ({ maybeSingle: () => Promise.resolve({ data: state.assignment, error: null }) }) }) }
      }
      if (table === 'booking_notes') {
        return { select: () => ({ eq: () => ({ eq: () => ({ limit: () => Promise.resolve({ data: state.notes, error: null }) }) }) }) }
      }
      return {
        select: () => ({ eq: () => ({ maybeSingle: () => Promise.resolve({ data: state.booking, error: state.readError }) }) }),
        update: (values: unknown) => ({
          eq: () => {
            state.updates.push(values)
            if (!state.updateError) state.booking = { ...(state.booking as object), ...(values as object) }
            return Promise.resolve({ error: state.updateError })
          },
        }),
      }
    },
  }),
}))
vi.mock('@/lib/supabase/server', () => ({
  getAdminUser: () => Promise.resolve({ user: adminState.error ? null : { id: 'u-1' }, error: adminState.error }),
}))

import { cleanNameSign, resolveNameSign, loadNameSignByToken } from '@/lib/name-sign'
import { GET, PATCH } from '@/app/api/admin/bookings/[id]/name-sign/route'

const BOOKING_ID = 'b0000001-0000-4000-8000-000000000001'
const TOKEN = 'a0000001-0000-4000-8000-000000000001'
const booking = (over: Record<string, unknown> = {}) => ({
  id: BOOKING_ID,
  status: 'confirmed',
  driver_id: 'd-1',
  booking_source: 'online',
  client_first_name: 'Anna',
  client_last_name: 'Novak',
  name_sign_text: null,
  anonymised_at: null,
  ...over,
})
const params = { params: Promise.resolve({ id: BOOKING_ID }) }
const patch = (body: unknown) =>
  PATCH(new Request('https://x.test/api', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: typeof body === 'string' ? body : JSON.stringify(body) }), params)

beforeEach(() => {
  state.booking = booking()
  state.assignment = { driver_id: 'd-1', status: 'accepted', bookings: state.booking }
  state.notes = []
  state.updates = []
  state.updateError = null
  state.readError = null
  adminState.error = null
})

describe('what the sign says', () => {
  it('prefers the office text, then the partner sign, then the client name', () => {
    const base = { firstName: 'Anna', lastName: 'Novak', bookingSource: 'online' }
    expect(resolveNameSign({ ...base, officeText: ' ACME  Group ', partnerSign: 'P' })).toEqual({ text: 'ACME Group', source: 'office' })
    expect(resolveNameSign({ ...base, officeText: null, partnerSign: 'Mr Smith' })).toEqual({ text: 'Mr Smith', source: 'partner' })
    expect(resolveNameSign({ ...base, officeText: '', partnerSign: null })).toEqual({ text: 'Anna Novak', source: 'client' })
  })

  it('shows nothing for an erased or nameless booking', () => {
    expect(resolveNameSign({ officeText: null, partnerSign: null, firstName: '-', lastName: '', bookingSource: 'online' })).toBeNull()
    expect(resolveNameSign({ officeText: null, partnerSign: null, firstName: '', lastName: '', bookingSource: 'manual' })).toBeNull()
  })

  it('keeps the text to one clean line', () => {
    expect(cleanNameSign('  Anna\n\tNovak\u0000 ')).toBe('Anna Novak')
    expect(cleanNameSign(12)).toBe('')
  })
})

describe('the sign link', () => {
  it('shows the sign of the current assignment', async () => {
    expect(await loadNameSignByToken(TOKEN)).toEqual({ text: 'Anna Novak', source: 'client' })
    state.notes = [{ body: 'GNET-SIGN Guest' }]
    expect(await loadNameSignByToken(TOKEN)).toEqual({ text: 'GNET-SIGN Guest', source: 'partner' })
  })

  it.each([
    ['a malformed link', () => {}, 'not-a-token'],
    ['an unknown link', () => { state.assignment = null }, TOKEN],
    ['a declined assignment', () => { state.assignment = { driver_id: 'd-1', status: 'declined', bookings: booking() } }, TOKEN],
    ['a booking with another driver now', () => { state.assignment = { driver_id: 'd-1', status: 'accepted', bookings: booking({ driver_id: 'd-2' }) } }, TOKEN],
    ['a completed booking', () => { state.assignment = { driver_id: 'd-1', status: 'accepted', bookings: booking({ status: 'completed' }) } }, TOKEN],
    ['a cancelled booking', () => { state.assignment = { driver_id: 'd-1', status: 'accepted', bookings: booking({ status: 'cancelled' }) } }, TOKEN],
    ['an erased booking', () => { state.assignment = { driver_id: 'd-1', status: 'accepted', bookings: booking({ anonymised_at: '2027-01-01T00:00:00Z', name_sign_text: 'X' }) } }, TOKEN],
  ])('shows nothing for %s', async (_name, arrange, token) => {
    arrange()
    expect(await loadNameSignByToken(token)).toBeNull()
  })
})

describe('the office route', () => {
  it('refuses without an admin session', async () => {
    adminState.error = '401'
    expect((await GET(new Request('https://x.test/api'), params)).status).toBe(401)
    expect((await patch({ text: 'A' })).status).toBe(401)
    adminState.error = '403'
    expect((await patch({ text: 'A' })).status).toBe(403)
    expect(state.updates).toEqual([])
  })

  it('reads the sign, the office text and the default', async () => {
    state.booking = booking({ name_sign_text: 'ACME Group' })
    const res = await GET(new Request('https://x.test/api'), params)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ shown: { text: 'ACME Group', source: 'office' }, officeText: 'ACME Group', defaultText: 'Anna Novak', editable: true })
  })

  it('saves a cleaned text and returns to the default on an empty text', async () => {
    const saved = await patch({ text: '  ACME \n Group ' })
    expect(saved.status).toBe(200)
    expect(state.updates).toEqual([{ name_sign_text: 'ACME Group' }])
    expect((await saved.json()).shown).toEqual({ text: 'ACME Group', source: 'office' })
    expect(alertDriverOfOfficeChange).toHaveBeenCalledTimes(1)
    expect(vi.mocked(alertDriverOfOfficeChange).mock.calls[0][1]).toMatchObject({ fields: ['name_sign'] })
    // The same text again is no change.
    state.booking = { ...(state.booking as object), name_sign_text: 'ACME Group' }
    await patch({ text: 'ACME Group' })
    expect(alertDriverOfOfficeChange).toHaveBeenCalledTimes(1)
    state.updates.pop()
    const cleared = await patch({ text: '   ' })
    expect(state.updates[1]).toEqual({ name_sign_text: null })
    expect((await cleared.json()).shown).toEqual({ text: 'Anna Novak', source: 'client' })
  })

  it('answers 400 to a broken body and 422 to a wrong or too long one', async () => {
    expect((await patch('{')).status).toBe(400)
    expect((await patch({ text: 5 })).status).toBe(422)
    expect((await patch({ text: 'A', extra: 1 })).status).toBe(422)
    expect((await patch({ text: 'x'.repeat(81) })).status).toBe(422)
    expect(state.updates).toEqual([])
  })

  it('answers 400 to a bad id, 404 to a missing booking, 409 to an erased one and 500 to a failed write', async () => {
    expect((await PATCH(new Request('https://x.test/api', { method: 'PATCH', body: '{"text":"A"}' }), { params: Promise.resolve({ id: 'nope' }) })).status).toBe(400)
    state.booking = null
    expect((await patch({ text: 'A' })).status).toBe(404)
    state.booking = booking({ anonymised_at: '2027-01-01T00:00:00Z' })
    expect((await patch({ text: 'A' })).status).toBe(409)
    state.booking = booking()
    state.updateError = { message: 'no' }
    expect((await patch({ text: 'A' })).status).toBe(500)
  })
})
