'use client'
import React, { useRef, useState } from 'react'
import type { AdminBooking } from '../bookingTypes'
import { formatPushTime } from './pushTime'
import {
  PARTNER_CHANGE_MARKER_LABELS,
  PARTNER_REFUSAL_REASON_LABELS,
  formatReferenceAmount,
  officeFieldLabel,
  type GnetPartnerChangeSummary,
} from '@/lib/gnet-partner-change'

// Phase 99 plan 10 (D-05, D-07, D-09, D-13, D-16, D-17, D-18): the "Partner changes" field of a partner booking, with
// the "Reviewed" press. Presentational over the summary the list API attaches (booking.gnet.partner_changes). Fixed
// labels, field names, times and the computed reference figure only: the values the partner sent are read in the change
// history below, never here.

type PartnerEvent = GnetPartnerChangeSummary['unreviewed'][number]

const REVIEW_ERROR = 'Could not mark as reviewed. Try again.'
/** The most events one press can name (the route's limit). */
const MAX_REVIEWED_EVENTS = 100
const DRIVER_NOT_SEEN_LINE = 'Driver has not seen the change yet'
const ASSIGNMENT_REMOVED_LINE = 'The assigned vehicle no longer fits the new class: driver and vehicle were removed'
const INSIDE_HOUR_LINE = 'The new pickup is less than 1 hour away'
const PRICE_CHECK_LINE = 'Check the price: the agreed price stays. Newly computed reference: '
const HISTORY_LINE = 'Values: see Change history below.'

const wrapText: React.CSSProperties = { overflowWrap: 'anywhere' }
const mutedLabel: React.CSSProperties = { fontSize: 'var(--admin-fs-label)', color: 'var(--admin-text-muted)' }
const dangerText: React.CSSProperties = { color: 'var(--status-danger-fg)', ...wrapText }

/** Anything the office still has to read: an unreviewed request, a change the driver has not seen, or a partner cancel. */
export function hasPartnerChangeContent(summary: GnetPartnerChangeSummary | null | undefined): boolean {
  if (!summary) return false
  return summary.unreviewed.length > 0 || summary.driverNotSeenAt !== null || summary.cancelledByPartnerAt !== null
}

/** What "Reviewed" leaves behind (D-13, D-17), for an answer that could not read the summary back. */
function reviewedLocally(summary: GnetPartnerChangeSummary): GnetPartnerChangeSummary {
  return {
    ...summary,
    unreviewed: [],
    cancelRefusedAt: null,
    updateRefusedAt: null,
    changedAt: null,
    priceCheck: null,
  }
}

/**
 * The unreviewed events that get a line of their own: refused cancels, refused updates, then applied changes, each group
 * newest first (the summary's order). An accepted cancel has none: "Cancelled by partner" above already says it.
 */
function listedEvents(events: ReadonlyArray<PartnerEvent>): PartnerEvent[] {
  return [
    ...events.filter((e) => e.kind === 'cancel' && e.outcome === 'refused'),
    ...events.filter((e) => e.kind === 'update' && e.outcome === 'refused'),
    ...events.filter((e) => e.kind === 'update' && e.outcome === 'applied'),
  ]
}

function eventText(event: PartnerEvent): string {
  const reason = event.reason ? ` (${PARTNER_REFUSAL_REASON_LABELS[event.reason]})` : ''
  if (event.kind === 'cancel') return `${PARTNER_CHANGE_MARKER_LABELS.partner_cancel_refused}${reason}`
  const fields = event.fields.length > 0 ? `: ${event.fields.map(officeFieldLabel).join(', ')}` : ''
  if (event.outcome === 'refused') return `${PARTNER_CHANGE_MARKER_LABELS.partner_update_refused}${reason}${fields}`
  return `${PARTNER_CHANGE_MARKER_LABELS.partner_changed}${fields}`
}

function EventLine({ event }: { event: PartnerEvent }) {
  return (
    <div data-testid={`gnet-partner-event-${event.id}`} style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
      <div style={event.outcome === 'refused' ? dangerText : wrapText}>
        <span>{eventText(event)}</span> <span style={mutedLabel}>{formatPushTime(event.at)}</span>
      </div>
      {event.assignmentRemoved && <div style={dangerText}>{ASSIGNMENT_REMOVED_LINE}</div>}
      {event.pickupMovedInsideHour && <div style={dangerText}>{INSIDE_HOUR_LINE}</div>}
    </div>
  )
}

