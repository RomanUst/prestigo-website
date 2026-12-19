'use client'

import React, { useEffect, useRef, useState } from 'react'
import { Modal } from '@/components/admin/Modal'
import { BadgeShell } from '@/components/admin/StatusBadge'
import { errorStyle } from '@/components/admin/adminFieldStyles'
import { vehicleShortLabel } from '@/lib/fleet'
import {
  bodyText,
  dangerButton,
  secondaryButton,
  tripCount,
  type FleetRow,
} from '@/components/admin/fleet/fleet-ui'

// Phase 98 plan 98-10 (S3; D-05, T-98-31): switching a vehicle off. The dialog first reads the trips the switch-off would
// release and shows them; the confirm button stays disabled until that list is loaded. Confirm sends one PATCH
// { active: false, confirm: true }. The release is one transaction on the server, so the dialog shows either full success
// or the release error, never a half result. Admin copy is English literals; theme tokens only. Every reference and name
// is React text only (T-98-30).

const FLEET_API = '/api/admin/fleet'

const LOADING = 'Checking trips that use this vehicle...'
const LIST_ERROR = 'Could not load the trips. Close this dialog and try again.'
const RELEASE_ERROR = 'Could not switch the vehicle off. Nothing was changed. Try again.'
const BODY_NO_TRIPS = 'The vehicle will no longer be offered when you assign a trip. Finished trips keep it.'
const CONSEQUENCE =
  'If you switch it off, each trip loses its driver and vehicle and goes back to the office for a new assignment. A trip that was Assigned goes back to Confirmed; a trip that is still pending or unpaid keeps its status. The drivers are told.'
const PARTNER_NOTE = 'Partner trips: nothing is sent to GNet now. The next assignment sends the new driver and vehicle.'
const RESULT_BACK = 'Driver and vehicle removed, back to Confirmed'
const RESULT_UNCHANGED = 'Driver and vehicle removed, status unchanged'

type PreviewTrip = {
  bookingId: string
  reference: string
  pickupDate: string
  pickupTime: string
  driverName: string | null
  source: 'gnet' | 'site'
  result: string
}

type Preview = { trips: PreviewTrip[]; started: string[]; defaultDrivers: string[] }

/** The announcement after a successful switch-off. */
export function switchOffMessage(released: number): string {
  if (released <= 0) return 'Vehicle switched off.'
  return `Vehicle switched off. ${released === 1 ? '1 trip went' : `${released} trips went`} back to the office.`
}

/** The stored Prague date and time, with no zone name (Phase 95 D-11). */
function pickupText(t: PreviewTrip): string {
  return [t.pickupDate, t.pickupTime.slice(0, 5)].filter(Boolean).join(' ')
}

export interface FleetSwitchOffDialogProps {
  /** The vehicle to switch off; null keeps the dialog closed. */
  vehicle: FleetRow | null
  onClose: () => void
  /** Called after the confirmed switch-off with the number of trips the server released. */
  onSwitchedOff: (vehicle: FleetRow, released: number) => void
}

export default function FleetSwitchOffDialog({ vehicle, onClose, onSwitchedOff }: FleetSwitchOffDialogProps) {
  const [pending, setPending] = useState(false)
  return (
    // While the request is pending the dialog cannot be dismissed.
    <Modal
      isOpen={vehicle !== null}
      onClose={pending ? () => {} : onClose}
      title={vehicle ? `Switch off ${vehicleShortLabel(vehicle)}?` : 'Switch off vehicle?'}
    >
      {vehicle && (
        <SwitchOffBody
          key={vehicle.id}
          vehicle={vehicle}
          onPendingChange={setPending}
          onClose={onClose}
          onSwitchedOff={onSwitchedOff}
        />
      )}
    </Modal>
  )
}

