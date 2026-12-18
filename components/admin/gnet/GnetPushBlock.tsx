'use client'
import React, { useRef, useState } from 'react'
import { BadgeShell } from '../StatusBadge'
import type { AdminBooking } from '../bookingTypes'
import { GnetCloseTripDialog } from './GnetCloseTripDialog'
import {
  DECLINE_REASON_LABELS,
  REFUSED_CANCEL_TEXT,
  exchangeClosedLine,
  partnerVersusOursLine,
  type GnetPushSummary,
} from '@/lib/gnet-push-state'

// Phase 97 plan 09 (STAT-10, D-09, D-12): the "GNet exchange" field of a partner booking. It tells the office which status
// code did not reach the partner, why and when the next attempt is, how many codes wait behind it, and offers Send again.
// Presentational over the push summary the list API attaches (booking.gnet.push). Every string that came from outside (the
// GNet error text) renders as React text, never as markup (T-97-31).

const wrapText: React.CSSProperties = { overflowWrap: 'anywhere' }
const mutedLabel: React.CSSProperties = { fontSize: 'var(--admin-fs-label)', color: 'var(--admin-text-muted)' }
const dangerText: React.CSSProperties = { color: 'var(--status-danger-fg)', ...wrapText }

const RESEND_ERROR = 'Could not send again. Try again in a moment.'

const timeFormat = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/Prague',
  day: '2-digit',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
})

/** "18 Dec, 11:00" in Prague time; the input as given when it is not a date. */
export function formatPushTime(iso: string): string {
  const t = Date.parse(iso)
  return Number.isNaN(t) ? iso : timeFormat.format(new Date(t))
}

function plural(n: number, one: string, many: string): string {
  return n === 1 ? one : many
}

function failureLine(failed: NonNullable<GnetPushSummary['failed']>): string {
  const parts: string[] = [`${failed.code} did not reach GNet.`]
  if (failed.at && failed.error) parts.push(`Failed at ${formatPushTime(failed.at)}: ${failed.error}.`)
  else if (failed.at) parts.push(`Failed at ${formatPushTime(failed.at)}.`)
  else if (failed.error) parts.push(`${failed.error}.`)
  if (failed.exhausted) {
    parts.push('Automatic retries stopped. Use Send again.')
  } else if (failed.nextAttemptAt) {
    parts.push(
      `Next attempt at ${formatPushTime(failed.nextAttemptAt)} (${failed.retriesLeft} ${plural(failed.retriesLeft, 'retry', 'retries')} left).`,
    )
  }
  return parts.join(' ')
}

export interface GnetPushBlockProps {
  booking: Pick<AdminBooking, 'id' | 'status' | 'gnet'>
  onPatched: (id: string, patch: Partial<AdminBooking>) => void
}

