// @vitest-environment node
import { describe, it, expect, vi } from 'vitest'
import { createClient } from '@supabase/supabase-js'
import { watchReads } from '@/lib/watch-reads'

// Phase 104 plan 104-14: the watched client, over the real supabase-js query builder with a doubled network.

const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

function clients(answer: () => Promise<Response>) {
  const fetch = vi.fn(answer)
  // A made-up key and host: nothing leaves the machine.
  const plain = createClient('http://localhost:1', 'not-a-key', { global: { fetch }, auth: { persistSession: false } })
  const failed = vi.fn()
  return { fetch, plain, failed, watched: watchReads(plain, failed) }
}

const query = (client: ReturnType<typeof clients>['plain']) =>
  client.from('trips').select('id, status').eq('driver_id', 'd1').in('status', ['a', 'b']).order('id').limit(5)

describe('watchReads', () => {
  it('sends the same request and gives the same answer as the plain client', async () => {
    const { fetch, plain, failed, watched } = clients(async () => reply(200, [{ id: 1, status: 'a' }]))
    const expected = await query(plain)
    expect(await query(watched)).toEqual(expected)
    expect(expected.data).toEqual([{ id: 1, status: 'a' }])
    expect(String(fetch.mock.calls[1]?.at(0))).toBe(String(fetch.mock.calls[0]?.at(0)))
    expect(failed).not.toHaveBeenCalled()
  })

  it('tells of a database error, also through maybeSingle, single and rpc', async () => {
    const { failed, watched } = clients(async () => reply(500, { code: '57014', message: 'timeout' }))
    expect((await query(watched)).error?.code).toBe('57014')
    expect(failed).toHaveBeenCalledTimes(1)
    await watched.from('trips').select('id').eq('id', 1).maybeSingle()
    await watched.from('trips').select('id').eq('id', 1).single()
    await watched.rpc('f', {})
    expect(failed).toHaveBeenCalledTimes(4)
  })

  it('tells of a network that fails', async () => {
    const { failed, watched } = clients(async () => {
      throw new TypeError('fetch failed')
    })
    // An aborted request is not tried again by the library.
    const { error } = await query(watched).abortSignal(AbortSignal.abort())
    expect(error).not.toBeNull()
    expect(failed).toHaveBeenCalledTimes(1)
  })

  it('does not take "no such row" for a failure', async () => {
    const { failed, watched } = clients(async () => reply(406, { code: 'PGRST116', message: 'no rows', details: '0 rows' }))
    expect((await watched.from('trips').select('id').eq('id', 1).single()).error?.code).toBe('PGRST116')
    expect(failed).not.toHaveBeenCalled()
  })

  it('tells of a query that throws, and lets the exception through', async () => {
    const failed = vi.fn()
    const throwing = { from: () => { throw new Error('boom') } }
    expect(() => watchReads(throwing, failed).from()).toThrow('boom')
    const rejecting = { from: () => Promise.reject(new Error('later')) }
    await expect(watchReads(rejecting, failed).from()).rejects.toThrow('later')
    expect(failed).toHaveBeenCalledTimes(2)
  })
})
