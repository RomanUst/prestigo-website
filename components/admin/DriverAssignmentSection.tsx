'use client'

import { useState, useEffect, useCallback, useRef } from 'react'
import { Copy } from 'lucide-react'
import { BadgeShell, StatusBadge } from '@/components/admin/StatusBadge'
import {
  AssignDriverDialog,
  type AssignDialogDriver,
  type AssignDialogMode,
} from '@/components/admin/AssignDriverDialog'
import { TERMINAL_BOOKING_STATUSES, type BookingStatus } from '@/lib/booking-status'
import { isUpgrade, vehicleLabel, type FleetVehicleRow } from '@/lib/fleet'
import { canNotifyDriver, NOT_TEST_DRIVER_LABEL, NOT_TEST_DRIVER_TEXT } from '@/lib/gnet-test-flag'
import { useVisiblePoll } from '@/components/admin/useVisiblePoll'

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
  // Phase 98: the vehicle of this assignment (null for a trip assigned before vehicles existed or without one).
  vehicle_id?: string | null
  fleet_vehicles?: FleetVehicleRow | null
}

// Phase 98: the booking facts the assignment read returns for the class rule and the partner rules.
interface BookingFacts {
  vehicleClass: string | null
  bookingSource: string | null
}

type Mode = 'loading' | 'no-assignment' | 'assigned'

