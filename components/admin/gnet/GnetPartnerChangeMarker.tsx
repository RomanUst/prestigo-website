'use client'
import React from 'react'
import { BadgeShell, type BadgeFamily } from '../StatusBadge'
import type { AdminBooking } from '../bookingTypes'
import { formatPushTime } from './pushTime'
import {
  PARTNER_CHANGE_MARKER_LABELS,
  PARTNER_CHANGE_MARKER_SHORT_LABELS,
  partnerChangeMarkers,
  type GnetPartnerChangeSummary,
  type PartnerChangeMarkerKind,
} from '@/lib/gnet-partner-change'

// Phase 99 plan 06 (D-05, D-07, D-13, D-16, D-17, D-18): partner change chips for the bookings list and the dispatch
// board. Derived at render from the summary the list API attaches (booking.gnet.partner_changes); nothing is stored.
// Only fixed labels and a time are shown: never partner text, a field value or a reason sentence (T-99-22).
//
// Plan 99-19 (99-REVIEW-UI UWR-06): a chip shows a short label; the full sentence and the Prague time are in its title
// and in the booking view. The two kinds D-05 and D-17 want timed also show the time on a second muted line under the
// chip, not inside it. So that a chip cannot widen the 120px status column or a board card, the badge may wrap and its
// wrapper may shrink (min-width 0, max-width 100%). That layout rule is stated and tested in CSS terms only: it has not
// been seen in a browser.

const FAMILY: Record<PartnerChangeMarkerKind, BadgeFamily> = {
  partner_cancel_refused: 'danger',
  partner_update_refused: 'danger',
  partner_changed: 'amber',
  driver_not_seen: 'amber',
  price_check: 'amber',
  cancelled_by_partner: 'danger',
}

/** These two say when under the chip (D-05, D-17); the others keep the time in the title. */
const TIME_UNDER_CHIP: ReadonlyArray<PartnerChangeMarkerKind> = ['partner_cancel_refused', 'cancelled_by_partner']

const wrapperStyle: React.CSSProperties = {
  display: 'inline-flex', flexDirection: 'column', alignItems: 'flex-start', gap: '2px', minWidth: 0, maxWidth: '100%',
}
const timeStyle: React.CSSProperties = { fontSize: 'var(--admin-fs-label)', color: 'var(--admin-text-muted)' }

const MARKED_AT: Record<PartnerChangeMarkerKind, (s: GnetPartnerChangeSummary) => string | null> = {
  partner_cancel_refused: s => s.cancelRefusedAt,
  partner_update_refused: s => s.updateRefusedAt,
  partner_changed: s => s.changedAt,
  driver_not_seen: s => s.driverNotSeenAt,
  // The price mark carries no time of its own: the newest unreviewed applied change that set it (unreviewed is newest
  // first).
  price_check: s =>
    s.unreviewed.find(e => e.kind === 'update' && e.outcome === 'applied' && e.priceCheck)?.at ?? null,
  cancelled_by_partner: s => s.cancelledByPartnerAt,
}

/** Prague time, as dispatch reads it; an unreadable value adds nothing. */
function markedTime(iso: string | null): string | null {
  return iso && !Number.isNaN(Date.parse(iso)) ? formatPushTime(iso) : null
}

export function GnetPartnerChangeMarker({
  booking,
  only,
}: {
  booking: Pick<AdminBooking, 'id' | 'booking_source' | 'gnet'>
  only?: ReadonlyArray<PartnerChangeMarkerKind>
}) {
  if (booking.booking_source !== 'gnet') return null
  const changes = booking.gnet?.partner_changes
  const kinds = partnerChangeMarkers(changes).filter(kind => !only || only.includes(kind))
  if (!changes || kinds.length === 0) return null

  return (
    <>
      {kinds.map(kind => {
        const label = PARTNER_CHANGE_MARKER_LABELS[kind]
        const at = markedTime(MARKED_AT[kind](changes))
        const title = at ? `${label} · ${at}` : label
        return (
          <span key={kind} data-testid={`gnet-partner-marker-${kind}-${booking.id}`} title={title} style={wrapperStyle}>
            <BadgeShell family={FAMILY[kind]} label={PARTNER_CHANGE_MARKER_SHORT_LABELS[kind]} wrap />
            {at && TIME_UNDER_CHIP.includes(kind) && (
              <span data-testid={`gnet-partner-marker-time-${kind}-${booking.id}`} style={timeStyle}>{at}</span>
            )}
          </span>
        )
      })}
    </>
  )
}
