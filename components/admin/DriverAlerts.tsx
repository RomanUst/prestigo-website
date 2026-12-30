'use client'
import React, { useEffect, useState } from 'react'
import type { BookingAlert } from '@/app/api/admin/bookings/[id]/driver-alerts/route'
import type { AlertKind } from '@/shared/driver-api'
import { formatMoment, headingStyle, mutedStyle, textStyle } from './DriverAppSteps'

// Phase 106 plan 106-05 (PUSH-04, PUSH-05): what became of the alerts to the driver about this booking. Nobody can tell
// whether a phone showed an alert, so no line here says so: Apple or Google taking it, and the driver opening it, are all
// that is known. A booking without alerts shows nothing; alerts that could not be loaded say so.

const KIND_LABEL: Record<AlertKind, string> = {
  offer: 'New offer',
  trip_changed: 'Trip changed',
  vehicle_changed: 'Vehicle changed',
  trip_cancelled: 'Trip cancelled',
  trip_removed: 'Trip taken off the list',
  reminder_evening: 'Reminder, evening before',
  reminder_2h: 'Reminder, 2 hours before',
}

function stateOf(alert: BookingAlert, moment: (iso: string) => string): string {
  if (alert.seenAt) return `Seen ${moment(alert.seenAt)}`
  if (alert.channel === 'none') return 'Not sent: no phone or browser to send it to'
  if (alert.failedAt) return 'Could not be sent'
  if (alert.acceptedAt) {
    const by = alert.channel === 'web' ? "the browser's service" : 'Apple or Google'
    return `Taken by ${by} ${moment(alert.acceptedAt)}, not seen yet`
  }
  return alert.sentAt ? `Sent ${moment(alert.sentAt)}, not confirmed yet` : 'Not sent'
}

const flagStyle: React.CSSProperties = { ...mutedStyle, color: 'var(--status-danger-fg)' }

interface DriverAlertsProps {
  bookingId: string
  /** A change of status means that an alert may have been sent: the list is read again. */
  bookingStatus: string
  /** bookings.pickup_date, YYYY-MM-DD in Prague. */
  pickupDate: string
  refreshKey?: number
}

export function DriverAlerts({ bookingId, bookingStatus, pickupDate, refreshKey = 0 }: DriverAlertsProps) {
  const [read, setRead] = useState<{ bookingId: string; alerts: BookingAlert[]; failed: boolean } | null>(null)

  useEffect(() => {
    // False once a newer read has started, so a late answer writes nothing.
    let current = true
    async function load() {
      let alerts: BookingAlert[] | null = null
      try {
        const res = await fetch(`/api/admin/bookings/${bookingId}/driver-alerts`)
        const data = res.ok ? await res.json() : null
        if (Array.isArray(data?.alerts)) alerts = data.alerts
      } catch {
        // Told by the line below.
      }
      if (!current) return
      setRead((before) => ({
        bookingId,
        // A read that failed takes no line away that is already shown for this booking.
        alerts: alerts ?? (before?.bookingId === bookingId ? before.alerts : []),
        failed: alerts === null,
      }))
    }
    void load()
    return () => {
      current = false
    }
  }, [bookingId, bookingStatus, refreshKey])

  if (!read || read.bookingId !== bookingId || (read.alerts.length === 0 && !read.failed)) return null
  const moment = (iso: string) => formatMoment(iso, pickupDate)

  return (
    <div data-testid="driver-alerts" style={{ marginTop: '16px' }}>
      {read.alerts.length > 0 && (
        <>
          <div style={headingStyle}>Alerts to the driver</div>
          <ol style={{ listStyle: 'none', margin: 0, padding: 0 }}>
            {read.alerts.map((alert) => (
              <li key={alert.id} style={{ marginBottom: '8px' }}>
                <div style={textStyle}>
                  {KIND_LABEL[alert.kind] ?? 'Alert'}
                  {alert.driverName ? ` · ${alert.driverName}` : ''}
                </div>
                <div style={mutedStyle}>
                  {moment(alert.createdAt)} · {stateOf(alert, moment)}
                </div>
                {alert.notSeen && (
                  <div style={flagStyle}>
                    Not seen: call the driver{alert.warnedAt ? `. The office got an email ${moment(alert.warnedAt)}` : ''}
                  </div>
                )}
              </li>
            ))}
          </ol>
        </>
      )}
      {read.failed && <div style={mutedStyle}>Could not load the alerts to the driver.</div>}
    </div>
  )
}
