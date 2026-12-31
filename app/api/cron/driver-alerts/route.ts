import { NextResponse } from 'next/server'
import { Receiver } from '@upstash/qstash'
import { enforceMaxBody } from '@/lib/request-guards'
import { runDriverAlertsTick } from '@/lib/driver-alerts/tick'

// Phase 106 plan 106-04 (PUSH-02, PUSH-04, PUSH-05): reminders to drivers, receipts of alerts, the "not seen" warning.
// POST from a QStash schedule every 5 minutes (infra/qstash/driver-alerts-schedule.mjs, created by the owner). Not in
// vercel.json: a daily run would be of no use. Until the schedule exists nothing here runs.
// Once the signature is right the answer is always 200 with counts and the names of the steps that failed: the next run
// repeats them, and every QStash retry would count as a message. Server-to-server: not in the middleware CSRF lists.

export const dynamic = 'force-dynamic'
export const maxDuration = 120

// Lazy, as in payment-tick: the signing keys are absent in test and preview builds.
let _receiver: Receiver | null = null
function getReceiver(): Receiver {
  if (!_receiver) {
    _receiver = new Receiver({
      currentSigningKey: process.env.QSTASH_CURRENT_SIGNING_KEY ?? '',
      nextSigningKey: process.env.QSTASH_NEXT_SIGNING_KEY ?? '',
    })
  }
  return _receiver
}

export async function POST(request: Request) {
  const sizeError = enforceMaxBody(request, 1024)
  if (sizeError) return sizeError

  // The body is read as text BEFORE verify: the stream can be read once.
  const rawBody = await request.text()
  const signature = request.headers.get('Upstash-Signature') ?? ''
  let valid = false
  try {
    valid = await getReceiver().verify({ signature, body: rawBody })
  } catch {
    valid = false
  }
  if (!valid) return new Response('Unauthorized', { status: 401 })

  try {
    return NextResponse.json(await runDriverAlertsTick())
  } catch {
    console.error('[driver-alerts] tick failed')
    return NextResponse.json({ ok: true, reminders: 0, accepted: 0, failed: 0, warned: 0, errors: ['tick'] })
  }
}
