'use client'
import React from 'react'
import { BadgeShell } from '../StatusBadge'
import { isTestBooking, TEST_MARK, TEST_MARK_TITLE } from '@/lib/gnet-test-flag'

// Phase 100 plan 17 (D-12): the one TEST chip of the bookings list, the board card and the booking header. A kind of
// record, not a state: the neutral family, never in a status column. It renders nothing unless the booking is test.

const wrapperStyle: React.CSSProperties = { marginLeft: '8px', display: 'inline-flex', maxWidth: '100%' }

export function GnetTestBadge({
  booking,
  testId,
  style,
}: {
  booking: { is_test?: unknown } | null | undefined
  testId: string
  /** For a place with its own spacing (the 8px left margin is the list's). */
  style?: React.CSSProperties
}) {
  if (!isTestBooking(booking)) return null
  return (
    <span data-testid={testId} title={TEST_MARK_TITLE} style={{ ...wrapperStyle, ...style }}>
      <BadgeShell family="neutral" label={TEST_MARK} />
    </span>
  )
}
