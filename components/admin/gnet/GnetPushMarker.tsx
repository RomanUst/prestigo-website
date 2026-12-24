'use client'
import React from 'react'
import { BadgeShell, type BadgeFamily } from '../StatusBadge'
import type { AdminBooking } from '../bookingTypes'
import {
  DECLINE_REASON_LABELS,
  GNET_PUSH_MARKER_LABELS,
  gnetPushMarkers,
  type GnetPushMarkerKind,
} from '@/lib/gnet-push-state'

// Phase 97 plan 10 (D-09, D-15, D-19, D-03): chips for the places where the office scans many bookings (the bookings list
// and the dispatch board). Derived at render from the push summary the list API attaches (booking.gnet.push); nothing is
// stored. Only fixed labels, the preset decline-reason label and the failed code are shown: never the GNet error text and
// never the office's decline comment (T-97-34). Both stay in the booking view.

const FAMILY: Record<GnetPushMarkerKind, BadgeFamily> = {
  push_failed: 'danger',
  cancel_refused: 'danger',
  awaiting_close: 'amber',
  declined: 'danger',
}

export function GnetPushMarker({
  booking,
  only,
}: {
  booking: Pick<AdminBooking, 'id' | 'booking_source' | 'gnet'>
  only?: ReadonlyArray<GnetPushMarkerKind>
}) {
  if (booking.booking_source !== 'gnet') return null
  const push = booking.gnet?.push
  const kinds = gnetPushMarkers(push).filter(kind => !only || only.includes(kind))
  if (!push || kinds.length === 0) return null

  return (
    <>
      {kinds.map(kind => {
        let label: string = GNET_PUSH_MARKER_LABELS[kind]
        let title = label
        if (kind === 'declined' && push.declined) {
          label = `${label}: ${DECLINE_REASON_LABELS[push.declined.reasonCode] ?? ''}`.replace(/: $/, '')
          title = label
        }
        if (kind === 'push_failed' && push.failed) title = `${label}: ${push.failed.code}`
        return (
          <span key={kind} data-testid={`gnet-push-marker-${kind}-${booking.id}`} title={title}>
            <BadgeShell family={FAMILY[kind]} label={label} />
          </span>
        )
      })}
    </>
  )
}
