import { describe, it, expect, vi, beforeEach } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const { mockGetAdminUser, mockFrom } = vi.hoisted(() => ({
  mockGetAdminUser: vi.fn(),
  mockFrom: vi.fn(),
}))

vi.mock('@/lib/supabase/server', () => ({ getAdminUser: mockGetAdminUser }))
vi.mock('@/lib/supabase', () => ({ createSupabaseServiceClient: () => ({ from: mockFrom }) }))

import { PATCH } from '@/app/api/admin/bookings/[id]/notes/route'

const ID = '11111111-1111-4111-8111-111111111111'
const params = { params: Promise.resolve({ id: ID }) }
const req = (body: unknown, raw?: string) =>
  new Request(`https://rideprestigo.com/api/admin/bookings/${ID}/notes`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: raw ?? JSON.stringify(body),
  })

type Call = { table: string; op: string; args: unknown[] }
let calls: Call[]
let writes: Array<{ table: string; payload: Record<string, unknown> }>

function install(opts: {
  booking?: Record<string, unknown> | null
  note?: Record<string, unknown> | null
  updated?: unknown[]
  auditError?: { message: string } | null
}) {
  const booking = opts.booking === undefined ? { id: ID, booking_source: 'gnet' } : opts.booking
  const note = opts.note === undefined ? { id: 'n1', visible_to_driver: true } : opts.note
  const updated = opts.updated ?? [{ id: 'n1' }]
  mockFrom.mockImplementation((table: string) => {
    const chain: Record<string, unknown> = {}
    const record = (op: string) => (...args: unknown[]) => {
      calls.push({ table, op, args })
      return chain
    }
    for (const op of ['select', 'eq', 'neq', 'is']) chain[op] = record(op)
    chain.maybeSingle = async () => ({ data: table === 'bookings' ? booking : note, error: null })
    chain.update = (payload: Record<string, unknown>) => {
      writes.push({ table, payload })
      calls.push({ table, op: 'update', args: [payload] })
      // the chain ends in .select('id')
      const result = { data: updated, error: null }
      const wrap = (): Record<string, unknown> => {
        const o: Record<string, unknown> = {
          eq: (...a: unknown[]) => { calls.push({ table, op: 'eq', args: a }); return o },
          neq: (...a: unknown[]) => { calls.push({ table, op: 'neq', args: a }); return o },
          select: async () => result,
        }
        return o
      }
      return wrap()
    }
    chain.insert = async (rows: Array<Record<string, unknown>>) => {
      writes.push({ table, payload: rows[0] })
      return { error: opts.auditError ?? null }
    }
    return chain
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  calls = []
  writes = []
  mockGetAdminUser.mockResolvedValue({ user: { id: 'admin-1' }, error: null })
})

describe('PATCH /api/admin/bookings/[id]/notes', () => {
  it('switches a driver note off, writes the audit row and answers 200', async () => {
    install({})
    const res = await PATCH(req({ scope: 'driver', visible_to_driver: false }), params)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ success: true, scope: 'driver', stop_position: null, visible_to_driver: false })
    expect(writes[0]).toEqual({ table: 'booking_notes', payload: { visible_to_driver: false } })
    expect(writes[1]).toEqual({
      table: 'booking_edit_audit_log',
      payload: {
        booking_id: ID,
        field: 'note_visibility:driver',
        old_value: 'on',
        new_value: 'off',
        operator_id: 'admin-1',
      },
    })
  })

  it('audits a stop note as note_visibility:stop:{n} and reads it by position', async () => {
    install({ note: { id: 'n2', visible_to_driver: false } })
    const res = await PATCH(req({ scope: 'stop', stop_position: 2, visible_to_driver: true }), params)
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ scope: 'stop', stop_position: 2, visible_to_driver: true })
    expect(writes[1].payload).toMatchObject({ field: 'note_visibility:stop:2', old_value: 'off', new_value: 'on' })
    expect(calls).toContainEqual({ table: 'booking_notes', op: 'eq', args: ['stop_position', 2] })
  })

  it('reads a non-stop note with stop_position IS NULL', async () => {
    install({})
    await PATCH(req({ scope: 'trip', visible_to_driver: false }), params)
    expect(calls).toContainEqual({ table: 'booking_notes', op: 'is', args: ['stop_position', null] })
    expect(calls).toContainEqual({ table: 'booking_notes', op: 'eq', args: ['booking_id', ID] })
  })

  it('the update query excludes the affiliate and the name sign scopes again', async () => {
    install({})
    await PATCH(req({ scope: 'driver', visible_to_driver: false }), params)
    expect(calls).toContainEqual({ table: 'booking_notes', op: 'neq', args: ['scope', 'affiliate'] })
    expect(calls).toContainEqual({ table: 'booking_notes', op: 'neq', args: ['scope', 'name_sign'] })
  })

  it('an unchanged value is a 200 without an audit row', async () => {
    install({ note: { id: 'n1', visible_to_driver: true } })
    const res = await PATCH(req({ scope: 'driver', visible_to_driver: true }), params)
    expect(res.status).toBe(200)
    expect(writes.map((w) => w.table)).toEqual(['booking_notes'])
  })

  it('an audit failure does not fail the request and logs the message only', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    install({ auditError: { message: 'audit down' } })
    const res = await PATCH(req({ scope: 'driver', visible_to_driver: false }), params)
    expect(res.status).toBe(200)
    expect(spy).toHaveBeenCalledWith('[admin/booking-notes.PATCH] audit insert failed:', 'audit down')
    spy.mockRestore()
  })

  describe('refusals answer before any write', () => {
    it('an oversized body is refused before any auth call', async () => {
      install({})
      const big = new Request(`https://rideprestigo.com/api/admin/bookings/${ID}/notes`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', 'content-length': '5000' },
        body: JSON.stringify({ scope: 'driver', visible_to_driver: false }),
      })
      const res = await PATCH(big, params)
      expect(res.status).toBe(413)
      expect(mockGetAdminUser).not.toHaveBeenCalled()
      expect(mockFrom).not.toHaveBeenCalled()
    })

    it('401 without an admin session, before anything is read', async () => {
      mockGetAdminUser.mockResolvedValue({ user: null, error: '401' })
      const res = await PATCH(req({ scope: 'driver', visible_to_driver: false }), params)
      expect(res.status).toBe(401)
      expect(mockFrom).not.toHaveBeenCalled()
    })

    it('403 for a signed-in non-admin, before anything is read', async () => {
      mockGetAdminUser.mockResolvedValue({ user: null, error: '403' })
      const res = await PATCH(req({ scope: 'driver', visible_to_driver: false }), params)
      expect(res.status).toBe(403)
      expect(mockFrom).not.toHaveBeenCalled()
    })

    it('the admin guard runs before the id and the body are looked at', async () => {
      mockGetAdminUser.mockResolvedValue({ user: null, error: '401' })
      const res = await PATCH(req(null, '{not json'), { params: Promise.resolve({ id: 'x' }) })
      expect(res.status).toBe(401)
    })

    it('400 for an id that is not a uuid', async () => {
      install({})
      const res = await PATCH(req({ scope: 'driver', visible_to_driver: false }), { params: Promise.resolve({ id: 'x' }) })
      expect(res.status).toBe(400)
      expect(mockFrom).not.toHaveBeenCalled()
    })

    it('400 for malformed JSON', async () => {
      install({})
      const res = await PATCH(req(null, '{not json'), params)
      expect(res.status).toBe(400)
      expect(mockFrom).not.toHaveBeenCalled()
    })

    it.each([
      ['affiliate', { scope: 'affiliate', visible_to_driver: true }],
      ['name_sign', { scope: 'name_sign', visible_to_driver: true }],
      ['an unknown scope', { scope: 'nope', visible_to_driver: true }],
      ['stop without a position', { scope: 'stop', visible_to_driver: true }],
      ['trip with a position', { scope: 'trip', stop_position: 1, visible_to_driver: true }],
      ['stop position 0', { scope: 'stop', stop_position: 0, visible_to_driver: true }],
      ['stop position 21', { scope: 'stop', stop_position: 21, visible_to_driver: true }],
      ['a non-boolean switch', { scope: 'driver', visible_to_driver: 'yes' }],
      ['a missing switch', { scope: 'driver' }],
    ])('422 for %s', async (_name, body) => {
      install({})
      const res = await PATCH(req(body), params)
      expect(res.status).toBe(422)
      expect(mockFrom).not.toHaveBeenCalled()
      expect(writes).toEqual([])
    })

    it('422 not_gnet for a site booking', async () => {
      install({ booking: { id: ID, booking_source: 'online' } })
      const res = await PATCH(req({ scope: 'driver', visible_to_driver: false }), params)
      expect(res.status).toBe(422)
      expect(await res.json()).toEqual({ error: 'not_gnet' })
      expect(writes).toEqual([])
    })

    it('404 for an unknown booking', async () => {
      install({ booking: null })
      const res = await PATCH(req({ scope: 'driver', visible_to_driver: false }), params)
      expect(res.status).toBe(404)
      expect(await res.json()).toEqual({ error: 'booking_not_found' })
      expect(writes).toEqual([])
    })

    it('404 note_not_found for a GNet booking without that note', async () => {
      install({ note: null })
      const res = await PATCH(req({ scope: 'driver', visible_to_driver: false }), params)
      expect(res.status).toBe(404)
      expect(await res.json()).toEqual({ error: 'note_not_found' })
      expect(writes).toEqual([])
    })

    it('404 note_not_found when the guarded update touches no row (affiliate id slipped in)', async () => {
      install({ updated: [] })
      const res = await PATCH(req({ scope: 'driver', visible_to_driver: false }), params)
      expect(res.status).toBe(404)
      expect(writes.map((w) => w.table)).toEqual(['booking_notes'])
    })
  })
})

describe('CSRF for the notes route', () => {
  // The route has no Origin check of its own: middleware enforces it for every /api/admin mutation, and a missing
  // Origin is refused too (strict list). Lock that the prefix stays in both lists.
  const source = readFileSync(join(process.cwd(), 'middleware.ts'), 'utf8')
  const list = (name: string) => source.slice(source.indexOf(`const ${name}`), source.indexOf(']', source.indexOf(`const ${name}`)))

  it('/api/admin is in the CSRF protected and the strict (Origin required) lists, and PATCH is a mutation method', () => {
    expect(list('CSRF_PROTECTED_PREFIXES')).toContain("'/api/admin'")
    expect(list('CSRF_STRICT_ORIGIN_REQUIRED')).toContain("'/api/admin'")
    expect(source).toMatch(/MUTATION_METHODS = new Set\(\[[^\]]*'PATCH'/)
  })
})
