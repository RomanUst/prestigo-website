import type { OutboxRow } from '@/lib/outbox-store'
import { OutboxStoreError } from '@/lib/outbox-store'
import { skip, type DispatchResult } from '@/lib/dispatch-outcomes'
import { SiteChatwootError, classifyChatwootError, type SiteChatwootClient } from '@/lib/chatwoot-client'
import type { DispatchDeps } from '@/lib/lead-sync'
import { CONTACT_INQUIRY_INBOX_NAME, asObj, findInbox, findOrCreateContact, listOf, posInt } from '@/lib/contact-inquiry-chatwoot'
import { sendPaymentOperatorAlert } from '@/lib/payments/alerts'
import { createSupabaseServiceClient } from '@/lib/supabase'

/**
 * alert.change_request handler. Runs ONLY inside the QStash-invoked outbox dispatcher (reachable from
 * lib/lead-sync.ts, never from a page render or the manage-link request path, which imports
 * lib/change-request-enqueue.ts instead).
 *
 * A change request sent from the manage link becomes a conversation in the "Email info@" Chatwoot inbox with the
 * client as its contact, so the operator answers from Chatwoot by email instead of from the personal mailbox:
 *   find the contact by the booking email (create it when missing) -> find this request's conversation (retry
 *   safety, tagged by additional_attributes.site_change_request_id) or create it -> one PRIVATE note with the
 *   booking and the client's words -> clear the stored message.
 *
 * Nothing is sent to the client: the conversation is created without a message and the note is private.
 *
 * A client is waiting for an answer, often shortly before the pickup, so this handler never parks a request behind a
 * broken Chatwoot: when Chatwoot is not configured, rejects the request, or is still unreachable on the third try
 * (about six minutes), the request goes to the operator by e-mail (the Phase 89 alert) instead.
 *
 * Logs carry the key, outcome and code only: never a name, email, phone or message.
 */

export const CHANGE_REQUEST_NOTE_PREFIX = 'Change request from the manage link'
/** The try (1 = first) from which an unreachable Chatwoot is no longer waited for. */
export const CHANGE_REQUEST_FALLBACK_ATTEMPT = 3

export interface ChangeRequestRecord {
  id: string
  /** null once the request was delivered (the stored words are cleared). */
  message: string | null
  /** The bookings row slice the note and the fallback mail need. */
  booking: Record<string, unknown>
}

export interface ChangeRequestStore {
  /** null when the request or its booking no longer exists. Throws OutboxStoreError('db_error'). */
  load(requestId: string): Promise<ChangeRequestRecord | null>
  /** Clears the stored message and stamps delivered_at. Throws OutboxStoreError('db_error'). */
  markDelivered(requestId: string): Promise<void>
}

export interface ChangeRequestChatwootDeps {
  store?: ChangeRequestStore
  /** The operator mail used when Chatwoot cannot take the request; undefined = the Phase 89 alert. */
  sendAlert?: typeof sendPaymentOperatorAlert
}

const BOOKING_COLUMNS =
  'id, booking_reference, client_first_name, client_last_name, client_email, client_phone, pickup_date, pickup_time, payment_currency, payment_amount_minor'

const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() !== '' ? v.trim() : null)

/** Supabase-backed store. The service client is created inside the call, never at module level. */
export function createChangeRequestStore(): ChangeRequestStore {
  return {
    async load(requestId) {
      try {
        const db = createSupabaseServiceClient()
        const { data, error } = await db
          .from('booking_change_requests')
          .select('id, booking_id, message')
          .eq('id', requestId)
          .maybeSingle()
        if (error) throw new Error('read')
        if (!data) return null
        const booking = await db.from('bookings').select(BOOKING_COLUMNS).eq('id', data.booking_id).maybeSingle()
        if (booking.error) throw new Error('read')
        if (!booking.data) return null
        return {
          id: data.id as string,
          message: str(data.message),
          booking: booking.data as unknown as Record<string, unknown>,
        }
      } catch {
        throw new OutboxStoreError('db_error')
      }
    },
    async markDelivered(requestId) {
      try {
        const { error } = await createSupabaseServiceClient()
          .from('booking_change_requests')
          .update({ message: null, delivered_at: new Date().toISOString() })
          .eq('id', requestId)
        if (error) throw new Error('write')
      } catch {
        throw new OutboxStoreError('db_error')
      }
    },
  }
}

function clientName(booking: Record<string, unknown>): string | null {
  return [str(booking.client_first_name), str(booking.client_last_name)].filter(Boolean).join(' ') || null
}

/** The operator's private note: the booking and the client's own words. */
export function buildChangeRequestNote(rec: ChangeRequestRecord): string {
  const b = rec.booking
  return [
    `${CHANGE_REQUEST_NOTE_PREFIX} (reply here: it goes to the client by email)`,
    '',
    `Booking: ${str(b.booking_reference) ?? '—'}`,
    `Client: ${clientName(b) ?? '—'}`,
    `Pickup (Prague): ${[str(b.pickup_date), str(b.pickup_time)].filter(Boolean).join(' ') || '—'}`,
    '',
    'Message:',
    rec.message ?? '—',
    '',
    'Edit the booking in admin, then reply to the client here.',
  ].join('\n')
}

