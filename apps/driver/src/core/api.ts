// The one place that talks to the driver API.
//
// The bearer token goes to the configured https address and nowhere else, and a
// redirect is an error. Nothing here writes to a log, and no error text is
// built from an answer: names and addresses of passengers pass through.
import type { z } from 'zod'

import {
  APP_BUILD_HEADER,
  APP_PLATFORM_HEADER,
  APP_VERSION_HEADER,
  MIN_APP_ANDROID_HEADER,
  MIN_APP_IOS_HEADER,
  accountDeletionResponseSchema,
  actionResponseSchema,
  apiErrorSchema,
  helpResponseSchema,
  meResponseSchema,
  metaResponseSchema,
  offersResponseSchema,
  okResponseSchema,
  positionResponseSchema,
  ridesPastResponseSchema,
  ridesUpcomingResponseSchema,
  tripResponseSchema,
  verifyCodeResponseSchema,
  type AlertSeen,
  type ClientInfo,
  type OfferRespond,
  type PositionRequest,
  type RegisterDevice,
  type TripAction,
} from '../../../../shared/driver-api'
import type { FetchPort } from './ports'
import type { ApiResult } from './result'

export const REQUEST_TIMEOUT_MS = 15_000

const PATH = '/api/driver/v1'
const HTTPS_ORIGIN = /^https:\/\/[a-z0-9.-]+(:\d+)?$/i

export interface ApiPorts {
  fetch: FetchPort
  /** The address of the site, https and without a path. */
  baseUrl: string
  /** The installed build, or null when it could not be read: the request goes out without it. */
  client: ClientInfo | null
  /** The token of the current session. */
  token(): string | null
  /** A signed-in request was answered with 401. The token is the one that was sent. */
  onUnauthorized(token: string): void
  /** The oldest supported version for this platform, as the last answer told it. */
  onMinimumVersion(version: string): void
}

interface Call<T> {
  method: 'GET' | 'POST' | 'PUT'
  path: string
  schema: z.ZodType<T>
  body?: unknown
  /** Given: this token is sent. Left out: the one of the session. null: none. */
  token?: string | null
}

