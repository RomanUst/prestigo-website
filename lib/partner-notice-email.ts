// Phase 99 follow-up (CR-01): the send of a partner notice e-mail, which GNet's repeat of the request may send again.
//
// logEmail (lib/email-log.ts) writes its row before the send and suppresses the same booking, type and recipient for 10
// minutes. For a notice that is repeated on request this is not enough: a send that failed must not block its own
// retry, and "suppressed" must not read as "sent". So a failed send removes its row, an accepted send writes a second
// row under '<type>:accepted', and a suppressed send is done only when that second row exists. Used by the partner
// notices only; every other caller of logEmail is unchanged.
//
// Server-only. No database error is thrown from here; the log carries the booking id and a code only.

import { createSupabaseServiceClient } from '@/lib/supabase'
import { logEmail } from '@/lib/email-log'

/** The window logEmail suppresses in. */
const WINDOW_MS = 10 * 60 * 1000

export interface NoticeEmailKey {
  bookingId: string
  emailType: string
  recipient: string
}

const acceptedType = (key: NoticeEmailKey) => `${key.emailType}:accepted`
const windowStart = () => new Date(Date.now() - WINDOW_MS).toISOString()

/** Runs one email_log operation. False on any database error, which is logged and never thrown. */
async function logStep(
  what: string,
  key: NoticeEmailKey,
  run: (supabase: ReturnType<typeof createSupabaseServiceClient>) => PromiseLike<{ error: { code?: string } | null }>,
): Promise<boolean> {
  const failed = (code: string) => {
    console.error(`[partner-notice-email] ${what} failed booking=${key.bookingId} code=${code}`)
    return false
  }
  try {
    const { error } = await run(createSupabaseServiceClient())
    return error ? failed(error.code ?? 'unknown') : true
  } catch {
    return failed('thrown')
  }
}

/** True when an earlier send of this key is on record as accepted. A read that fails answers false. */
async function wasAccepted(key: NoticeEmailKey): Promise<boolean> {
  let found = false
  await logStep('acceptance read', key, async (supabase) => {
    const { data, error } = await supabase
      .from('email_log')
      .select('id')
      .eq('booking_id', key.bookingId)
      .eq('email_type', acceptedType(key))
      .eq('recipient', key.recipient)
      .gte('sent_at', windowStart())
      .limit(1)
    found = Array.isArray(data) && data.length > 0
    return { error }
  })
  return found
}

/**
 * Sends one notice e-mail through the email log. True when it was accepted, now or by an earlier call inside the window.
 * False when the sender did not accept it, or when it was suppressed and nothing says it was accepted (another send of
 * the same notice is still on its way, or died): the step is then not done, and a later repeat tries again. A sender
 * that throws is passed on after its row is removed.
 */
export async function sendPartnerNoticeEmail(key: NoticeEmailKey, send: () => Promise<boolean>): Promise<boolean> {
  if (!(await logEmail(key))) return wasAccepted(key)

  let accepted = false
  try {
    accepted = (await send()) === true
  } finally {
    if (accepted) {
      await logStep('acceptance write', key, (supabase) =>
        supabase
          .from('email_log')
          .insert({ booking_id: key.bookingId, email_type: acceptedType(key), recipient: key.recipient }),
      )
    } else {
      // logEmail answered true, so the row of this key in the window is this attempt's. Two calls that overlapped before
      // either wrote its row could have two: both go, and the worst case is a second copy of the e-mail.
      await logStep('failed-send cleanup', key, (supabase) =>
        supabase
          .from('email_log')
          .delete()
          .eq('booking_id', key.bookingId)
          .eq('email_type', key.emailType)
          .eq('recipient', key.recipient)
          .gte('sent_at', windowStart()),
      )
    }
  }
  return accepted
}