async function findConversation(client: SiteChatwootClient, contactId: number, inboxId: number, requestId: string) {
  const convo = listOf(await client.get(`/contacts/${contactId}/conversations`)).find(
    (c) => c.inbox_id === inboxId && asObj(c.additional_attributes)?.site_change_request_id === requestId,
  )
  return convo ? posInt(convo.id) : null
}

async function hasNote(client: SiteChatwootClient, conversationId: number): Promise<boolean> {
  return listOf(await client.get(`/conversations/${conversationId}/messages`)).some(
    (m) => m.private === true && typeof m.content === 'string' && m.content.startsWith(CHANGE_REQUEST_NOTE_PREFIX),
  )
}

/** Why Chatwoot could not take the request for good (a fixed code, safe for the outbox row). */
class NoChatwootRoute extends Error {
  constructor(readonly code: string) {
    super(code)
  }
}

async function postToChatwoot(client: SiteChatwootClient, rec: ChangeRequestRecord): Promise<void> {
  const email = str(rec.booking.client_email)
  if (!email) throw new NoChatwootRoute('no_email')

  const inboxId = await findInbox(client)
  if (inboxId === null) throw new NoChatwootRoute('no_inbox')

  const contactId = await findOrCreateContact(client, {
    email,
    name: clientName(rec.booking),
    phone: str(rec.booking.client_phone),
  })
  if (contactId === null) throw new NoChatwootRoute('no_contact')

  let conversationId = await findConversation(client, contactId, inboxId, rec.id)
  if (conversationId === null) {
    const reference = str(rec.booking.booking_reference)
    const created = asObj(
      await client.post('/conversations', {
        inbox_id: inboxId,
        contact_id: contactId,
        source_id: email,
        status: 'open',
        additional_attributes: {
          site_change_request_id: rec.id,
          mail_subject: reference ? `Your PRESTIGO booking ${reference}` : 'Your PRESTIGO booking',
        },
      }),
    )
    conversationId = posInt(created?.id)
    if (conversationId === null) throw new NoChatwootRoute('no_conversation')
  } else if (await hasNote(client, conversationId)) {
    return
  }

  await client.post(`/conversations/${conversationId}/messages`, {
    content: buildChangeRequestNote(rec),
    message_type: 'outgoing',
    private: true,
  })
}

export async function deliverChangeRequestToChatwoot(
  row: OutboxRow,
  d: DispatchDeps,
  deps: ChangeRequestChatwootDeps = {},
): Promise<DispatchResult> {
  const result = await run(row, d, deps)
  console.log(`[change-request-chatwoot] key=${row.idempotency_key} outcome=${result.outcome} code=${result.code ?? '-'}`)
  return result
}

async function run(row: OutboxRow, d: DispatchDeps, deps: ChangeRequestChatwootDeps): Promise<DispatchResult> {
  const store = deps.store ?? createChangeRequestStore()

  const rec = await store.load(row.aggregate_id)
  if (!rec) return skip(row, d, 'request_gone')
  if (rec.message === null) {
    // Delivered on an earlier try that could not close its outbox row.
    await d.store.complete(row.idempotency_key, 'sent', null)
    return { outcome: 'already_done' }
  }

  let fallbackCode: string
  try {
    if (!d.chatwoot) throw new NoChatwootRoute('chatwoot_unconfigured')
    await postToChatwoot(d.chatwoot, rec)
    await store.markDelivered(rec.id)
    await d.store.complete(row.idempotency_key, 'sent', null)
    return { outcome: 'sent' }
  } catch (err) {
    if (err instanceof NoChatwootRoute) {
      fallbackCode = err.code
    } else if (err instanceof SiteChatwootError) {
      // A short outage is waited out (the dispatcher retries after 1 and 5 minutes); anything else goes to e-mail now.
      if (classifyChatwootError(err) === 'transient' && row.attempts < CHANGE_REQUEST_FALLBACK_ATTEMPT) throw err
      fallbackCode = err.code
    } else {
      throw err
    }
  }

  // Chatwoot cannot take it: the operator gets the Phase 89 e-mail. Its ledger key makes a retried row mail once.
  const sendAlert = deps.sendAlert ?? sendPaymentOperatorAlert
  const outcome = await sendAlert('change_request', rec.booking, {
    eventKey: `alert:change_request:${String(rec.booking.id)}:${rec.id}`,
    message: rec.message,
  })
  if (outcome === 'failed') throw new Error('change_request_mail_failed')
  await store.markDelivered(rec.id)
  const code = `mail_${fallbackCode}`.replace(/[^a-z0-9_]/g, '_').slice(0, 40)
  return skip(row, d, code)
}

export { CONTACT_INQUIRY_INBOX_NAME as CHANGE_REQUEST_INBOX_NAME }