/** Retry-After in milliseconds. Only the form in seconds is used by our server. */
function retryAfter(value: string | null): number | null {
  if (value === null || !/^\d{1,5}$/.test(value.trim())) return null
  return Number(value) * 1000
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

export type Api = ReturnType<typeof createApi>

export function createApi(ports: ApiPorts) {
  const base = ports.baseUrl.replace(/\/+$/, '')
  if (!HTTPS_ORIGIN.test(base)) throw new Error('PD-API-ADDRESS')

  async function call<T>(request: Call<T>): Promise<ApiResult<T>> {
    const token = request.token === undefined ? ports.token() : request.token
    const headers: Record<string, string> = { Accept: 'application/json' }
    if (request.body !== undefined) headers['Content-Type'] = 'application/json'
    if (token !== null) headers.Authorization = `Bearer ${token}`
    if (ports.client !== null) {
      headers[APP_PLATFORM_HEADER] = ports.client.platform
      headers[APP_VERSION_HEADER] = ports.client.appVersion
      headers[APP_BUILD_HEADER] = ports.client.buildNumber
    }

    const abort = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    // The race settles in time even when the phone's network does not react to the abort.
    const timeout = new Promise<null>(resolve => {
      timer = setTimeout(() => {
        resolve(null)
        abort.abort()
      }, REQUEST_TIMEOUT_MS)
    })
    const exchange = async () => {
      const response = await ports.fetch(`${base}${PATH}${request.path}`, {
        method: request.method,
        headers,
        ...(request.body === undefined ? {} : { body: JSON.stringify(request.body) }),
        redirect: 'error',
        signal: abort.signal,
      })
      return { status: response.status, headers: response.headers, text: await response.text() }
    }

    let answer: Awaited<ReturnType<typeof exchange>> | null
    try {
      answer = await Promise.race([exchange().catch(() => null), timeout])
    } finally {
      clearTimeout(timer)
    }
    if (answer === null) return { kind: 'offline' }

    const { status } = answer
    const wait = retryAfter(answer.headers.get('Retry-After'))
    const minimum = answer.headers.get(ports.client?.platform === 'android' ? MIN_APP_ANDROID_HEADER : MIN_APP_IOS_HEADER)
    if (ports.client !== null && minimum !== null) ports.onMinimumVersion(minimum)

    const json = parseJson(answer.text)
    if (status >= 200 && status < 300) {
      const data = request.schema.safeParse(json)
      return data.success ? { kind: 'ok', data: data.data } : { kind: 'busy', limited: false, retryAfterMs: wait }
    }
    if (status === 429) return { kind: 'busy', limited: true, retryAfterMs: wait }

    // A refusal of the API always has a word. A page of something in between (a proxy, a hotel's Wi-Fi) has none:
    // it must neither sign the driver out nor delete a ride.
    const refusal = apiErrorSchema.safeParse(json)
    if (status < 400 || status >= 500 || status === 408 || !refusal.success || refusal.data.error === 'in_progress') {
      return { kind: 'busy', limited: false, retryAfterMs: wait }
    }
    if (status === 401 && token !== null) ports.onUnauthorized(token)
    return { kind: 'refused', status, code: refusal.data.error, body: json }
  }

  const id = encodeURIComponent

  return {
    requestCode: (email: string) =>
      call({ method: 'POST', path: '/auth/request-code', schema: okResponseSchema, body: { email }, token: null }),
    verifyCode: (email: string, code: string) =>
      call({ method: 'POST', path: '/auth/verify', schema: verifyCodeResponseSchema, body: { email, code }, token: null }),
    signOut: (token: string) =>
      call({ method: 'POST', path: '/auth/sign-out', schema: okResponseSchema, token }),
    meta: () => call({ method: 'GET', path: '/meta', schema: metaResponseSchema, token: null }),
    me: () => call({ method: 'GET', path: '/me', schema: meResponseSchema }),
    askDeletion: () => call({ method: 'POST', path: '/account-deletion', schema: accountDeletionResponseSchema }),
    help: (assignmentId: string | null) =>
      call({
        method: 'GET',
        path: `/help${assignmentId === null ? '' : `?assignmentId=${id(assignmentId)}`}`,
        schema: helpResponseSchema,
      }),
    offers: () => call({ method: 'GET', path: '/offers', schema: offersResponseSchema }),
    ridesUpcoming: () => call({ method: 'GET', path: '/rides', schema: ridesUpcomingResponseSchema }),
    ridesPast: (month: string | null) =>
      call({
        method: 'GET',
        path: `/rides?view=past${month === null ? '' : `&month=${id(month)}`}`,
        schema: ridesPastResponseSchema,
      }),
    trip: (assignmentId: string) => call({ method: 'GET', path: `/trips/${id(assignmentId)}`, schema: tripResponseSchema }),
    tripAction: (assignmentId: string, action: TripAction) =>
      call({ method: 'POST', path: `/trips/${id(assignmentId)}/actions`, schema: actionResponseSchema, body: action }),
    respond: (assignmentId: string, answer: OfferRespond) =>
      call({ method: 'POST', path: `/offers/${id(assignmentId)}/respond`, schema: actionResponseSchema, body: answer }),
    position: (assignmentId: string, position: PositionRequest) =>
      call({ method: 'POST', path: `/trips/${id(assignmentId)}/position`, schema: positionResponseSchema, body: position }),
    registerDevice: (device: RegisterDevice) => call({ method: 'PUT', path: '/device', schema: okResponseSchema, body: device }),
    alertSeen: (seen: AlertSeen) => call({ method: 'POST', path: '/alerts/seen', schema: okResponseSchema, body: seen }),
  }
}
