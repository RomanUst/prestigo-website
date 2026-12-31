// Phase 104 plan 104-14 (security F-4): the one way a route of the driver API reads its body.
//
// The declared content-length is checked first (enforceMaxBody), but a body can come without one or with a false one.
// So the bytes are also counted while they are read, and reading stops at the cap.

import type { NextResponse } from 'next/server'
import { within } from '@/lib/driver-api/guard'
import { apiError } from '@/lib/driver-api/http'

export type BodyRead = { text: string } | 'too_big' | 'late' | 'broken'

/** The body as text, at most `maxBytes` and `budgetMs`. Never rejects. */
export async function readCappedBody(request: Request, maxBytes: number, budgetMs: number): Promise<BodyRead> {
  const reader = request.body?.getReader()
  if (!reader) return { text: '' }
  // Not awaited: a cancel that does not settle must not hold the answer.
  const cancel = () => void reader.cancel().catch(() => {})

  const read = async (): Promise<BodyRead> => {
    const decoder = new TextDecoder()
    let text = ''
    let size = 0
    for (;;) {
      const { done, value } = await reader.read()
      if (done) return { text: text + decoder.decode() }
      size += value.byteLength
      if (size > maxBytes) {
        cancel()
        return 'too_big'
      }
      text += decoder.decode(value, { stream: true })
    }
  }

  const outcome = await within<BodyRead>(budgetMs, read().catch((): BodyRead => 'broken'), 'late')
  if (outcome === 'late') cancel()
  return outcome
}

/** Generous, because a phone may have a slow connection. */
const JSON_BUDGET_MS = 10_000

/**
 * The body as JSON, or the refusal to send. A body that does not arrive in time is 503 and not 408: a 4xx answer is
 * final for the app, and this action was never judged.
 */
export async function readJsonBody(
  request: Request,
  maxBytes: number,
): Promise<{ ok: true; json: unknown } | { ok: false; response: NextResponse }> {
  const read = await readCappedBody(request, maxBytes, JSON_BUDGET_MS)
  if (read === 'too_big') return { ok: false, response: apiError('Payload too large', 413) }
  if (read === 'late') return { ok: false, response: apiError('unavailable', 503) }
  if (read === 'broken') return { ok: false, response: apiError('invalid_json', 400) }
  try {
    return { ok: true, json: JSON.parse(read.text) as unknown }
  } catch {
    return { ok: false, response: apiError('invalid_json', 400) }
  }
}