function SwitchOffBody({
  vehicle,
  onPendingChange,
  onClose,
  onSwitchedOff,
}: {
  vehicle: FleetRow
  onPendingChange: (pending: boolean) => void
  onClose: () => void
  onSwitchedOff: FleetSwitchOffDialogProps['onSwitchedOff']
}) {
  const [preview, setPreview] = useState<Preview | null>(null)
  const [listError, setListError] = useState(false)
  const [pending, setPending] = useState(false)
  const [releaseError, setReleaseError] = useState(false)
  // A second click before React re-renders must not send a second request.
  const inFlight = useRef(false)

  useEffect(() => {
    let cancelled = false
    async function loadPreview() {
      try {
        const res = await fetch(`${FLEET_API}/${vehicle.id}/trips`)
        if (!res.ok) throw new Error(`status ${res.status}`)
        const json = (await res.json()) as Partial<Preview>
        if (cancelled) return
        setPreview({
          trips: Array.isArray(json.trips) ? json.trips : [],
          started: Array.isArray(json.started) ? json.started : [],
          defaultDrivers: Array.isArray(json.defaultDrivers) ? json.defaultDrivers : [],
        })
      } catch {
        if (!cancelled) setListError(true)
      }
    }
    void loadPreview()
    return () => {
      cancelled = true
    }
  }, [vehicle.id])

  async function confirm() {
    if (!preview || inFlight.current) return
    inFlight.current = true
    setPending(true)
    onPendingChange(true)
    setReleaseError(false)
    try {
      const res = await fetch(`${FLEET_API}/${vehicle.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ active: false, confirm: true }),
      })
      if (!res.ok) {
        setReleaseError(true)
        return
      }
      const json = (await res.json().catch(() => ({}))) as { released?: unknown }
      const released = typeof json.released === 'number' && Number.isFinite(json.released) ? json.released : preview.trips.length
      onSwitchedOff(vehicle, released)
      onClose()
    } catch {
      setReleaseError(true)
    } finally {
      inFlight.current = false
      setPending(false)
      onPendingChange(false)
    }
  }

  const count = preview?.trips.length ?? 0
  const hasPartnerTrip = (preview?.trips ?? []).some((t) => t.source === 'gnet')
  const confirmLabel = pending ? 'Switching off...' : count === 0 ? 'Switch off' : `Switch off and release ${tripCount(count)}`
  const confirmDisabled = preview === null || listError || pending

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }} onClick={(e) => e.stopPropagation()}>
      {preview === null && !listError && <p style={paragraph}>{LOADING}</p>}

      {listError && (
        <div role="alert" style={{ ...errorStyle, marginTop: 0, fontSize: 'var(--admin-fs-body)' }}>
          {LIST_ERROR}
        </div>
      )}

      {preview && count === 0 && <p style={paragraph}>{BODY_NO_TRIPS}</p>}

      {preview && count > 0 && (
        <>
          <p style={paragraph}>
            {count === 1 ? '1 trip uses this vehicle and has not started.' : `${count} trips use this vehicle and have not started.`}
          </p>
          <p style={paragraph}>{CONSEQUENCE}</p>
          {hasPartnerTrip && <p style={paragraph}>{PARTNER_NOTE}</p>}
          <div
            style={{
              maxHeight: '280px',
              overflow: 'auto',
              border: '1px solid var(--admin-border)',
              borderRadius: 'var(--admin-radius-md)',
            }}
          >
            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead>
                <tr>
                  {['Reference', 'Pickup', 'Driver', 'Result'].map((c) => (
                    <th key={c} scope="col" style={headCell}>
                      {c}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {preview.trips.map((t) => (
                  <tr key={t.bookingId || t.reference} style={{ borderBottom: '1px solid var(--admin-border)' }}>
                    <td style={bodyCell}>{t.reference}</td>
                    <td style={{ ...bodyCell, fontVariantNumeric: 'tabular-nums' }}>{pickupText(t)}</td>
                    <td style={bodyCell}>{t.driverName ?? '-'}</td>
                    <td style={bodyCell}>
                      {t.result === 'back_to_confirmed' ? RESULT_BACK : RESULT_UNCHANGED}
                      {t.source === 'gnet' && (
                        <>
                          {' '}
                          <BadgeShell family="info" label="GNet" />
                        </>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      {preview && preview.defaultDrivers.length > 0 && (
        <p style={paragraph}>Default vehicle is cleared for: {preview.defaultDrivers.join(', ')}.</p>
      )}

      {preview && preview.started.length > 0 && (
        <p style={paragraph}>On the road now, not changed: {preview.started.join(', ')}. Check them by hand.</p>
      )}

      {releaseError && (
        <div role="alert" style={{ ...errorStyle, marginTop: 0, fontSize: 'var(--admin-fs-body)' }}>
          {RELEASE_ERROR}
        </div>
      )}

      <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'flex-end', gap: '8px' }}>
        <button
          type="button"
          onClick={onClose}
          disabled={pending}
          style={{ ...secondaryButton, cursor: pending ? 'not-allowed' : 'pointer', opacity: pending ? 0.6 : 1 }}
        >
          Keep vehicle
        </button>
        <button
          type="button"
          onClick={() => void confirm()}
          disabled={confirmDisabled}
          style={{
            ...dangerButton,
            cursor: confirmDisabled ? 'not-allowed' : 'pointer',
            opacity: confirmDisabled ? 0.6 : 1,
          }}
        >
          {confirmLabel}
        </button>
      </div>
    </div>
  )
}

const paragraph: React.CSSProperties = {
  ...bodyText,
  margin: 0,
  color: 'var(--admin-text)',
  overflowWrap: 'anywhere',
}

const headCell: React.CSSProperties = {
  position: 'sticky',
  top: 0,
  background: 'var(--admin-surface)',
  borderBottom: '1px solid var(--admin-border-strong)',
  padding: '8px 16px',
  textAlign: 'left',
  fontFamily: 'var(--font-montserrat)',
  fontSize: 'var(--admin-fs-label)',
  fontWeight: 'var(--admin-fw-strong)',
  lineHeight: 1.4,
  color: 'var(--admin-text-muted)',
}

const bodyCell: React.CSSProperties = {
  padding: '8px 16px',
  textAlign: 'left',
  verticalAlign: 'top',
  ...bodyText,
  color: 'var(--admin-text)',
  overflowWrap: 'anywhere',
}
