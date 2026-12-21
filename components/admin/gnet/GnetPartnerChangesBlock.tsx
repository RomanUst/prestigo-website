'use client'
import React, { useRef, useState } from 'react'
import type { AdminBooking } from '../bookingTypes'
import { formatPushTime } from './pushTime'
import { PARTNER_CHANGE_MARKER_LABELS, type GnetPartnerChangeSummary } from '@/lib/gnet-partner-change'

// Phase 99 plan 10 (D-05, D-07, D-16): the "Partner changes" field of a partner booking, with the "Reviewed" press.
// Presentational over the summary the list API attaches (booking.gnet.partner_changes). Fixed labels and times only:
// the values the partner sent are read in the change history below, never here.

type PartnerEvent = GnetPartnerChangeSummary['unreviewed'][number]

const REVIEW_ERROR = 'Could not mark as reviewed. Try again.'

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

function eventLabel(event: PartnerEvent): string {
  if (event.kind === 'cancel') {
    return PARTNER_CHANGE_MARKER_LABELS[event.outcome === 'refused' ? 'partner_cancel_refused' : 'cancelled_by_partner']
  }
  return PARTNER_CHANGE_MARKER_LABELS[event.outcome === 'refused' ? 'partner_update_refused' : 'partner_changed']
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

  async function markReviewed(current: GnetPartnerChangeSummary) {
    if (inFlight.current) return
    inFlight.current = true
    setSaving(true)
    setError(null)
    try {
      const res = await fetch(`/api/admin/bookings/${id}/gnet-change-reviewed`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      })
      if (!res.ok) {
        setError(REVIEW_ERROR)
        return
      }
      const data = await res.json().catch(() => ({}))
      const fresh = (data?.partnerChanges ?? null) as GnetPartnerChangeSummary | null
      onPatched(id, { gnet: { ...gnet, partner_changes: fresh ?? reviewedLocally(current) } })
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
      {changes.unreviewed.map((event) => (
        <div key={event.id} data-testid={`gnet-partner-event-${event.id}`}>
          <span>{eventLabel(event)}</span> <span style={mutedLabel}>{formatPushTime(event.at)}</span>
        </div>
      ))}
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
