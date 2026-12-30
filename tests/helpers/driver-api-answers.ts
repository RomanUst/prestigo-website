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

type Client = { from: (table: string) => unknown; rpc: (name: string, args: Record<string, unknown>) => unknown }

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
