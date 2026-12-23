'use client'
import React from 'react'
import type { AdminBooking } from '../bookingTypes'
import { formatPushTime } from './pushTime'
import type { GnetPositionSummary } from '@/lib/gnet-position-info'

// Phase 101 (D-30, D-31): whether the driver's position reaches GNet, for the booking view of a partner trip. Derived at
// render from the summary the list API attaches (booking.gnet.position); nothing is fetched or stored here. Only fixed
// sentences, times, counts and our own failure codes are shown, never a coordinate.

type PositionBooking = Pick<AdminBooking, 'id' | 'gnet'> & Partial<Pick<AdminBooking, 'booking_source'>>

/** The position summary of a partner booking; null for any other booking and while the list sends none. */
function positionOf(booking: PositionBooking): GnetPositionSummary | null {
  if (booking.booking_source !== 'gnet') return null
  return booking.gnet?.position ?? null
}

/** The one sentence of the booking view. */
export function positionLineText(position: GnetPositionSummary, formatTime: (iso: string) => string): string {
  switch (position.state) {
    case 'arriving': {
      return `Driver position: arriving. Last sent to GNet ${formatTime(position.lastDeliveredAt as string)}, ${position.deliveredCount} sent so far.`
    }
    default:
      return 'Driver position: could not be read.'
  }
}

export function GnetPositionLine({ booking }: { booking: PositionBooking }) {
  const position = positionOf(booking)
  if (!position) return null
  return (
    <span data-testid={`gnet-position-line-${booking.id}`} data-state={position.state}>
      {positionLineText(position, formatPushTime)}
    </span>
  )
}