interface DriverAssignmentSectionProps {
  bookingId: string
  bookingStatus: string
  /** Phase 100 D-09: the flag of the booking the parent holds; absent means not test. */
  bookingIsTest?: boolean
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


const neutralButtonStyle: React.CSSProperties = {
  border: '1px solid var(--admin-border)',
  color: 'var(--admin-text)',
  background: 'transparent',
  minHeight: '44px',
  padding: '0 24px',
  fontSize: 'var(--admin-fs-body)',
  fontWeight: 400,
  fontFamily: 'var(--font-montserrat)',
  cursor: 'pointer',
  borderRadius: 'var(--admin-radius-md)',
}

const accentOutlineButtonStyle: React.CSSProperties = {
  ...neutralButtonStyle,
  border: '1px solid var(--admin-accent)',
  color: 'var(--admin-accent-text)',
  fontWeight: 'var(--admin-fw-strong)',
}

const mutedTextStyle: React.CSSProperties = {
  fontFamily: 'var(--font-montserrat)',
  fontSize: 'var(--admin-fs-body)',
  fontWeight: 400,
  color: 'var(--admin-text-muted)',
}

export function DriverAssignmentSection({ bookingId, bookingStatus, bookingIsTest = false, onAssigned }: DriverAssignmentSectionProps) {
  // All hooks MUST come first — before any conditional return (Rules of Hooks)
  const [assignment, setAssignment] = useState<Assignment | null>(null)
  const [facts, setFacts] = useState<BookingFacts>({ vehicleClass: null, bookingSource: null })
  const [drivers, setDrivers] = useState<AssignDialogDriver[]>([])
  // A-06: the Test driver flag of every loaded driver, switched-off ones too; null until the list has been read.
  const [testDriverById, setTestDriverById] = useState<Record<string, boolean> | null>(null)
  const [vehicles, setVehicles] = useState<FleetVehicleRow[]>([])
  const [mode, setMode] = useState<Mode>('loading')
  const [driversLoading, setDriversLoading] = useState(true)
  const [vehiclesLoading, setVehiclesLoading] = useState(true)
  const [dialog, setDialog] = useState<{ open: boolean; mode: AssignDialogMode }>({ open: false, mode: 'assign' })
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>('idle')

  // Callable again after the mount (UIN-05). Only the newest read may write; a failed one leaves what was read before.
  const driversSeqRef = useRef(0)
  const loadDrivers = useCallback(async () => {
    const seq = ++driversSeqRef.current
    try {
      const driversRes = await fetch('/api/admin/drivers')
      if (seq !== driversSeqRef.current) return
      if (driversRes.ok) {
        const data = await driversRes.json()
        if (seq !== driversSeqRef.current) return
        const activeDrivers: AssignDialogDriver[] = (data.data ?? [])
          .filter((d: { active?: boolean }) => d.active !== false)
          .map((d: { id: string; name: string; cabinet_enabled?: boolean; phone?: string | null; default_vehicle_id?: string | null; is_test?: boolean }) => ({
            id: d.id,
            name: d.name,
            cabinet_enabled: d.cabinet_enabled === true,
            phone: d.phone ?? null,
            default_vehicle_id: d.default_vehicle_id ?? null,
            is_test: d.is_test === true,
          }))
        setDrivers(activeDrivers)
        // The list is every column of drivers; a row without is_test (before migration 121) is not a test driver.
        setTestDriverById(
          Object.fromEntries(
            (data.data ?? []).map((d: { id: string; is_test?: boolean }) => [d.id, d.is_test === true]),
          ),
        )
      }
    } catch {
      // a list that was never read stays null, and the dialog says so (UWR-07)
    }
    if (seq === driversSeqRef.current) setDriversLoading(false)
  }, [])

  useEffect(() => {
    let cancelled = false

    async function loadAssignment() {
      try {
        const assignRes = await fetch(`/api/admin/bookings/${bookingId}/assignment`)
        if (cancelled) return
        if (assignRes.ok) {
          const data = await assignRes.json()
          setAssignment(data.assignment)
          setFacts({
            vehicleClass: data.booking?.vehicle_class ?? null,
            bookingSource: data.booking?.booking_source ?? null,
          })
          setMode(data.assignment ? 'assigned' : 'no-assignment')
        } else {
          setMode('no-assignment')
        }
      } catch {
        if (!cancelled) setMode('no-assignment')
      }
    }

    async function loadVehicles() {
      try {
        const res = await fetch('/api/admin/fleet')
        if (cancelled) return
        if (res.ok) {
          const data = await res.json()
          setVehicles(Array.isArray(data.vehicles) ? data.vehicles : [])
        }
      } catch {
        // the picker then shows "No active vehicle fits this booking class."
      }
      if (!cancelled) setVehiclesLoading(false)
    }

    void loadAssignment()
    void loadDrivers()
    void loadVehicles()
    return () => {
      cancelled = true
      driversSeqRef.current++
    }
  }, [bookingId, loadDrivers])

  // The driver answers the offer and moves the trip on from their own screen, so the shown assignment is refreshed
  // in the background: every 30 s while the tab is visible, and at once when the booking's status changes. Only the
  // shown data is replaced. The operator's own work is never touched: while the assign dialog is open (the Phase 98
  // form of "a reassignment in progress") nothing is refreshed, and a failed refresh keeps what is on screen.
  const modeRef = useRef(mode)
  const dialogOpenRef = useRef(dialog.open)
  useEffect(() => {
    modeRef.current = mode
    dialogOpenRef.current = dialog.open
  })
  const refreshSeqRef = useRef(0)
  const refreshStoppedRef = useRef(false) // a 401: the session ended, stop asking until remount
  const refreshAssignment = useCallback(async () => {
    if (refreshStoppedRef.current) return
    if (modeRef.current === 'loading' || dialogOpenRef.current) return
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
      // The operator opened the assign dialog while this request was on its way: their result wins.
      if (dialogOpenRef.current) return
      const next: Assignment | null = data.assignment ?? null
      setAssignment(next)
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

  async function refetchAssignment() {
    try {
      const assignRes = await fetch(`/api/admin/bookings/${bookingId}/assignment`)
      if (assignRes.ok) {
        const data = await assignRes.json()
        setAssignment(data.assignment)
        setFacts({
          vehicleClass: data.booking?.vehicle_class ?? null,
          bookingSource: data.booking?.booking_source ?? null,
        })
        setMode(data.assignment ? 'assigned' : 'no-assignment')
        return
      }
    } catch {
      // fall through to the partial view below
    }
    // The save succeeded; show partial data rather than an error. A page reload shows the full row.
    setMode((m) => (m === 'no-assignment' ? 'assigned' : m))
  }

  async function handleSaved(newStatus?: string) {
    const savedMode = dialog.mode
    setDialog((d) => ({ ...d, open: false }))
    await refetchAssignment()
    // D-06: notify the parent for the optimistic table update. The route reports the booking's real status: a pending
    // or unpaid booking, or a change from en_route / on_location, keeps its status (90 WR-06). A vehicle-only change
    // never moves the status.
    if (savedMode !== 'change_vehicle') onAssigned?.(newStatus ?? 'assigned')
  }

  function openDialog(next: AssignDialogMode) {
    setDialog({ open: true, mode: next })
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

  // Legacy outline recipe, kept for the Copy Trip Link button only.
  const legacyOutlineStyle: React.CSSProperties = {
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

  if (mode === 'loading') {
    return (
      <div style={{ marginTop: '16px' }}>
        <div style={sectionLabelStyle}>Driver and vehicle</div>
        <div style={mutedTextStyle}>Loading...</div>
      </div>
    )
  }

  const isPartner = facts.bookingSource === 'gnet'
  const vehicle = assignment?.fleet_vehicles ?? null
  // A-06: an assignment made before the booking became test. Information only; the send-time guard keeps him silent.
  const driverIsTest = assignment ? testDriverById?.[assignment.driver_id] : undefined
  const testMismatch = driverIsTest !== undefined && !canNotifyDriver({ bookingIsTest, driverIsTest })
  const dialogEl = (
    <AssignDriverDialog
      open={dialog.open}
      mode={dialog.mode}
      bookingId={bookingId}
      booking={facts}
      bookingIsTest={bookingIsTest}
      current={
        assignment
          ? {
              driverId: assignment.driver_id,
              driverName: assignment.drivers?.name,
              vehicleId: assignment.vehicle_id ?? null,
              vehicle,
            }
          : null
      }
      drivers={drivers}
      vehicles={vehicles}
      loading={driversLoading || vehiclesLoading}
      driversUnavailable={!driversLoading && testDriverById === null}
      // Replaces the list only: the assignment and what the operator chose in the dialog stay as they are.
      onStale={() => void loadDrivers()}
      onClose={() => setDialog((d) => ({ ...d, open: false }))}
      onSaved={handleSaved}
    />
  )

  if (mode === 'assigned' && assignment) {
    return (
      <div style={{ marginTop: '16px' }}>
        <div style={sectionLabelStyle}>Driver and vehicle</div>
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
          <span style={{ fontSize: '13px', fontWeight: 300, color: 'var(--offwhite)' }}>
            {assignment.drivers?.name ?? 'Unknown driver'}
          </span>
          {testMismatch && <BadgeShell family="amber" label={NOT_TEST_DRIVER_LABEL} />}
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
              style={{ ...legacyOutlineStyle, borderColor: 'var(--copper)', display: 'inline-flex', alignItems: 'center', gap: '6px' }}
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
          <button type="button" onClick={() => openDialog('change_driver')} style={neutralButtonStyle}>
            Change driver
          </button>
        </div>
        {testMismatch && (
          <div
            data-testid="assignment-test-mismatch"
            style={{
              fontFamily: 'var(--font-montserrat)',
              fontSize: 'var(--admin-fs-label)',
              fontWeight: 400,
              color: 'var(--admin-text-muted)',
              marginTop: '4px',
              overflowWrap: 'anywhere',
            }}
          >
            {NOT_TEST_DRIVER_TEXT}
          </div>
        )}
        {/* Phase 98 S6: the vehicle row. React text only; the label wraps. */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', marginTop: '16px' }}>
          <span
            style={{
              fontFamily: 'var(--font-montserrat)',
              fontSize: 'var(--admin-fs-label)',
              fontWeight: 'var(--admin-fw-strong)',
              color: 'var(--admin-text-muted)',
            }}
          >
            Vehicle
          </span>
          {vehicle ? (
            <>
              <span
                style={{
                  fontFamily: 'var(--font-montserrat)',
                  fontSize: 'var(--admin-fs-body)',
                  fontWeight: 400,
                  color: 'var(--admin-text)',
                  overflowWrap: 'anywhere',
                  fontVariantNumeric: 'tabular-nums',
                }}
              >
                {vehicleLabel(vehicle)}
              </span>
              {isUpgrade(facts.vehicleClass, vehicle.vehicle_class) && <BadgeShell family="neutral" label="Upgrade" />}
              <button type="button" onClick={() => openDialog('change_vehicle')} style={neutralButtonStyle}>
                Change vehicle
              </button>
            </>
          ) : (
            <>
              <BadgeShell family="amber" label="No vehicle" />
              <span style={mutedTextStyle}>Vehicle not chosen.</span>
              <button type="button" onClick={() => openDialog('change_vehicle')} style={neutralButtonStyle}>
                Choose vehicle
              </button>
            </>
          )}
        </div>
        {!vehicle && isPartner && (
          <div
            style={{
              fontFamily: 'var(--font-montserrat)',
              fontSize: 'var(--admin-fs-label)',
              fontWeight: 400,
              color: 'var(--admin-text-muted)',
              marginTop: '4px',
            }}
          >
            GNet has no vehicle details for this trip. Choose a vehicle to send them.
          </div>
        )}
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
        {dialogEl}
      </div>
    )
  }

  // no assignment yet
  return (
    <div style={{ marginTop: '16px' }}>
      <div style={sectionLabelStyle}>Driver and vehicle</div>
      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
        <span style={mutedTextStyle}>Not assigned</span>
        <button type="button" onClick={() => openDialog('assign')} style={accentOutlineButtonStyle}>
          Assign driver
        </button>
      </div>
      {dialogEl}
    </div>
  )
}
