// Phase 106 (PUSH-01, PUSH-04): the transport to the driver app, through Expo's push service.
//
// Server-only. Plain fetch, no package (D-20). Nothing here throws. Never log a push token, a title or a text: a log
// line holds a status or a code of the service only.
//
// A ticket means that Expo took the message. The receipt, read about 15 minutes later, means that Apple or Google took
// it. Neither says that the phone showed it.

import { createHash } from 'node:crypto'
import { z } from 'zod'
import { readEnv } from '@/lib/env'
import { ALERT_CHANNEL_BY_KIND, type AlertData, type AlertKind } from '@/shared/driver-api'

const SEND_URL = 'https://exp.host/--/api/v2/push/send'
const RECEIPTS_URL = 'https://exp.host/--/api/v2/push/getReceipts'
const TIMEOUT_MS = 8_000
const RETRY_AFTER_MS = 500
/** Expo's limits for one request. */
const MAX_MESSAGES = 100
export const MAX_RECEIPT_IDS = 1000
/** Apple refuses a longer collapse id. */
const MAX_TAG = 64

/** The answer of the service when the app was removed from the phone: this token is dead. */
export const DEVICE_GONE = 'DeviceNotRegistered'

const HOUR_S = 3600
/** How long the service keeps trying while the phone is off. A late reminder is worse than none. */
const TTL_S: Record<AlertKind, number> = {
  offer: 24 * HOUR_S,
  trip_changed: 24 * HOUR_S,
  vehicle_changed: 24 * HOUR_S,
  trip_cancelled: 24 * HOUR_S,
  trip_removed: 24 * HOUR_S,
  reminder_evening: 3 * HOUR_S,
  reminder_2h: HOUR_S,
}

export interface AppAlert {
  title: string
  body: string
  tag: string
  kind: AlertKind
  data: AlertData
}

/** `unknown`: the message may have been taken. It is not sent again, on any channel. */
export type SendResult = { ok: true; ticketId: string } | { ok: false; code: string; unknown?: true }
export type ReceiptResult = { ok: true } | { ok: false; code: string }

/** A code that may be stored and logged; everything else becomes 'unknown'. */
export function safeCode(value: unknown): string {
  return typeof value === 'string' && /^[A-Za-z0-9_]{1,40}$/.test(value) ? value : 'unknown'
}

/** What a delivery remembers of the token, to recognise it later (D-23). */
export function tokenHash(token: string): string {
  return createHash('sha256').update(token).digest('hex')
}

type Answer = { ok: true; body: unknown } | { ok: false; code: string; unknown?: true }

/** Errors from before the request left: nothing can have arrived. */
const NOT_CONNECTED = new Set(['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'UND_ERR_CONNECT_TIMEOUT'])

async function once(url: string, body: string): Promise<Answer & { retry?: boolean }> {
  const headers: Record<string, string> = { accept: 'application/json', 'content-type': 'application/json' }
  const accessToken = readEnv('EXPO_ACCESS_TOKEN')
  if (accessToken) headers.authorization = `Bearer ${accessToken}`
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers,
      body,
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    if (!res.ok) return { ok: false, code: `http_${res.status}`, retry: res.status === 429 || res.status >= 500 }
    return { ok: true, body: await res.json() }
  } catch (err) {
    const cause = (err as { cause?: { code?: unknown } } | null)?.cause?.code
    if (typeof cause === 'string' && NOT_CONNECTED.has(cause)) return { ok: false, code: 'network', retry: true }
    return { ok: false, code: 'no_answer', unknown: true }
  }
}

/**
 * One request, and one more when there was no connection, or after a 429 or a 5xx. Another 4xx would fail again. A lost
 * answer is not asked for again: the message may have been taken.
 */
async function post(url: string, payload: unknown): Promise<Answer> {
  const body = JSON.stringify(payload)
  const first = await once(url, body)
  if (first.ok || !first.retry) return first
  await new Promise((resolve) => setTimeout(resolve, RETRY_AFTER_MS))
  return once(url, body)
}

const outcomeSchema = z.object({
  status: z.string(),
  id: z.string().min(1).max(100).optional(),
  details: z.object({ error: z.string().optional() }).nullish(),
})
const ticketsSchema = z.object({ data: z.array(outcomeSchema) })
const receiptsSchema = z.object({ data: z.record(z.string(), outcomeSchema) })

/** Sends one alert to each token. The results are in the order of the tokens. */
export async function sendAppAlert(tokens: string[], alert: AppAlert): Promise<SendResult[]> {
  const tag = alert.tag.slice(0, MAX_TAG)
  const results: SendResult[] = []
  for (let from = 0; from < tokens.length; from += MAX_MESSAGES) {
    const part = tokens.slice(from, from + MAX_MESSAGES)
    const answer = await post(
      SEND_URL,
      part.map((to) => ({
        to,
        title: alert.title,
        body: alert.body,
        data: alert.data,
        sound: 'default',
        // Android's default is 'normal', which waits while the phone sleeps.
        priority: 'high',
        channelId: ALERT_CHANNEL_BY_KIND[alert.kind],
        ttl: TTL_S[alert.kind],
        // The same alert twice replaces itself: collapseId on iPhone, tag on Android.
        collapseId: tag,
        tag,
      })),
    )
    const parsed = answer.ok ? ticketsSchema.safeParse(answer.body) : null
    if (!answer.ok || !parsed?.success || parsed.data.data.length !== part.length) {
      const code = answer.ok ? 'bad_answer' : answer.code
      console.error(`[driver-alerts] send failed code=${code}`)
      const unknown = answer.ok || answer.unknown === true
      results.push(...part.map((): SendResult => (unknown ? { ok: false, code, unknown } : { ok: false, code })))
      continue
    }
    for (const ticket of parsed.data.data) {
      if (ticket.status === 'ok' && ticket.id) results.push({ ok: true, ticketId: ticket.id })
      else {
        const code = safeCode(ticket.details?.error)
        console.error(`[driver-alerts] message refused code=${code}`)
        results.push({ ok: false, code })
      }
    }
  }
  return results
}

/** The receipts that exist by now, by ticket id. A ticket that is not in the map has none yet. Null: could not ask. */
export async function fetchReceipts(ticketIds: string[]): Promise<Map<string, ReceiptResult> | null> {
  if (ticketIds.length === 0) return new Map()
  const answer = await post(RECEIPTS_URL, { ids: ticketIds.slice(0, MAX_RECEIPT_IDS) })
  const parsed = answer.ok ? receiptsSchema.safeParse(answer.body) : null
  if (!parsed?.success) {
    console.error(`[driver-alerts] receipts failed code=${answer.ok ? 'bad_answer' : answer.code}`)
    return null
  }
  const asked = new Set(ticketIds)
  const out = new Map<string, ReceiptResult>()
  for (const [id, receipt] of Object.entries(parsed.data.data)) {
    if (!asked.has(id)) continue
    out.set(id, receipt.status === 'ok' ? { ok: true } : { ok: false, code: safeCode(receipt.details?.error) })
  }
  return out
}
