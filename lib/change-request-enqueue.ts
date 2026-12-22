import { changeRequestChatwootKey, dispatchAfterResponse, enqueueOutboxEvent } from '@/lib/outbox'
import { createSupabaseServiceClient } from '@/lib/supabase'

// Request-path side of the change-request Chatwoot conversation. Imports no Chatwoot code: it stores the client's
// words in booking_change_requests (migration 112), writes an ids-only outbox row and arms the QStash dispatcher,
// which creates the conversation (lib/change-request-chatwoot.ts) and then clears the stored message.
//
// The route falls back to the operator e-mail when this answers 'failed', so a request is never lost to the queue.

export type QueueChangeRequestResult = 'queued' | 'duplicate' | 'failed'

const UNIQUE_VIOLATION = '23505'

/** Never throws and never logs the message. `dedupKey` is '<booking id>:<bucket>:<message hash>'. */
export async function queueChangeRequestForChatwoot(input: {
  bookingId: string
  dedupKey: string
  message: string
}): Promise<QueueChangeRequestResult> {
  try {
    const db = createSupabaseServiceClient()
    const { data, error } = await db
      .from('booking_change_requests')
      .insert([{ booking_id: input.bookingId, dedup_key: input.dedupKey, message: input.message }])
      .select('id')
      .single()
    // The same text inside the same 10-minute bucket is already on its way.
    if (error?.code === UNIQUE_VIOLATION) return 'duplicate'
    const requestId = typeof data?.id === 'string' ? data.id : null
    if (error || !requestId) {
      console.error('[change-request-chatwoot] store failed', { bookingId: input.bookingId })
      return 'failed'
    }

    const key = changeRequestChatwootKey(requestId)
    const queued = await enqueueOutboxEvent({
      eventType: 'alert.change_request',
      aggregateType: 'change_request',
      aggregateId: requestId,
      idempotencyKey: key,
    })
    if (!queued) {
      // Nothing will ever deliver this row: remove it so the words are not kept, and let the route mail the operator.
      await db.from('booking_change_requests').delete().eq('id', requestId)
      console.error('[change-request-chatwoot] enqueue failed', { bookingId: input.bookingId })
      return 'failed'
    }
    dispatchAfterResponse(key)
    return 'queued'
  } catch {
    console.error('[change-request-chatwoot] queue threw', { bookingId: input.bookingId })
    return 'failed'
  }
}
