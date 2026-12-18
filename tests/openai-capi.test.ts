/**
 * openai-capi.test.ts — POST /api/openai-capi, the server-side ChatGPT Ads
 * purchase conversion. Proves the consent gate (no pixel cookie → nothing is
 * sent), the payload contract (minor units, shared event ID, hashed PII) and
 * that upstream trouble never blocks the confirmation page.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createHash } from 'crypto'
import { NextRequest } from 'next/server'

const sha = (v: string) => createHash('sha256').update(v, 'utf8').digest('hex')

function makeRequest(body: unknown, cookie?: string) {
  return new NextRequest('http://localhost/api/openai-capi', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(cookie ? { cookie } : {}) },
    body: JSON.stringify(body),
  })
}

const order = { event_id: 'PRG-20261218-ABC123', amount: 120.5, currency: 'eur' }

describe('POST /api/openai-capi', () => {
  let mockFetch: ReturnType<typeof vi.fn>

  beforeEach(() => {
    vi.resetModules()
    vi.stubEnv('NEXT_PUBLIC_OPENAI_ADS_PIXEL_ID', 'TestPixelId123')
    vi.stubEnv('OPENAI_ADS_CAPI_KEY', 'test-key')
    mockFetch = vi.fn().mockResolvedValue({ ok: true, text: async () => '' })
    vi.stubGlobal('fetch', mockFetch)
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
  })

  it('sends nothing when the visitor has no pixel cookie (no marketing consent)', async () => {
    const { POST } = await import('@/app/api/openai-capi/route')
    const res = await POST(makeRequest({ ...order, email: 'a@b.co' }))
    expect(await res.json()).toEqual({ ok: true, skipped: 'no_consent' })
    expect(mockFetch).not.toHaveBeenCalled()
  })

  it('sends nothing when the key or pixel ID is not configured', async () => {
    vi.stubEnv('OPENAI_ADS_CAPI_KEY', '')
    const { POST } = await import('@/app/api/openai-capi/route')
    const res = await POST(makeRequest(order, '__oppref=click1'))
    expect(await res.json()).toEqual({ ok: true, skipped: 'not_configured' })
    expect(mockFetch).not.toHaveBeenCalled()
  })

  it('forwards an order_created event with the click ID, minor-unit amount and hashed PII', async () => {
    const { POST } = await import('@/app/api/openai-capi/route')
    const res = await POST(
      makeRequest(
        { ...order, email: ' Jane@Example.com ', phone: '+1 (415) 555-2671', first_name: 'Mary Jane', last_name: "O'Connor" },
        '__oppref=click1; __obref=browser1',
      ),
    )
    expect(await res.json()).toEqual({ ok: true })
    expect(mockFetch).toHaveBeenCalledTimes(1)
    const [url, init] = mockFetch.mock.calls[0]
    expect(url).toBe('https://bzr.openai.com/v1/events?pid=TestPixelId123')
    expect(init.headers.Authorization).toBe('Bearer test-key')
    const sent = JSON.parse(init.body)
    expect(sent.events).toHaveLength(1)
    const event = sent.events[0]
    expect(event).toMatchObject({
      id: 'PRG-20261218-ABC123',
      type: 'order_created',
      action_source: 'web',
      oppref: 'click1',
      data: { type: 'contents', amount: 12050, currency: 'EUR' },
    })
    expect(event.user.obref).toBe('browser1')
    expect(event.user.emails_sha256).toEqual([sha('jane@example.com')])
    expect(event.user.phone_numbers_sha256).toEqual([sha('14155552671')])
    expect(event.user.first_names_sha256).toEqual([sha('maryjane')])
    expect(event.user.last_names_sha256).toEqual([sha('oconnor')])
    expect(init.body).not.toContain('Jane@Example.com')
    expect(init.body).not.toContain('555')
  })

  it('rejects a body without an event ID, amount or currency', async () => {
    const { POST } = await import('@/app/api/openai-capi/route')
    const res = await POST(makeRequest({ event_id: 'X', amount: 'free' }, '__oppref=click1'))
    expect(res.status).toBe(400)
    expect(mockFetch).not.toHaveBeenCalled()
  })

  it('answers 200 when the upstream request throws', async () => {
    mockFetch.mockRejectedValue(new Error('network'))
    const { POST } = await import('@/app/api/openai-capi/route')
    const res = await POST(makeRequest(order, '__obref=browser1'))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true, skipped: 'upstream_error' })
  })
})
