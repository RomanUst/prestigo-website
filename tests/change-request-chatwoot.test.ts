// @vitest-environment node
/* eslint-disable @typescript-eslint/no-explicit-any -- fake API payloads are intentionally loose */
/**
 * A change request sent from the manage link becomes a conversation with the client in the Chatwoot "Email info@"
 * inbox with one PRIVATE note, delivered by the QStash-invoked dispatcher. When Chatwoot cannot take it, the operator
 * is mailed instead. Proven against the in-memory fake Chatwoot; no network call, no real credential.
 */
import { describe, it, expect, vi } from 'vitest'

vi.mock('@/lib/payments/alerts', () => ({ sendPaymentOperatorAlert: vi.fn() }))

import { changeRequestChatwootKey, parseOutboxKey } from '@/lib/outbox'
import { OutboxStoreError } from '@/lib/outbox-store'
import {
  CHANGE_REQUEST_FALLBACK_ATTEMPT,
  CHANGE_REQUEST_INBOX_NAME,
  buildChangeRequestNote,
  type ChangeRequestRecord,
  type ChangeRequestStore,
} from '@/lib/change-request-chatwoot'
import { outboxEventLabel } from '@/lib/outbox-labels'
import { makeWorld, type World } from './helpers/chat-world'

const REQUEST_ID = '2d0f8b63-4a5c-4e7f-9b21-c3d4e5f60718'
const BOOKING_ID = 'b0000001-0000-4000-8000-000000000001'
const KEY = changeRequestChatwootKey(REQUEST_ID)
const EMAIL_INBOX_ID = 7
const SECRET = 'Please move the pickup to 21:15, the flight lands 20:50'

const RECORD: ChangeRequestRecord = {
  id: REQUEST_ID,
  message: SECRET,
  booking: {
    id: BOOKING_ID,
    booking_reference: 'PRG-1001',
    client_first_name: 'Ada',
    client_last_name: 'Lovelace',
    client_email: 'ada.lovelace@example.com',
    client_phone: '+1 202 555 0143',
    pickup_date: '2030-05-01',
    pickup_time: '10:00',
    payment_currency: 'eur',
    payment_amount_minor: 12000,
  },
}

/** A store double that behaves like the table: markDelivered clears the message. */
function storeOf(record: ChangeRequestRecord | null) {
  let current = record ? { ...record } : null
  const store: ChangeRequestStore = {
    load: vi.fn(async () => (current ? { ...current } : null)),
    markDelivered: vi.fn(async () => {
      if (current) current = { ...current, message: null }
    }),
  }
  return store as ChangeRequestStore & { load: ReturnType<typeof vi.fn>; markDelivered: ReturnType<typeof vi.fn> }
}

/** The fake Chatwoot lacks the inbox list, contact conversations, conversation create and message create. */
function world(opts: { inboxes?: any[]; down?: () => boolean; chatwootConfigured?: boolean } = {}): World & { attrs: Map<number, any> } {
  const attrs = new Map<number, any>()
  let nextConv = 500
  let nextMsg = 900
  const json = (body: unknown) =>
    new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } })
  const w = makeWorld({
    chatwootConfigured: opts.chatwootConfigured,
    cw: {
      intercept: (req, state) => {
        if (opts.down?.()) return new Response('{}', { status: 503 })
        if (req.method === 'GET' && req.path === '/inboxes') {
          return json({
            payload: opts.inboxes ?? [
              { id: 1, name: 'Website', channel_type: 'Channel::WebWidget' },
              { id: EMAIL_INBOX_ID, name: CHANGE_REQUEST_INBOX_NAME, channel_type: 'Channel::Email' },
            ],
          })
        }
        const cc = /^\/contacts\/(\d+)\/conversations$/.exec(req.path)
        if (req.method === 'GET' && cc) {
          const list = state.conversations
            .filter((c) => c.contact_id === Number(cc[1]))
            .map((c) => ({ id: c.id, inbox_id: c.inbox_id, additional_attributes: attrs.get(c.id) ?? {} }))
          return json({ payload: list })
        }
        if (req.method === 'POST' && req.path === '/conversations') {
          const id = nextConv++
          state.conversations.push({
            id,
            inbox_id: req.body.inbox_id,
            contact_id: req.body.contact_id,
            status: req.body.status ?? 'open',
            labels: [],
            created_at: 1,
            channel: 'Channel::Email',
            messages: [],
          } as any)
          attrs.set(id, req.body.additional_attributes ?? {})
          return json({ id, inbox_id: req.body.inbox_id })
        }
        const m = /^\/conversations\/(\d+)\/messages$/.exec(req.path)
        if (req.method === 'POST' && m) {
          const conv = state.conversations.find((c) => c.id === Number(m[1]))
          if (!conv) return new Response('{}', { status: 404 })
          const id = nextMsg++
          conv.messages.push({
            id,
            content: req.body.content,
            message_type: req.body.message_type === 'outgoing' ? 1 : 0,
            private: req.body.private === true,
            content_attributes: {},
            sender: null,
            created_at: 1,
          })
          return json({ id })
        }
        return undefined
      },
    },
  })
  return Object.assign(w, { attrs })
}

