'use client'
import React from 'react'
import { BadgeShell, type BadgeFamily } from '../StatusBadge'
import type { AdminBooking } from '../bookingTypes'
import {
  PARTNER_CHANGE_MARKER_LABELS,
  partnerChangeMarkers,
  type GnetPartnerChangeSummary,
  type PartnerChangeMarkerKind,
} from '@/lib/gnet-partner-change'

// Phase 99 plan 06 (D-05, D-07, D-13, D-16, D-17, D-18): partner change chips for the bookings list and the dispatch
// board. Derived at render from the summary the list API attaches (booking.gnet.partner_changes); nothing is stored.
// Only fixed labels and a time are shown: never partner text, a field value or a reason sentence (T-99-22).

const FAMILY: Record<PartnerChangeMarkerKind, BadgeFamily> = {
  partner_cancel_refused: 'danger',
  partner_update_refused: 'danger',
  partner_changed: 'amber',
  driver_not_seen: 'amber',
  price_check: 'amber',
  cancelled_by_partner: 'danger',
}

/** These two say when in the chip itself (D-05, D-17); the others keep the time in the title. */
const TIME_IN_TEXT: ReadonlyArray<PartnerChangeMarkerKind> = ['partner_cancel_refused', 'cancelled_by_partner']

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
  if (!iso) return null
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return null
  return date.toLocaleString('en-GB', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Europe/Prague',
  })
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
          <span key={kind} data-testid={`gnet-partner-marker-${kind}-${booking.id}`} title={title}>
            <BadgeShell family={FAMILY[kind]} label={TIME_IN_TEXT.includes(kind) ? title : label} />
          </span>
        )
      })}
    </>
  )
}
