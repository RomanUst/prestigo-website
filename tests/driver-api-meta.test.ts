// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { expectApiHeaders, forbiddenKeys } from './helpers/driver-api-answers'

// Phase 104 plan 104-06 (API-07, O-8): the app asks for the oldest supported version without a sign-in, and compares.
// The server tells the version and refuses nobody.

const h = vi.hoisted(() => ({
  checkRateLimit: vi.fn(),
  createClient: vi.fn(() => {
    throw new Error('the version answer must not open the database')
  }),
}))

vi.mock('@/lib/supabase', () => ({ createSupabaseServiceClient: h.createClient }))
vi.mock('@/lib/rate-limit', () => ({ checkRateLimit: h.checkRateLimit, getClientIp: () => '203.0.113.7' }))

import { GET as getMeta } from '@/app/api/driver/v1/meta/route'
import { isVersionSupported, metaResponseSchema } from '@/shared/driver-api'

const ask = (headers: Record<string, string> = {}) =>
  getMeta(new Request('http://localhost/api/driver/v1/meta', { headers }))

beforeEach(() => {
  vi.stubEnv('DRIVER_APP_MIN_IOS', '')
  vi.stubEnv('DRIVER_APP_MIN_ANDROID', '')
  h.createClient.mockClear()
  h.checkRateLimit.mockReset()
  h.checkRateLimit.mockResolvedValue({ allowed: true, remaining: 59, limit: 60 })
})

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('GET meta (API-07)', () => {
  it('answers without any header with the version of the API and the oldest app for both platforms', async () => {
    const res = await ask()
    expect(res.status).toBe(200)
    expectApiHeaders(res)
    const raw = await res.json()
    expect(raw).toEqual({ apiVersion: 'v1', minAppVersion: { ios: '1.0.0', android: '1.0.0' } })
    expect(metaResponseSchema.parse(raw)).toEqual(raw)
    expect(forbiddenKeys(raw)).toEqual([])
    expect(h.checkRateLimit).toHaveBeenCalledWith('/api/driver/v1/meta', '203.0.113.7')
  })

  it.each([
    ['DRIVER_APP_MIN_IOS', { ios: '1.2.0', android: '1.0.0' }],
    ['DRIVER_APP_MIN_ANDROID', { ios: '1.0.0', android: '1.2.0' }],
  ])('a setting of %s changes its own platform only, in the body and in the headers', async (name, expected) => {
    vi.stubEnv(name, '1.2.0')
    const res = await ask()
    expectApiHeaders(res, expected)
    expect((await res.json()).minAppVersion).toEqual(expected)
  })

  it.each(['1.2', 'latest', '1.2.0-beta'])('a malformed setting "%s" gives the first version', async (value) => {
    vi.stubEnv('DRIVER_APP_MIN_IOS', value)
    const res = await ask()
    expectApiHeaders(res)
    expect((await res.json()).minAppVersion.ios).toBe('1.0.0')
  })

  it('answers 429 over the limit of its key', async () => {
    h.checkRateLimit.mockResolvedValue({ allowed: false, remaining: 0, limit: 60 })
    const res = await ask()
    expect(res.status).toBe(429)
    expectApiHeaders(res)
    expect(await res.json()).toEqual({ error: 'rate_limited' })
  })

  it('opens no database and looks up no session, so calls at the same time cannot touch each other', async () => {
    const answers = await Promise.all([
      ask(),
      ask({ Authorization: `Bearer ${'A'.repeat(43)}` }),
      ask({ 'x-prestigo-app-platform': 'ios', 'x-prestigo-app-version': '0.0.1', 'x-prestigo-app-build': '1' }),
    ])
    expect(answers.map((res) => res.status)).toEqual([200, 200, 200])
    const bodies = await Promise.all(answers.map((res) => res.text()))
    expect(new Set(bodies).size).toBe(1)
    expect(h.createClient).not.toHaveBeenCalled()
  })
})

describe('isVersionSupported (API-07)', () => {
  it.each([
    ['1.0.0', '1.0.0', true],
    ['0.9.9', '1.0.0', false],
    ['1.0.1', '1.0.0', true],
    ['1.0.0', '1.0.1', false],
    ['1.9.0', '1.10.0', false],
    ['1.10.0', '1.9.0', true],
    ['2.0.0', '1.99.99', true],
    ['1.99.99', '2.0.0', false],
  ])('%s against the minimum %s is %s', (current, minimum, supported) => {
    expect(isVersionSupported(current, minimum)).toBe(supported)
  })

  // A fault in either text must never lock a driver out of his rides.
  it.each(['abc', '', '1.0', '1.0.0.1', ' 1.0.0', '-1.0.0'])('counts the unreadable version "%s" as supported', (text) => {
    expect(isVersionSupported(text, '9.0.0')).toBe(true)
    expect(isVersionSupported('1.0.0', text)).toBe(true)
  })
})