/** Puts a rescheduled or finished row back to due, as the next QStash delivery would find it. */
function due(w: World): void {
  w.reset(KEY)
  const row = w.outbox.rows.get(KEY)
  if (row) row.available_at = new Date(0).toISOString()
}

const posts = (w: World) => w.cw.requests.filter((r) => r.method === 'POST')
const alertOf = (outcome: 'sent' | 'duplicate' | 'failed' = 'sent') => vi.fn(async () => outcome)

describe('alert.change_request: key and label', () => {
  it('round-trips through the parser', () => {
    expect(KEY).toBe(`alert.change_request:${REQUEST_ID}`)
    expect(parseOutboxKey(KEY)).toEqual({ eventType: 'alert.change_request', aggregateId: REQUEST_ID, leadStatus: null })
    expect(parseOutboxKey('alert.change_request:not-a-uuid')).toBeNull()
  })

  it('has an admin label', () => {
    expect(outboxEventLabel('alert.change_request')).toBe('Change request to Chatwoot')
  })
})

describe('alert.change_request: delivery to Chatwoot', () => {
  it('creates the contact, a conversation in the email inbox and one private note, then clears the message', async () => {
    const w = world()
    const store = storeOf(RECORD)
    const sendAlert = alertOf()
    const res = await w.dispatch(KEY, { changeRequest: { store, sendAlert } })

    expect(res).toEqual({ outcome: 'sent' })
    const contact = w.cw.state.contacts.find((c) => c.email === 'ada.lovelace@example.com')
    expect(contact?.name).toBe('Ada Lovelace')

    const conv = w.cw.state.conversations.find((c) => c.inbox_id === EMAIL_INBOX_ID)
    expect(conv?.contact_id).toBe(contact?.id)
    expect(w.attrs.get(conv!.id)).toEqual({
      site_change_request_id: REQUEST_ID,
      mail_subject: 'Your PRESTIGO booking PRG-1001',
    })

    const create = posts(w).find((r) => r.path === '/conversations')!
    expect(create.body.message).toBeUndefined()

    expect(conv!.messages).toHaveLength(1)
    expect(conv!.messages[0].private).toBe(true)
    expect(conv!.messages[0].content).toBe(buildChangeRequestNote(RECORD))
    expect(conv!.messages[0].content).toContain(SECRET)

    expect(store.markDelivered).toHaveBeenCalledWith(REQUEST_ID)
    expect(sendAlert).not.toHaveBeenCalled()
    expect(w.outbox.rows.get(KEY)?.status).toBe('sent')
  })

  it('every message post is private: nothing reaches the client', async () => {
    const w = world()
    await w.dispatch(KEY, { changeRequest: { store: storeOf(RECORD), sendAlert: alertOf() } })
    const messagePosts = posts(w).filter((r) => r.path.endsWith('/messages'))
    expect(messagePosts.length).toBeGreaterThan(0)
    expect(messagePosts.every((r) => r.body.private === true)).toBe(true)
  })

  it('a redelivery after the message was cleared posts nothing again', async () => {
    const w = world()
    const deps = { changeRequest: { store: storeOf(RECORD), sendAlert: alertOf() } }
    await w.dispatch(KEY, deps)
    due(w)
    const again = await w.dispatch(KEY, deps)
    expect(again.outcome).toBe('already_done')
    expect(posts(w).filter((r) => r.path.endsWith('/messages'))).toHaveLength(1)
  })

  it('a retry after the note was posted but not recorded does not post it twice', async () => {
    const w = world()
    const store = storeOf(RECORD)
    store.markDelivered.mockRejectedValueOnce(new OutboxStoreError('db_error'))
    const deps = { changeRequest: { store, sendAlert: alertOf() } }
    const first = await w.dispatch(KEY, deps)
    expect(first.outcome).toBe('rescheduled')
    due(w)
    const again = await w.dispatch(KEY, deps)
    expect(again.outcome).toBe('sent')
    expect(posts(w).filter((r) => r.path === '/conversations')).toHaveLength(1)
    expect(posts(w).filter((r) => r.path.endsWith('/messages'))).toHaveLength(1)
  })

  it('a request whose row is gone is skipped', async () => {
    const w = world()
    const res = await w.dispatch(KEY, { changeRequest: { store: storeOf(null), sendAlert: alertOf() } })
    expect(res).toEqual({ outcome: 'skipped', code: 'request_gone' })
  })

  it('never logs the message, the name or the email', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    const w = world()
    await w.dispatch(KEY, { changeRequest: { store: storeOf(RECORD), sendAlert: alertOf() } })
    const out = JSON.stringify([...log.mock.calls, ...err.mock.calls])
    expect(out).not.toContain(SECRET)
    expect(out).not.toContain('Lovelace')
    expect(out).not.toContain('ada.lovelace@example.com')
    log.mockRestore()
    err.mockRestore()
  })
})

