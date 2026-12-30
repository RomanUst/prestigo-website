// Phase 104 plan 104-03 (API-07): every answer of the driver API is built here, so every one of them is uncached and
// carries the minimum supported app version for both platforms. No answer sets a cookie.

import { NextResponse } from 'next/server'
import { MIN_APP_ANDROID_HEADER, MIN_APP_IOS_HEADER } from '@/shared/driver-api'
import { minAppVersions } from '@/lib/driver-api/config'

/** Adds the API's headers to an answer built elsewhere (the 413 of enforceMaxBody). */
export function withApiHeaders(response: NextResponse): NextResponse {
  const min = minAppVersions()
  response.headers.set('Cache-Control', 'no-store')
  response.headers.set(MIN_APP_IOS_HEADER, min.ios)
  response.headers.set(MIN_APP_ANDROID_HEADER, min.android)
  return response
}

export function apiJson(body: unknown, status = 200): NextResponse {
  return withApiHeaders(NextResponse.json(body, { status }))
}

/** A refusal: { error: code }. The code is a fixed word. */
export function apiError(code: string, status: number): NextResponse {
  return apiJson({ error: code }, status)
}
