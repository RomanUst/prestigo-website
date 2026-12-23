'use client'
import React from 'react'
import { BadgeShell } from '../StatusBadge'
import type { AdminBooking } from '../bookingTypes'
import { formatPushTime } from './pushTime'
import type { GnetPositionSummary } from '@/lib/gnet-position-info'

// Phase 101 (D-30, D-31): whether the driver's position reaches GNet, for the booking view and the dispatch board card of
// a partner trip. Derived at render from the summary the list API attaches (booking.gnet.position); nothing is fetched or
// stored here. Only fixed sentences, times, counts and our own failure codes are shown, never a coordinate.

type PositionBooking = Pick<AdminBooking, 'id' | 'gnet'> & Partial<Pick<AdminBooking, 'booking_source'>>

/** The position summary of a partner booking; null for any other booking and while the list sends none. */
function positionOf(booking: PositionBooking): GnetPositionSummary | null {
  if (booking.booking_source !== 'gnet') return null
  return booking.gnet?.position ?? null
}

/** Our own failure codes. The value travelled through the database, so it is checked again before it is shown. */
const ERROR_CODE = /^[a-z0-9_]{1,40}$/

/** The one sentence of the booking view. A state this screen does not know reads as not read, never as silence. */
export function positionLineText(position: GnetPositionSummary, formatTime: (iso: string) => string): string {
  switch (position.state) {
    case 'arriving': {
      const at = position.lastDeliveredAt ? `Last sent to GNet ${formatTime(position.lastDeliveredAt)}, ` : ''
      return `Driver position: arriving. ${at}${position.deliveredCount} sent so far.`
    }
    case 'none': {
      const code = position.errorCode && ERROR_CODE.test(position.errorCode) ? ` Last error: ${position.errorCode}.` : ''
      return `Driver position: none for ${position.silentMinutes} min.${code}`
    }
    case 'not_shared':
      return position.phoneState === 'denied'
        ? "Driver position: not shared. Location is refused on the driver's phone."
        : "Driver position: not shared. The driver's phone has no position."
    case 'waiting':
      return position.waitingFor === 'en_route'
        ? 'Driver position: waiting. EN_ROUTE has not reached GNet yet.'
        : "Driver position: waiting for the first position from the driver's phone."
    case 'not_started':
      return 'Driver position: not started.'
    case 'ended':
      return 'Driver position: ended.'
    default:
      return 'Driver position: could not be read.'
  }
}

// The two states that want the office's attention are amber; the quiet ones read like the other notes of the block.
const attentionStyle: React.CSSProperties = { color: 'var(--status-amber-fg)' }
const quietStyle: React.CSSProperties = { fontSize: 'var(--admin-fs-label)', color: 'var(--admin-text-muted)' }

function lineStyle(state: GnetPositionSummary['state']): React.CSSProperties {
  const tone = state === 'arriving' ? {} : state === 'none' || state === 'not_shared' ? attentionStyle : quietStyle
  return { overflowWrap: 'anywhere', ...tone }
}

export function GnetPositionLine({ booking }: { booking: PositionBooking }) {
  const position = positionOf(booking)
  if (!position) return null
  return (
    <span
      data-testid={`gnet-position-line-${booking.id}`}
      data-state={position.state}
      style={lineStyle(position.state)}
    >
      {positionLineText(position, formatPushTime)}
    </span>
  )
}

/**
 * D-31: only silence and a phone that does not share raise the chip. A failed read (unknown) does not, so it never looks
 * like a silent driver.
 */
export function positionNeedsMarker(position: GnetPositionSummary | null | undefined): boolean {
  return position?.state === 'none' || position?.state === 'not_shared'
}

function markerTitle(position: GnetPositionSummary): string {
  if (position.state === 'none') return `No driver position at GNet for ${position.silentMinutes} min`
  return position.phoneState === 'denied'
    ? "Driver position is not shared: Location is refused on the driver's phone"
    : "Driver position is not shared: the driver's phone has no position"
}

/** The board chip. Its text is short so it fits the narrow column; the title says why. */
export function GnetPositionMarker({ booking }: { booking: PositionBooking }) {
  const position = positionOf(booking)
  if (!position || !positionNeedsMarker(position)) return null
  return (
    <span data-testid={`gnet-position-marker-${booking.id}`} title={markerTitle(position)}>
      <BadgeShell family="amber" label="No position" />
    </span>
  )
}
