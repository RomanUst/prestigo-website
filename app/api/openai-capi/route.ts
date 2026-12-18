import { NextRequest, NextResponse } from 'next/server'
import { createHash } from 'crypto'
import { enforceMaxBody, safeString, safeEmail } from '@/lib/request-guards'
import { normalizeOpenAiPixelId } from '@/lib/openai-pixel-id'

const ENDPOINT = 'https://bzr.openai.com/v1/events'

function sha256(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex')
}

/** Lowercase, drop whitespace and ASCII punctuation; keep accents (ChatGPT Ads name normalization). */
function normalizeName(value: string): string {
  return value.toLowerCase().replace(/[\s!-/:-@[-`{-~]/g, '')
}

/** Digits only, no leading zeroes; valid when 8–15 digits remain. */
function normalizePhone(value: string): string | undefined {
  const digits = value.replace(/\D/g, '').replace(/^0+/, '')
  return digits.length >= 8 && digits.length <= 15 ? digits : undefined
}

/**
 * POST /api/openai-capi
 *
 * Server-side ChatGPT Ads Conversions API proxy for the paid-booking
 * conversion (`order_created`). Called from the confirmation page in parallel
 * with the browser pixel, using the booking reference as the shared event ID,
 * so ChatGPT Ads counts the purchase once even when both arrive — and still
 * counts it when the browser pixel request is blocked.
 *
 * Consent: the request is forwarded only when the visitor carries a pixel
 * cookie (`__oppref` click ID or `__obref` browser ID). The pixel sets those
 * only after marketing consent, so a visitor who declined is never reported.
 *
 * Public endpoint — no admin auth. Always answers 200 on upstream trouble so
 * the confirmation page is never blocked.
 *
 * Body:
 *   event_id    string  required  booking reference (deduplication key)
 *   amount      number  required  order total in major units, e.g. 120.5
 *   currency    string  required  ISO 4217, e.g. "EUR"
 *   url         string  optional  page URL
 *   email / phone / first_name / last_name  optional, SHA-256 hashed here
 */
export async function POST(request: NextRequest) {
  const tooBig = enforceMaxBody(request, 4_000)
  if (tooBig) return tooBig

  const pixelId = normalizeOpenAiPixelId(process.env.NEXT_PUBLIC_OPENAI_ADS_PIXEL_ID)
  const apiKey = process.env.OPENAI_ADS_CAPI_KEY?.trim() || undefined
  if (!pixelId || !apiKey) {
    return NextResponse.json({ ok: true, skipped: 'not_configured' })
  }

  const oppref = safeString(512).safeParse(request.cookies.get('__oppref')?.value).data
  const obref = safeString(512).safeParse(request.cookies.get('__obref')?.value).data
  if (!oppref && !obref) {
    return NextResponse.json({ ok: true, skipped: 'no_consent' })
  }

  let body: Record<string, unknown>
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })
  }

  const eventId = safeString(128).safeParse(body.event_id).data
  const amount = typeof body.amount === 'number' && Number.isFinite(body.amount) ? body.amount : undefined
  const currency = typeof body.currency === 'string' && /^[A-Za-z]{3}$/.test(body.currency)
    ? body.currency.toUpperCase()
    : undefined
  if (!eventId || amount === undefined || amount < 0 || amount > 1_000_000 || !currency) {
    return NextResponse.json({ error: 'event_id, amount and currency required' }, { status: 400 })
  }

  const user: Record<string, unknown> = {}
  if (obref) user.obref = obref
  const clientIp =
    request.headers.get('x-forwarded-for')?.split(',')[0].trim() ??
    request.headers.get('x-real-ip') ??
    ''
  if (clientIp) user.ip_address = clientIp
  const userAgent = request.headers.get('user-agent')
  if (userAgent) user.user_agent = userAgent.slice(0, 512)

  const rawEmail = safeEmail().safeParse(typeof body.email === 'string' ? body.email.trim() : body.email).data
  if (rawEmail) user.emails_sha256 = [sha256(rawEmail.toLowerCase())]
  const rawPhone = safeString(30).safeParse(body.phone).data
  const phone = rawPhone ? normalizePhone(rawPhone) : undefined
  if (phone) user.phone_numbers_sha256 = [sha256(phone)]
  const firstName = safeString(100).safeParse(body.first_name).data
  if (firstName && normalizeName(firstName)) user.first_names_sha256 = [sha256(normalizeName(firstName))]
  const lastName = safeString(100).safeParse(body.last_name).data
  if (lastName && normalizeName(lastName)) user.last_names_sha256 = [sha256(normalizeName(lastName))]

  const sourceUrl = safeString(1024).safeParse(body.url).data ?? 'https://rideprestigo.com/book/confirmation'

  const event: Record<string, unknown> = {
    id: eventId,
    type: 'order_created',
    timestamp_ms: Date.now(),
    action_source: 'web',
    source_url: sourceUrl,
    user,
    data: { type: 'contents', amount: Math.round(amount * 100), currency },
  }
  if (oppref) event.oppref = oppref

  try {
    const res = await fetch(`${ENDPOINT}?pid=${encodeURIComponent(pixelId)}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ integration_source: 'prestigo-site', events: [event] }),
    })
    if (!res.ok) {
      console.error('[openai-capi] non-2xx:', res.status, (await res.text().catch(() => '')).slice(0, 300))
    }
    return NextResponse.json({ ok: res.ok })
  } catch (err) {
    console.error('[openai-capi] fetch failed:', err instanceof Error ? err.message : err)
    return NextResponse.json({ ok: true, skipped: 'upstream_error' })
  }
}