describe('alert.change_request: the operator mail when Chatwoot cannot take it', () => {
  it('Chatwoot not configured: mails the operator at once and clears the message', async () => {
    const w = world({ chatwootConfigured: false })
    const store = storeOf(RECORD)
    const sendAlert = alertOf()
    const res = await w.dispatch(KEY, { changeRequest: { store, sendAlert } })

    expect(res).toEqual({ outcome: 'skipped', code: 'mail_chatwoot_unconfigured' })
    expect(sendAlert).toHaveBeenCalledTimes(1)
    const [kind, booking, details] = sendAlert.mock.calls[0] as unknown as [string, any, any]
    expect(kind).toBe('change_request')
    expect(booking.booking_reference).toBe('PRG-1001')
    expect(details.message).toBe(SECRET)
    expect(details.eventKey).toBe(`alert:change_request:${BOOKING_ID}:${REQUEST_ID}`)
    expect(store.markDelivered).toHaveBeenCalledWith(REQUEST_ID)
    expect(w.cw.requests).toHaveLength(0)
  })

  it('no email inbox in Chatwoot: mails the operator', async () => {
    const w = world({ inboxes: [{ id: 1, name: 'Website', channel_type: 'Channel::WebWidget' }] })
    const sendAlert = alertOf()
    const res = await w.dispatch(KEY, { changeRequest: { store: storeOf(RECORD), sendAlert } })
    expect(res).toEqual({ outcome: 'skipped', code: 'mail_no_inbox' })
    expect(sendAlert).toHaveBeenCalledTimes(1)
  })

  it('a booking without a client email: mails the operator', async () => {
    const w = world()
    const sendAlert = alertOf()
    const record = { ...RECORD, booking: { ...RECORD.booking, client_email: null } }
    const res = await w.dispatch(KEY, { changeRequest: { store: storeOf(record), sendAlert } })
    expect(res).toEqual({ outcome: 'skipped', code: 'mail_no_email' })
    expect(sendAlert).toHaveBeenCalledTimes(1)
  })

  it('Chatwoot down: waits for the first tries, then mails the operator', async () => {
    const w = world({ down: () => true })
    const store = storeOf(RECORD)
    const sendAlert = alertOf()
    const deps = { changeRequest: { store, sendAlert } }

    for (let attempt = 1; attempt < CHANGE_REQUEST_FALLBACK_ATTEMPT; attempt++) {
      const res = await w.dispatch(KEY, deps)
      expect(res.outcome).toBe('rescheduled')
      expect(sendAlert).not.toHaveBeenCalled()
      expect(store.markDelivered).not.toHaveBeenCalled()
      due(w)
    }

    const last = await w.dispatch(KEY, deps)
    expect(last).toEqual({ outcome: 'skipped', code: 'mail_cw_http_503' })
    expect(sendAlert).toHaveBeenCalledTimes(1)
    expect(store.markDelivered).toHaveBeenCalledWith(REQUEST_ID)
  })

  it('Chatwoot back before the last try: delivered there, no mail', async () => {
    let down = true
    const w = world({ down: () => down })
    const sendAlert = alertOf()
    const deps = { changeRequest: { store: storeOf(RECORD), sendAlert } }
    expect((await w.dispatch(KEY, deps)).outcome).toBe('rescheduled')
    down = false
    due(w)
    expect((await w.dispatch(KEY, deps)).outcome).toBe('sent')
    expect(sendAlert).not.toHaveBeenCalled()
  })

  it('the mail failing too keeps the message and retries the row', async () => {
    const w = world({ chatwootConfigured: false })
    const store = storeOf(RECORD)
    const res = await w.dispatch(KEY, { changeRequest: { store, sendAlert: alertOf('failed') } })
    expect(res.outcome).toBe('rescheduled')
    expect(store.markDelivered).not.toHaveBeenCalled()
  })

  it('a mail already sent for this request (duplicate) still closes the row', async () => {
    const w = world({ chatwootConfigured: false })
    const store = storeOf(RECORD)
    const res = await w.dispatch(KEY, { changeRequest: { store, sendAlert: alertOf('duplicate') } })
    expect(res.outcome).toBe('skipped')
    expect(store.markDelivered).toHaveBeenCalledWith(REQUEST_ID)
  })
})
