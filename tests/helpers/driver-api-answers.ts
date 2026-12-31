// Phase 104 plan 104-06: what every answer of the driver API has to satisfy, shared by the API's tests.

import { expect } from 'vitest'
import { MIN_APP_ANDROID_HEADER, MIN_APP_IOS_HEADER } from '@/shared/driver-api'

/** Uncached, no cookie, and both minimum version headers (API-07). */
export function expectApiHeaders(res: Response, min: { ios: string; android: string } = { ios: '1.0.0', android: '1.0.0' }) {
  expect(res.headers.get('cache-control')).toBe('no-store')
  expect(res.headers.get(MIN_APP_IOS_HEADER)).toBe(min.ios)
  expect(res.headers.get(MIN_APP_ANDROID_HEADER)).toBe(min.android)
  expect(res.headers.get('set-cookie')).toBeNull()
}

/**
 * Keys no answer of the API may hold: a trip or sign token, the order source, and anything about the client's money
 * or contact (API-03). The driver's own `phone` and `email`, and the labels `amountLabel` and `feeLabel`, are other keys.
 */
export const FORBIDDEN_ANSWER_KEYS: readonly string[] = [
  'token', 'tripToken', 'trip_token', 'signToken', 'sign_token', 'isPartner', 'bookingSource', 'booking_source',
  'source', 'amount', 'amountEur', 'amountCzk', 'amount_eur', 'amount_czk', 'price', 'clientPrice', 'feeCzk',
  'clientEmail', 'clientPhone',
]

/** The paths of the forbidden keys anywhere inside a value. */
export function forbiddenKeys(value: unknown, path = ''): string[] {
  if (Array.isArray(value)) return value.flatMap((item, index) => forbiddenKeys(item, `${path}[${index}]`))
  if (value === null || typeof value !== 'object') return []
  return Object.entries(value).flatMap(([key, item]) => {
    const here = path ? `${path}.${key}` : key
    return [...(FORBIDDEN_ANSWER_KEYS.includes(key) ? [here] : []), ...forbiddenKeys(item, here)]
  })
}

type Client = { from:(table: string) => unknown; rpc: (name: string, args: Record<string, unknown>) => unknown }

/** A query that accepts any chain of filters and ends in a database error. */
function brokenQuery(): unknown {
  const answer = { data: null, error: { code: 'XX000', message: 'boom with secret@example.com' } }
  const query: unknown = new Proxy(
    {},
    {
      get(_target, key) {
        if (key === 'then') return (resolve: (value: unknown) => unknown) => Promise.resolve(answer).then(resolve)
        return () => query
      },
    },
  )
  return query
}

/** The client with some reads failing: `broken` is asked the table and the selected columns. */
export function failingReads(client: Client, broken: (table: string, columns: string) => boolean): Client {
  return {
    rpc: client.rpc,
    from: (table: string) => {
      const builder = client.from(table) as { select: (columns?: string) => unknown }
      return new Proxy(builder, {
        get(target, key) {
          if (key === 'select') {
            return (columns?: string) => (broken(table, columns ?? '*') ? brokenQuery() : target.select(columns))
          }
          const value = Reflect.get(target, key) as unknown
          return typeof value === 'function' ? value.bind(target) : value
        },
      })
    },
  }
}
