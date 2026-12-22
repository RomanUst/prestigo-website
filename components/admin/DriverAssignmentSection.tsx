'use client'

import { useState, useEffect, useCallback, useRef } from 'react'
import { Copy } from 'lucide-react'
import { StatusBadge } from '@/components/admin/StatusBadge'
import { TERMINAL_BOOKING_STATUSES, type BookingStatus } from '@/lib/booking-status'
import { useVisiblePoll } from '@/components/admin/useVisiblePoll'

interface Driver {
  id: string
  name: string
  cabinet_enabled: boolean
}

interface Assignment {
  id: string
  driver_id: string
  status: string
  trip_token: string
  trip_progress: string | null
  trip_note: string | null
  trip_progress_updated_at: string | null
  drivers: {
    name: string
    email: string
  }
}

type Mode = 'loading' | 'no-assignment' | 'assigned' | 'reassigning' | 'submitting' | 'error'

interface DriverAssignmentSectionProps {
  bookingId: string
  bookingStatus: string
  /** The status the assign route reports for the booking: 'assigned' on a first assignment, unchanged otherwise. */
  onAssigned?: (newStatus: string) => void
}

function getStatusBadgeVariant(status: string): 'pending' | 'active' | 'inactive' {
  if (status === 'accepted') return 'active'
  if (status === 'declined') return 'inactive'
  return 'pending'
}

// DTRIP-05 (Phase 67): driver-reported trip-progress labels + badge variants,
// distinct from the accept/decline StatusBadge above. trip_note and
// trip_progress_updated_at rendering are deferred to Plan 67-02.
const TRIP_PROGRESS_LABELS: Record<string, string> = {
  en_route: 'En Route',
  arrived: 'Arrived',
  on_board: 'On Board',
  completed: 'Completed',
  no_show: 'No-Show',
}

function getTripProgressBadgeVariant(
  value: string
): 'en_route' | 'arrived' | 'on_board' | 'completed' | 'no_show' {
  return value as 'en_route' | 'arrived' | 'on_board' | 'completed' | 'no_show'
}