export function GnetPushBlock({ booking, onPatched }: GnetPushBlockProps) {
  const id = booking.id
  const push = booking.gnet?.push ?? null
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [closeOpen, setCloseOpen] = useState(false)
  // A second click before React re-renders must not send a second request.
  const inFlight = useRef(false)

  function patchPush(next: GnetPushSummary | null) {
    // The row of a partner booking always carries its gnet snapshot; without one there is nothing to attach a summary to.
    if (!booking.gnet) return
    onPatched(id, { gnet: { ...booking.gnet, push: next } })
  }

  async function resend() {
    if (inFlight.current) return
    inFlight.current = true
    setSending(true)
    setError(null)
    try {
      const res = await fetch(`/api/admin/bookings/${id}/gnet-resend`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      })
      const data = await res.json().catch(() => ({}))
      if (res.ok) {
        patchPush((data?.push ?? null) as GnetPushSummary | null)
        return
      }
      setError(typeof data?.error === 'string' && data.error ? data.error : RESEND_ERROR)
    } catch {
      setError(RESEND_ERROR)
    } finally {
      inFlight.current = false
      setSending(false)
    }
  }

  const closed = push?.exchangeClosed ?? null
  const partnerLine = push ? partnerVersusOursLine(push.furthestDelivered, booking.status) : null
  const canResend = !!push && push.canResend && !closed
  const canClose = !!push && push.awaitingClose && !push.closeRequested && !closed
  const awaitingClose = !!push && push.awaitingClose && !closed

  return (
    <div
      data-testid={`gnet-push-block-${id}`}
      style={{ display: 'flex', flexDirection: 'column', gap: '8px', ...wrapText }}
    >
      {push === null ? (
        <span style={mutedLabel}>GNet exchange status unavailable.</span>
      ) : (
        <>
          {closed ? (
            <span data-testid={`gnet-push-closed-${id}`}>{exchangeClosedLine(closed, formatPushTime)}</span>
          ) : push.failed ? (
            <div data-testid={`gnet-push-failure-${id}`} style={dangerText}>
              {failureLine(push.failed)}
              {push.waiting > 1 && (
                <>
                  {' '}
                  {push.waiting - 1} more {plural(push.waiting - 1, 'code', 'codes')} waiting behind it.
                </>
              )}
            </div>
          ) : push.lastDelivered ? (
            <span>
              Last code sent: {push.lastDelivered.code}, {formatPushTime(push.lastDelivered.at)}.
            </span>
          ) : (
            <span style={mutedLabel}>Nothing sent to GNet yet.</span>
          )}
          {push.refusedCancel && (
            <div data-testid={`gnet-push-refused-cancel-${id}`} style={dangerText}>
              {REFUSED_CANCEL_TEXT}
            </div>
          )}
          {partnerLine && <span data-testid={`gnet-push-partner-${id}`}>{partnerLine}</span>}
          {(push.declined || awaitingClose) && (
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px' }}>
              {push.declined && (
                <div data-testid={`gnet-push-declined-${id}`} style={{ display: 'flex', flexDirection: 'column', gap: '4px', ...wrapText }}>
                  <span>
                    <BadgeShell family="danger" label="Declined by us" />
                  </span>
                  <span>{DECLINE_REASON_LABELS[push.declined.reasonCode] ?? push.declined.reasonCode}</span>
                  {push.declined.comment && <span style={{ ...mutedLabel, ...wrapText }}>{push.declined.comment}</span>}
                </div>
              )}
              {awaitingClose && (
                <span data-testid={`gnet-push-awaiting-close-${id}`}>
                  <BadgeShell family="amber" label="Awaiting close" />
                </span>
              )}
            </div>
          )}
          {(canResend || canClose) && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
              {canResend && (
                <button
                  type="button"
                  data-testid={`gnet-push-resend-${id}`}
                  onClick={(e) => {
                    e.stopPropagation()
                    void resend()
                  }}
                  disabled={sending}
                  style={{ ...actionButton, cursor: sending ? 'not-allowed' : 'pointer', opacity: sending ? 0.6 : 1 }}
                >
                  {sending ? 'Sending...' : 'Send again'}
                </button>
              )}
              {canClose && (
                <button
                  type="button"
                  data-testid={`gnet-push-close-${id}`}
                  onClick={(e) => {
                    e.stopPropagation()
                    setCloseOpen(true)
                  }}
                  style={{ ...actionButton, cursor: 'pointer' }}
                >
                  Close trip
                </button>
              )}
            </div>
          )}
          {error && (
            <div role="alert" data-testid={`gnet-push-error-${id}`} style={dangerText}>
              {error}
            </div>
          )}
          {canClose && (
            <GnetCloseTripDialog
              bookingId={id}
              prefillEur={push.closePrefillEur}
              open={closeOpen}
              onClose={() => setCloseOpen(false)}
              onClosed={(next) => {
                setCloseOpen(false)
                patchPush(next)
              }}
            />
          )}
        </>
      )}
    </div>
  )
}

const actionButton: React.CSSProperties = {
  minHeight: '44px',
  padding: '0 24px',
  background: 'transparent',
  border: '1px solid var(--admin-accent)',
  color: 'var(--admin-accent)',
  borderRadius: 'var(--admin-radius-md)',
  fontFamily: 'var(--font-montserrat)',
  fontSize: 'var(--admin-fs-body)',
  fontWeight: 'var(--admin-fw-strong)',
}