export interface GnetPartnerChangesBlockProps {
  booking: Pick<AdminBooking, 'id' | 'gnet'>
  onPatched: (id: string, patch: Partial<AdminBooking>) => void
  /** Called after a successful press: the change history has a new partner_reviewed row. */
  onReviewed?: () => void
}

export function GnetPartnerChangesBlock({ booking, onPatched, onReviewed }: GnetPartnerChangesBlockProps) {
  const id = booking.id
  const changes = booking.gnet?.partner_changes ?? null
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // A second click before React re-renders must not send a second request.
  const inFlight = useRef(false)

  if (!booking.gnet || !changes || !hasPartnerChangeContent(changes)) return null
  const gnet = booking.gnet
  const listed = listedEvents(changes.unreviewed)
  const reference = changes.priceCheck?.referenceAmountEur ?? null

  // `current` is the summary the button was drawn from: the press confirms those events and no later one (D-05).
  async function markReviewed(current: GnetPartnerChangeSummary) {
    if (inFlight.current) return
    inFlight.current = true
    setSaving(true)
    setError(null)
    const eventIds = current.unreviewed.slice(0, MAX_REVIEWED_EVENTS).map((e) => e.id)
    try {
      const res = await fetch(`/api/admin/bookings/${id}/gnet-change-reviewed`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ eventIds }),
      })
      if (!res.ok) {
        setError(REVIEW_ERROR)
        return
      }
      const data = await res.json().catch(() => ({}))
      const fresh = (data?.partnerChanges ?? null) as GnetPartnerChangeSummary | null
      // Without a fresh summary the marks are cleared here only when every unreviewed event was named.
      const fallback = eventIds.length === current.unreviewed.length ? reviewedLocally(current) : current
      onPatched(id, { gnet: { ...gnet, partner_changes: fresh ?? fallback } })
      onReviewed?.()
    } catch {
      setError(REVIEW_ERROR)
    } finally {
      inFlight.current = false
      setSaving(false)
    }
  }

  return (
    <div
      data-testid={`gnet-partner-changes-${id}`}
      style={{ display: 'flex', flexDirection: 'column', gap: '8px', ...wrapText }}
    >
      {changes.cancelledByPartnerAt && (
        <div data-testid={`gnet-partner-cancelled-${id}`} style={dangerText}>
          <span>{PARTNER_CHANGE_MARKER_LABELS.cancelled_by_partner}</span>{' '}
          <span style={mutedLabel}>{formatPushTime(changes.cancelledByPartnerAt)}</span>
        </div>
      )}
      {listed.map((event) => (
        <EventLine key={event.id} event={event} />
      ))}
      {changes.driverNotSeenAt && <div data-testid={`gnet-partner-driver-not-seen-${id}`}>{DRIVER_NOT_SEEN_LINE}</div>}
      {changes.priceCheck && (
        <div data-testid={`gnet-partner-price-check-${id}`}>
          {`${PRICE_CHECK_LINE}${reference === null ? 'being calculated' : formatReferenceAmount(reference)}`}
        </div>
      )}
      {listed.length > 0 && (
        <span data-testid={`gnet-partner-history-${id}`} style={mutedLabel}>
          {HISTORY_LINE}
        </span>
      )}
      {changes.unreviewed.length > 0 && (
        <div>
          <button
            type="button"
            data-testid={`gnet-partner-reviewed-${id}`}
            onClick={(e) => {
              e.stopPropagation()
              void markReviewed(changes)
            }}
            disabled={saving}
            style={{ ...actionButton, cursor: saving ? 'not-allowed' : 'pointer', opacity: saving ? 0.6 : 1 }}
          >
            {saving ? 'Saving...' : 'Reviewed'}
          </button>
        </div>
      )}
      {error && (
        <div role="alert" data-testid={`gnet-partner-review-error-${id}`} style={dangerText}>
          {error}
        </div>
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