export function DriverAssignmentSection({ bookingId, bookingStatus, onAssigned }: DriverAssignmentSectionProps) {
  // All hooks MUST come first — before any conditional return (Rules of Hooks)
  const [assignment, setAssignment] = useState<Assignment | null>(null)
  const [drivers, setDrivers] = useState<Driver[]>([])
  const [selectedDriverId, setSelectedDriverId] = useState<string>('')
  const [mode, setMode] = useState<Mode>('loading')
  const [driversLoading, setDriversLoading] = useState(true)
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>('idle')

  useEffect(() => {
    let cancelled = false

    async function loadData() {
      try {
        // Fetch current assignment
        const assignRes = await fetch(`/api/admin/bookings/${bookingId}/assignment`)
        if (!cancelled) {
          if (assignRes.ok) {
            const data = await assignRes.json()
            setAssignment(data.assignment)
            setMode(data.assignment ? 'assigned' : 'no-assignment')
          } else {
            setMode('no-assignment')
          }
        }
      } catch {
        if (!cancelled) {
          setMode('no-assignment')
        }
      }

      // Fetch drivers list
      try {
        const driversRes = await fetch('/api/admin/drivers')
        if (!cancelled) {
          if (driversRes.ok) {
            const data = await driversRes.json()
            const activeDrivers: Driver[] = (data.data ?? [])
              .filter((d: { id: string; name: string; active?: boolean }) => d.active !== false)
              .map((d: { id: string; name: string; cabinet_enabled?: boolean }) => ({
                id: d.id,
                name: d.name,
                cabinet_enabled: d.cabinet_enabled === true,
              }))
            setDrivers(activeDrivers)
          }
          setDriversLoading(false)
        }
      } catch {
        if (!cancelled) {
          setDriversLoading(false)
        }
      }
    }

    loadData()
    return () => { cancelled = true }
  }, [bookingId])

  // The driver answers the offer and moves the trip on from their own screen, so the shown assignment is refreshed
  // in the background: every 30 s while the tab is visible, and at once when the booking's status changes. Only the
  // shown data is replaced. The operator's own work is never touched: a reassignment in progress keeps its mode and
  // the chosen driver, and a failed refresh keeps what is on screen.
  const modeRef = useRef(mode)
  const selectedDriverIdRef = useRef(selectedDriverId)
  useEffect(() => {
    modeRef.current = mode
    selectedDriverIdRef.current = selectedDriverId
  })
  const refreshSeqRef = useRef(0)
  const refreshStoppedRef = useRef(false) // a 401: the session ended, stop asking until remount
  const refreshAssignment = useCallback(async () => {
    if (refreshStoppedRef.current) return
    if (modeRef.current === 'loading' || modeRef.current === 'submitting') return
    const seq = ++refreshSeqRef.current
    try {
      const res = await fetch(`/api/admin/bookings/${bookingId}/assignment`)
      if (res.status === 401) {
        refreshStoppedRef.current = true
        return
      }
      if (!res.ok) return
      const data = await res.json()
      if (seq !== refreshSeqRef.current) return
      // The operator pressed Assign while this request was on its way: their result wins.
      if ((modeRef.current as Mode) === 'submitting') return
      const next: Assignment | null = data.assignment ?? null
      setAssignment(next)
      // A driver already chosen in the picker stays on screen: the form is not swapped under the operator's hands.
      if (selectedDriverIdRef.current) return
      setMode(prev => {
        if (prev === 'assigned' && !next) return 'no-assignment'
        if (prev === 'no-assignment' && next) return 'assigned'
        return prev
      })
    } catch {
      // keep what is shown; the next tick tries again
    }
  }, [bookingId])
  // A newer booking id invalidates anything still in flight for the previous one.
  useEffect(() => {
    return () => {
      refreshSeqRef.current++
    }
  }, [bookingId])

  const isTerminal = TERMINAL_BOOKING_STATUSES.has(bookingStatus as BookingStatus)
  useVisiblePoll(() => void refreshAssignment(), { enabled: !isTerminal })

  // The list around the panel noticed a new booking status (driver en route, on location, ...): the trip-progress
  // badge follows it without waiting for the next tick.
  const lastStatusRef = useRef(bookingStatus)
  useEffect(() => {
    if (lastStatusRef.current === bookingStatus) return
    lastStatusRef.current = bookingStatus
    if (!isTerminal) void refreshAssignment()
  }, [bookingStatus, isTerminal, refreshAssignment])

  // D-01 + D-02: hide entirely for terminal statuses (completed, cancelled, no_show: D-09) — guard placed AFTER hooks
  if (isTerminal) {
    return null
  }

  async function handleAssign() {
    if (!selectedDriverId) return
    setMode('submitting')

    try {
      const res = await fetch(`/api/admin/bookings/${bookingId}/assign`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ driver_id: selectedDriverId }),
      })

      if (res.ok || res.status === 201) {
        const postData = await res.json()
        // Re-fetch the assignment to get full data with driver name
        const assignRes = await fetch(`/api/admin/bookings/${bookingId}/assignment`)
        if (assignRes.ok) {
          const data = await assignRes.json()
          setAssignment(data.assignment)
        } else {
          // POST succeeded — show partial data rather than error state.
          // The driver_assignments row was created; a page reload will show full data.
          setAssignment({
            id: postData.assignment.id,
            driver_id: postData.assignment.driver_id,
            status: postData.assignment.status,
            // trip_token is never in the POST response (SEC-18 discipline) — this
            // degraded fallback path only runs when the immediate re-fetch GET
            // fails, so the Copy Trip Link control is hidden until reload.
            trip_token: '',
            trip_progress: null,
            trip_note: null,
            trip_progress_updated_at: null,
            drivers: { name: 'Driver assigned', email: '' },
          })
        }
        setMode('assigned')
        setSelectedDriverId('')
        // D-06: notify parent for optimistic table update. The route reports the booking's real status: a pending or
        // unpaid booking, or a reassign from en_route / on_location, keeps its status (90 WR-06).
        onAssigned?.(typeof postData.booking_status === 'string' ? postData.booking_status : 'assigned')
      } else {
        setMode('error')
      }
    } catch {
      setMode('error')
    }
  }

  function handleReassign() {
    setMode('reassigning')
    setSelectedDriverId('')
  }

  async function handleCopyTripLink() {
    if (!assignment) return
    const tripUrl = `${window.location.origin}/driver/trip/${assignment.trip_token}`
    try {
      await navigator.clipboard.writeText(tripUrl)
      setCopyState('copied')
      setTimeout(() => setCopyState('idle'), 2000)
    } catch {
      setCopyState('failed')
    }
  }

  const sectionLabelStyle: React.CSSProperties = {
    fontSize: '11px',
    fontWeight: 300,
    color: 'var(--warmgrey)',
    textTransform: 'uppercase',
    letterSpacing: '0.3em',
    fontFamily: 'var(--font-montserrat)',
    marginBottom: '8px',
  }

  const selectStyle: React.CSSProperties = {
    height: '32px',
    background: 'var(--anthracite)',
    border: '1px solid var(--anthracite-light)',
    borderRadius: '2px',
    fontFamily: 'var(--font-montserrat)',
    fontSize: '13px',
    color: 'var(--offwhite)',
    appearance: 'none',
    WebkitAppearance: 'none',
    padding: '0 8px',
    cursor: mode === 'submitting' || driversLoading ? 'not-allowed' : 'pointer',
    outline: 'none',
  }

  const assignButtonStyle: React.CSSProperties = {
    border: '1px solid var(--copper)',
    color: 'var(--offwhite)',
    background: 'transparent',
    minHeight: '44px',
    padding: '0 24px',
    fontSize: '11px',
    fontWeight: 500,
    letterSpacing: '0.15em',
    textTransform: 'uppercase',
    fontFamily: 'var(--font-montserrat)',
    cursor: 'pointer',
    borderRadius: '2px',
    opacity: mode === 'submitting' ? 0.5 : 1,
  }

  const reassignButtonStyle: React.CSSProperties = {
    border: '1px solid var(--anthracite-light)',
    color: 'var(--warmgrey)',
    background: 'transparent',
    minHeight: '44px',
    padding: '0 24px',
    fontSize: '11px',
    fontWeight: 500,
    letterSpacing: '3px',
    textTransform: 'uppercase',
    fontFamily: 'var(--font-montserrat)',
    cursor: 'pointer',
    borderRadius: '2px',
  }

  const isSelectDisabled = driversLoading || mode === 'submitting'
  const isAssignDisabled = !selectedDriverId || drivers.length === 0 || isSelectDisabled

  if (mode === 'loading') {
    return (
      <div style={{ marginTop: '16px' }}>
        <div style={sectionLabelStyle}>Driver</div>
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <select disabled style={selectStyle}>
            <option>Loading...</option>
          </select>
          <button disabled style={{ ...assignButtonStyle, opacity: 0.5 }}>
            Assign
          </button>
        </div>
      </div>
    )
  }

  if (mode === 'assigned' && assignment) {
    return (
      <div style={{ marginTop: '16px' }}>
        <div style={sectionLabelStyle}>Driver</div>
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
          <span style={{ fontSize: '13px', fontWeight: 300, color: 'var(--offwhite)' }}>
            {assignment.drivers?.name ?? 'Unknown driver'}
          </span>
          <StatusBadge
            variant={getStatusBadgeVariant(assignment.status)}
            label={assignment.status}
          />
          {assignment.trip_progress && (
            <StatusBadge
              variant={getTripProgressBadgeVariant(assignment.trip_progress)}
              label={TRIP_PROGRESS_LABELS[assignment.trip_progress] ?? assignment.trip_progress}
            />
          )}
          {assignment.trip_token && (
            <button
              onClick={handleCopyTripLink}
              style={{ ...reassignButtonStyle, borderColor: 'var(--copper)', display: 'inline-flex', alignItems: 'center', gap: '6px' }}
              onMouseEnter={(e) => {
                e.currentTarget.style.color = 'var(--offwhite)'
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.color = 'var(--warmgrey)'
              }}
            >
              <Copy size={14} />
              {copyState === 'copied' ? 'Copied!' : 'Copy Trip Link'}
            </button>
          )}
          <button
            onClick={handleReassign}
            style={reassignButtonStyle}
            onMouseEnter={(e) => {
              e.currentTarget.style.borderColor = 'var(--warmgrey)'
              e.currentTarget.style.color = 'var(--offwhite)'
            }}
            onMouseLeave={(e) => {
              e.currentTarget.style.borderColor = 'var(--anthracite-light)'
              e.currentTarget.style.color = 'var(--warmgrey)'
            }}
          >
            Reassign
          </button>
        </div>
        {/* DTRIP-05/06: driver note + freshness — rendered as plain JSX text
            interpolation only (React auto-escapes it), no raw-HTML injection
            sink of any kind. Both blocks are independently gated on their
            own field being present. */}
        {assignment.trip_note && (
          <div style={{ marginTop: '8px' }}>
            <div style={sectionLabelStyle}>Driver note</div>
            <div
              style={{
                fontSize: '13px',
                fontWeight: 300,
                color: 'var(--offwhite)',
                letterSpacing: '0.03em',
                whiteSpace: 'normal',
                wordBreak: 'break-word',
              }}
            >
              {assignment.trip_note}
            </div>
          </div>
        )}
        {assignment.trip_progress_updated_at && (
          <div
            style={{
              fontSize: '11px',
              fontWeight: 300,
              color: 'var(--warmgrey)',
              letterSpacing: '0.03em',
              marginTop: '4px',
            }}
          >
            Updated {new Date(assignment.trip_progress_updated_at).toLocaleString()}
          </div>
        )}

        {copyState === 'failed' && (
          <div style={{ marginTop: '8px' }}>
            <div style={{
              fontSize: '11px',
              fontWeight: 300,
              color: 'var(--status-danger-fg)',
              marginBottom: '4px',
              letterSpacing: '0.05em',
              fontFamily: 'var(--font-montserrat)',
            }}>
              Couldn&apos;t copy — select and copy the link manually.
            </div>
            <input
              type="text"
              readOnly
              value={`${window.location.origin}/driver/trip/${assignment.trip_token}`}
              onFocus={(e) => e.currentTarget.select()}
              style={{
                width: '100%',
                maxWidth: '420px',
                height: '32px',
                background: 'var(--anthracite)',
                border: '1px solid var(--anthracite-light)',
                borderRadius: '2px',
                fontFamily: 'var(--font-montserrat)',
                fontSize: '12px',
                color: 'var(--offwhite)',
                padding: '0 8px',
              }}
            />
          </div>
        )}
      </div>
    )
  }

  // no-assignment, reassigning, submitting, error states — all show the select+assign UI
  const selectedDriver = drivers.find((d) => d.id === selectedDriverId) ?? null
  return (
    <div style={{ marginTop: '16px' }}>
      <div style={sectionLabelStyle}>Driver</div>
      <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
        <select
          value={selectedDriverId}
          onChange={(e) => {
            setSelectedDriverId(e.target.value)
            if (mode === 'error') setMode('no-assignment')
          }}
          disabled={isSelectDisabled}
          style={selectStyle}
        >
          {driversLoading ? (
            <option value="" disabled>Loading...</option>
          ) : drivers.length === 0 ? (
            <option value="" disabled>No active drivers</option>
          ) : (
            <>
              <option value="" disabled>Select driver...</option>
              {drivers.map((d) => (
                <option key={d.id} value={d.id}>{d.name}</option>
              ))}
            </>
          )}
        </select>
        <button
          onClick={handleAssign}
          disabled={isAssignDisabled}
          style={assignButtonStyle}
          onMouseEnter={(e) => {
            if (!isAssignDisabled) {
              e.currentTarget.style.background = 'var(--copper)'
              e.currentTarget.style.color = 'var(--anthracite)'
            }
          }}
          onMouseLeave={(e) => {
            e.currentTarget.style.background = 'transparent'
            e.currentTarget.style.color = 'var(--offwhite)'
          }}
        >
          {mode === 'submitting' ? 'Assigning...' : 'Assign'}
        </button>
      </div>
      {selectedDriver && (
        <div style={{
          fontSize: 'var(--admin-fs-label)',
          fontWeight: 400,
          color: 'var(--admin-text-muted)',
          marginTop: '4px',
          fontFamily: 'var(--font-montserrat)',
        }}>
          {selectedDriver.cabinet_enabled
            ? 'Cabinet driver: gets an Open in cabinet email and a notification.'
            : 'No cabinet: gets the email with Accept and Decline buttons.'}
        </div>
      )}
      {mode === 'error' && (
        <div style={{
          fontSize: '11px',
          fontWeight: 300,
          color: 'var(--status-danger-fg)',
          marginTop: '4px',
          letterSpacing: '0.05em',
          fontFamily: 'var(--font-montserrat)',
        }}>
          Could not assign driver. Please try again.
        </div>
      )}
    </div>
  )
}
