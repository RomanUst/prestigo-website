'use client'
import React, { useEffect, useState } from 'react'
import type { AppStep } from '@/app/api/admin/bookings/[id]/driver-app-steps/route'
import { DRIVER_STEP_LABEL } from '@/lib/booking-status'
import { getPragueTodayISO } from '@/lib/prague-date'

// Phase 104 plan 104-10 (API-06, O-9): when the driver tapped each step in the app and when it reached the server, for
// every booking status, because a dispute starts after the trip. Two plain times: a phone without signal is not a late
// driver, so no colour, difference or word judges the gap. A booking without a step from the app shows nothing; steps that
// could not be loaded say so, because "no steps" would be wrong evidence.

const TIME = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/Prague',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
})
const DAY = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Prague', day: 'numeric', month: 'short' })

/** HH:MM:SS in Prague, with the date in front when that is not the pickup day. */
export function formatMoment(iso: string, pickupDate: string): string {
  const moment = new Date(iso)
  if (Number.isNaN(moment.getTime())) return iso
  const time = TIME.format(moment)
  return getPragueTodayISO(moment) === pickupDate ? time : `${DAY.format(moment)} ${time}`
}

const labelOf = ({ kind, step }: AppStep) =>
  kind === 'request_no_show' ? 'No-show request' : step ? DRIVER_STEP_LABEL[step] : 'Step'

export const headingStyle: React.CSSProperties = {
  fontSize: '11px',
  fontWeight: 300,
  color: 'var(--warmgrey)',
  textTransform: 'uppercase',
  letterSpacing: '0.3em',
  fontFamily: 'var(--font-montserrat)',
  marginBottom: '8px',
}
export const textStyle: React.CSSProperties = {
  fontFamily: 'var(--font-montserrat)',
  fontSize: 'var(--admin-fs-body)',
  color: 'var(--admin-text)',
}
export const mutedStyle: React.CSSProperties = {
  fontFamily: 'var(--font-montserrat)',
  fontSize: 'var(--admin-fs-label)',
  color: 'var(--admin-text-muted)',
}

interface DriverAppStepsProps {
  bookingId: string
  /** A change of status means a step may have arrived: the list is read again. */
  bookingStatus: string
  /** bookings.pickup_date, YYYY-MM-DD in Prague. */
  pickupDate: string
  refreshKey?: number
}

export function DriverAppSteps({ bookingId, bookingStatus, pickupDate, refreshKey = 0 }: DriverAppStepsProps) {
  const [read, setRead] = useState<{ bookingId: string; steps: AppStep[]; failed: boolean } | null>(null)

  useEffect(() => {
    // False once a newer read has started, so a late answer writes nothing.
    let current = true
    async function load() {
      let steps: AppStep[] = []
      let failed = true
      try {
        const res = await fetch(`/api/admin/bookings/${bookingId}/driver-app-steps`)
        if (res.ok) {
          const data = await res.json()
          if (Array.isArray(data?.steps)) {
            steps = data.steps
            failed = data.incomplete === true
          }
        }
      } catch {
        // Told by the line below; the booking card stays as it is.
      }
      if (!current) return
      setRead((before) => {
        // A read that failed takes no step away that is already shown for this booking.
        const shown = before?.bookingId === bookingId ? before.steps : []
        return { bookingId, steps: failed && shown.length > steps.length ? shown : steps, failed }
      })
    }
    void load()
    return () => {
      current = false
    }
  }, [bookingId, bookingStatus, refreshKey])

  if (!read || read.bookingId !== bookingId || (read.steps.length === 0 && !read.failed)) return null

  const failure = read.failed ? <div style={mutedStyle}>Could not load the steps from the app.</div> : null
  if (read.steps.length === 0) {
    return (
      <div data-testid="driver-app-steps" style={{ marginTop: '16px' }}>
        {failure}
      </div>
    )
  }

  return (
    <div data-testid="driver-app-steps" style={{ marginTop: '16px' }}>
      <div style={headingStyle}>Steps from the app</div>
      <ol style={{ listStyle: 'none', margin: 0, padding: 0 }}>
        {read.steps.map((step) => (
          <li key={`${step.receivedAt} ${step.kind} ${step.step}`} style={{ marginBottom: '8px' }}>
            <div style={textStyle}>{labelOf(step)}</div>
            <div style={mutedStyle}>
              Tapped <span style={textStyle}>{formatMoment(step.tappedAt, pickupDate)}</span>
            </div>
            <div style={mutedStyle}>
              Reached the server <span style={textStyle}>{formatMoment(step.receivedAt, pickupDate)}</span>
            </div>
          </li>
        ))}
      </ol>
      <div style={mutedStyle}>Waiting and no-show count from the time a step reached the server.</div>
      {failure}
    </div>
  )
}
