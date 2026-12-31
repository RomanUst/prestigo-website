'use client'
import React, { useId, useRef, useState } from 'react'
import Link from 'next/link'
import { Info } from 'lucide-react'
import { Modal } from '@/components/admin/Modal'
import { errorStyle, inputBaseStyle, labelStyle } from '@/components/admin/adminFieldStyles'
import {
  isUpgrade,
  isVehicleAllowedForBooking,
  orderVehiclesForBooking,
  vehicleLabel,
  vehicleShortLabel,
  type FleetVehicleRow,
} from '@/lib/fleet'
import { ASSIGN_DRIVER_TEXT, ASSIGNMENT_RULE_MESSAGES, assignmentRuleError } from '@/lib/gnet-test-flag'
import { DEMO_DRIVER_RULE_MESSAGE } from '@/lib/driver-demo-flag'
import { VEHICLE_CLASS_LABELS } from '@/lib/panel-dto'

// Phase 98 plan 11 (S5, D-01, D-06 to D-09): one dialog that assigns a driver with a vehicle, changes the driver while
// asking about the vehicle, or changes the vehicle alone. The picker imports the same class rule the server enforces
// (lib/fleet.ts), so a valid pick cannot be refused for its class. Theme tokens only; admin copy is English literals.
// Phase 100 D-09: the driver list follows the Test driver rule of lib/gnet-test-flag.ts. It only filters what is
// offered; the assign route and the database trigger are the control, and their refusals are shown.

export type AssignDialogMode = 'assign' | 'change_driver' | 'change_vehicle'

export interface AssignDialogDriver {
  id: string
  name: string
  cabinet_enabled: boolean
  phone: string | null
  default_vehicle_id: string | null
  /** Absent before migration 121: such a row is not a test driver. */
  is_test?: boolean
}

export interface AssignDialogCurrent {
  driverId: string
  driverName?: string
  vehicleId: string | null
  vehicle: FleetVehicleRow | null
}

export interface AssignDriverDialogProps {
  open?: boolean
  mode: AssignDialogMode
  bookingId: string
  booking: { vehicleClass: string | null; bookingSource: string | null }
  /** D-09: a test booking takes test drivers only, any other booking none of them. */
  bookingIsTest?: boolean
  current: AssignDialogCurrent | null
  drivers: AssignDialogDriver[]
  vehicles: FleetVehicleRow[]
  /** True until the drivers, the vehicles and the assignment have all been read. */
  loading?: boolean
  /** The read of the drivers failed, so an empty `drivers` says nothing about who exists or who is marked. */
  driversUnavailable?: boolean
  /** The server refused by the Test driver rule, so the list on screen is old: read the drivers again (UIN-05). */
  onStale?: () => void
  onClose: () => void
  /** Called after the server accepted the change; `newStatus` is the booking status an assign reports. */
  onSaved: (newStatus?: string) => void
}

const GENERIC_ERROR = 'Could not save. Check your connection and try again.'
const PHONE_MISSING =
  'This driver has no phone number. Add it on the driver card before assigning a partner trip.'
// The database trigger's refusal, when the flags changed between the route's own check and the insert.
const TEST_RULE_REFUSED =
  'A TEST booking takes only a test driver, and a real booking never does. Reload the page and choose again.'

/** Server refusal code to the UI-SPEC sentence (S5). Anything else is the generic line. */
export function assignRefusalMessage(code: unknown): string {
  switch (code) {
    case 'vehicle_required':
      return 'Choose a vehicle. A partner booking cannot be assigned without one.'
    case 'vehicle_inactive':
      return 'This vehicle is switched off. Choose another.'
    case 'vehicle_class_not_allowed':
      return 'This vehicle is a lower class than the booking. Only the booked class or an upgrade is allowed.'
    case 'driver_phone_missing':
      return PHONE_MISSING
    case 'test_driver_required':
      return ASSIGNMENT_RULE_MESSAGES.test_driver_required
    case 'test_driver_not_allowed':
      return ASSIGNMENT_RULE_MESSAGES.test_driver_not_allowed
    case 'test_driver_rule':
      return TEST_RULE_REFUSED
    // Phase 104 (O-2): the demo driver and the demo rides of the store review go only with each other.
    case 'demo_driver_rule':
      return DEMO_DRIVER_RULE_MESSAGE
    default:
      return GENERIC_ERROR
  }
}

const RULE_HELPER: Record<string, string> = {
  business: 'A Business trip can take a Business, First Class or Business Van vehicle.',
  first_class: 'A First Class trip takes First Class vehicles only.',
  business_van: 'A Business Van trip takes Business Van vehicles only.',
}

const TITLES: Record<AssignDialogMode, string> = {
  assign: 'Assign driver',
  change_driver: 'Change driver',
  change_vehicle: 'Change vehicle',
}

const PRIMARY_LABEL: Record<AssignDialogMode, string> = {
  assign: 'Assign driver',
  change_driver: 'Change driver',
  change_vehicle: 'Save vehicle',
}

const BUTTON_BASE: React.CSSProperties = {
  minHeight: '44px',
  padding: '0 24px',
  borderRadius: 'var(--admin-radius-md)',
  fontFamily: 'var(--font-montserrat)',
  fontSize: 'var(--admin-fs-body)',
  fontWeight: 'var(--admin-fw-strong)',
}

const helperStyle: React.CSSProperties = {
  fontFamily: 'var(--font-montserrat)',
  fontSize: 'var(--admin-fs-label)',
  fontWeight: 400,
  color: 'var(--admin-text-muted)',
  marginTop: '4px',
  overflowWrap: 'anywhere',
}

const radioRowStyle: React.CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: '8px',
  minHeight: '44px',
  fontFamily: 'var(--font-montserrat)',
  fontSize: 'var(--admin-fs-body)',
  fontWeight: 400,
  color: 'var(--admin-text)',
  cursor: 'pointer',
  overflowWrap: 'anywhere',
}

const radioStyle: React.CSSProperties = {
  accentColor: 'var(--admin-accent)',
  width: '16px',
  height: '16px',
  flexShrink: 0,
  margin: 0,
}

type Choice = 'keep' | 'default' | 'other' | 'none'

function classLabel(vehicleClass: string | null | undefined): string {
  return VEHICLE_CLASS_LABELS[vehicleClass ?? ''] ?? String(vehicleClass ?? '')
}

type DefaultState = { vehicle: FleetVehicleRow | null; usable: boolean; reason: string | null }

/** D-09: can this driver's default vehicle carry the booking, and if not, why. */
function defaultState(
  driver: AssignDialogDriver | null,
  vehicles: FleetVehicleRow[],
  bookingClass: string | null,
): DefaultState {
  if (!driver) return { vehicle: null, usable: false, reason: null }
  if (!driver.default_vehicle_id) {
    return { vehicle: null, usable: false, reason: `${driver.name} has no default vehicle.` }
  }
  const vehicle = vehicles.find((v) => v.id === driver.default_vehicle_id) ?? null
  if (!vehicle || !vehicle.active) {
    return { vehicle, usable: false, reason: `${driver.name}'s default vehicle is switched off.` }
  }
  if (!isVehicleAllowedForBooking(bookingClass, vehicle.vehicle_class)) {
    return {
      vehicle,
      usable: false,
      reason: `${driver.name}'s default vehicle is a lower class than this booking.`,
    }
  }
  return { vehicle, usable: true, reason: null }
}

export function AssignDriverDialog(props: AssignDriverDialogProps) {
  const { open = true, mode, onClose } = props
  // The dialog must not close while a save is running; the body reports it.
  const [pending, setPending] = useState(false)
  return (
    <Modal isOpen={open} onClose={pending ? () => {} : onClose} title={TITLES[mode]}>
      <DialogBody {...props} pending={pending} setPending={setPending} />
    </Modal>
  )
}

function DialogBody({
  mode,
  bookingId,
  booking,
  bookingIsTest = false,
  current,
  drivers,
  vehicles,
  loading = false,
  driversUnavailable = false,
  onStale,
  onClose,
  onSaved,
  pending,
  setPending,
}: AssignDriverDialogProps & { pending: boolean; setPending: (v: boolean) => void }) {
  const uid = useId()
  const isPartner = booking.bookingSource === 'gnet'
  const isVehicleOnly = mode === 'change_vehicle'
  const isChangeDriver = mode === 'change_driver'

  const [driverId, setDriverId] = useState<string>(isVehicleOnly ? (current?.driverId ?? '') : '')
  const [touched, setTouched] = useState<Choice | null>(null)
  const [otherId, setOtherId] = useState<string>(isVehicleOnly ? (current?.vehicleId ?? '') : '')
  const [error, setError] = useState<string | null>(null)
  // A second click before React re-renders must not send a second request.
  const inFlight = useRef(false)

  const ruleDrivers = drivers.filter(
    (d) => assignmentRuleError({ bookingIsTest, driverIsTest: d.is_test === true }) === null,
  )
  const selectableDrivers = isChangeDriver ? ruleDrivers.filter((d) => d.id !== current?.driverId) : ruleDrivers
  const listNotLoaded = driversUnavailable && !loading
  // Empty list on a test booking: the select reads 'No test driver' (the words live in lib/gnet-test-flag.ts).
  const noTestDriver = bookingIsTest && !loading && !driversUnavailable && selectableDrivers.length === 0
  // Only an offered driver can be sent; Change vehicle shows the current driver whatever his flag says.
  const driver = (isVehicleOnly ? drivers : selectableDrivers).find((d) => d.id === driverId) ?? null
  const driverName = driver?.name ?? current?.driverName ?? drivers.find((d) => d.id === current?.driverId)?.name ?? ''

  const ordered = orderVehiclesForBooking(vehicles, booking.vehicleClass)
  const allowed = [...ordered.sameClass, ...ordered.upgrades.flatMap((g) => g.vehicles)]
  const noFit = allowed.length === 0

  // D-09 / D-05: a switched-off current vehicle is never kept (it is not pre-selected and never sent).
  const canKeep = isChangeDriver && current?.vehicleId != null && current.vehicle != null && current.vehicle.active === true
  const def = defaultState(isVehicleOnly ? null : driver, vehicles, booking.vehicleClass)

  // The vehicle choice. Untouched, it follows the defaults of D-09; a default that stops being usable (the driver
  // changed) falls back to the same automatic choice.
  function autoChoice(): Choice {
    if (canKeep) return 'keep'
    if (def.usable) return 'default'
    return isPartner ? 'other' : 'none'
  }
  let choice: Choice = touched ?? autoChoice()
  if (choice === 'default' && !def.usable) choice = autoChoice()
  if (choice === 'keep' && !canKeep) choice = autoChoice()
  if (choice === 'none' && isPartner) choice = 'other'

  // What the choice resolves to: an id (or null for none) and the vehicle row when known.
  let vehicleId: string | null = null
  let chosen: FleetVehicleRow | null = null
  if (isVehicleOnly || choice === 'other') {
    const v = allowed.find((x) => x.id === otherId) ?? null
    vehicleId = v ? v.id : null
    chosen = v
  } else if (choice === 'keep') {
    vehicleId = current?.vehicleId ?? null
    chosen = current?.vehicle ?? null
  } else if (choice === 'default') {
    vehicleId = def.vehicle?.id ?? null
    chosen = def.vehicle
  }

  const phoneMissing = isPartner && !isVehicleOnly && driver != null && String(driver.phone ?? '').trim() === ''
  const vehicleOk = vehicleId !== null || (!isPartner && !isVehicleOnly && choice === 'none')
  const driverOk = isVehicleOnly || driver != null
  const canSubmit = !loading && !pending && driverOk && vehicleOk && !phoneMissing

  const upgrade = chosen != null && isUpgrade(booking.vehicleClass, chosen.vehicle_class)
  const bookedLabel = classLabel(booking.vehicleClass)

  async function submit() {
    if (!canSubmit || inFlight.current) return
    inFlight.current = true
    setPending(true)
    setError(null)
    try {
      const res = isVehicleOnly
        ? await fetch(`/api/admin/bookings/${bookingId}/vehicle`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ vehicle_id: vehicleId }),
          })
        : await fetch(`/api/admin/bookings/${bookingId}/assign`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ driver_id: driverId, vehicle_id: vehicleId }),
          })
      if (res.ok) {
        let status: string | undefined
        if (!isVehicleOnly) {
          try {
            const data = await res.json()
            if (typeof data?.booking_status === 'string') status = data.booking_status
          } catch {
            // the assignment is saved; the section refetches it
          }
        }
        setPending(false)
        inFlight.current = false
        onSaved(status)
        return
      }
      let code: unknown
      try {
        code = (await res.json())?.error
      } catch {
        code = undefined
      }
      setError(assignRefusalMessage(code))
      if (code === 'test_driver_required' || code === 'test_driver_not_allowed') onStale?.()
    } catch {
      setError(GENERIC_ERROR)
    }
    inFlight.current = false
    setPending(false)
  }

  const driverSelectId = `${uid}-driver`
  const vehicleSelectId = `${uid}-vehicle`
  const errorId = `${uid}-error`
  const phoneErrorId = `${uid}-phone`
  const testHintId = `${uid}-test-hint`
  const noTestDriverId = `${uid}-no-test-driver`
  const listNotLoadedId = `${uid}-list-not-loaded`
  // The line says that nobody is marked, so it stays away when the only test driver already has this trip.
  const noneMarked = noTestDriver && ruleDrivers.length === 0
  const driverDescribedBy = [
    bookingIsTest ? testHintId : null,
    listNotLoaded ? listNotLoadedId : null,
    noneMarked ? noTestDriverId : null,
    phoneMissing ? phoneErrorId : null,
  ]
    .filter(Boolean)
    .join(' ')

  function radio(value: Choice, text: string, disabled: boolean, reason?: string | null) {
    const id = `${uid}-radio-${value}`
    return (
      <div key={value}>
        <label htmlFor={id} style={{ ...radioRowStyle, cursor: disabled ? 'not-allowed' : 'pointer', color: disabled ? 'var(--admin-text-muted)' : 'var(--admin-text)' }}>
          <input
            id={id}
            type="radio"
            name={`${uid}-vehicle-choice`}
            value={value}
            checked={choice === value}
            disabled={disabled || pending}
            onChange={() => {
              setTouched(value)
              setError(null)
            }}
            style={radioStyle}
          />
          <span>{text}</span>
        </label>
        {reason && <div style={{ ...helperStyle, marginTop: 0, paddingLeft: '24px' }}>{reason}</div>}
      </div>
    )
  }

  const showSelect = isVehicleOnly || choice === 'other'
  const listNotLoadedEl = listNotLoaded ? (
    <div id={listNotLoadedId} style={helperStyle}>{ASSIGN_DRIVER_TEXT.listNotLoadedLine}</div>
  ) : null

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        void submit()
      }}
      style={{ display: 'flex', flexDirection: 'column', gap: '16px', minWidth: 0 }}
    >
      {/* 1. Driver */}
      <div>
        {isVehicleOnly ? (
          <>
            <span style={labelStyle}>Driver</span>
            <div style={{ fontFamily: 'var(--font-montserrat)', fontSize: 'var(--admin-fs-body)', color: 'var(--admin-text)', overflowWrap: 'anywhere' }}>
              {driverName || 'Unknown driver'}
            </div>
            {listNotLoadedEl}
          </>
        ) : (
          <>
            <label htmlFor={driverSelectId} style={labelStyle}>Driver</label>
            <select
              id={driverSelectId}
              // A driver who is no longer offered leaves the selection; the browser must not show another in his place.
              value={driver ? driverId : ''}
              disabled={loading || pending || noTestDriver || listNotLoaded}
              aria-describedby={driverDescribedBy || undefined}
              onChange={(e) => {
                setDriverId(e.target.value)
                setError(null)
              }}
              style={{ ...inputBaseStyle, fontWeight: 400, maxWidth: '100%', minWidth: 0 }}
            >
              {loading ? (
                <option value="" disabled>Loading...</option>
              ) : (
                <>
                  <option value="" disabled>
                    {listNotLoaded
                      ? ASSIGN_DRIVER_TEXT.listNotLoadedOption
                      : noTestDriver
                        ? ASSIGN_DRIVER_TEXT.noDriverOption
                        : selectableDrivers.length === 0 ? 'No active drivers' : 'Select driver...'}
                  </option>
                  {selectableDrivers.map((d) => {
                    const noPhone = isPartner && String(d.phone ?? '').trim() === ''
                    return (
                      <option key={d.id} value={d.id} disabled={noPhone}>
                        {d.name}{noPhone ? ' (no phone number)' : ''}
                      </option>
                    )
                  })}
                </>
              )}
            </select>
            {bookingIsTest && (
              <div id={testHintId} style={helperStyle}>{ASSIGN_DRIVER_TEXT.hint}</div>
            )}
            {listNotLoadedEl}
            {noneMarked && (
              <div id={noTestDriverId} style={helperStyle}>
                {ASSIGN_DRIVER_TEXT.noDriverLine}{' '}
                <Link
                  href="/admin/drivers"
                  style={{ display: 'inline-flex', alignItems: 'center', minHeight: '44px', color: 'var(--admin-text)', textDecoration: 'underline' }}
                >
                  {ASSIGN_DRIVER_TEXT.openDriversLink}
                </Link>
              </div>
            )}
            {driver && (
              <div style={helperStyle}>
                {driver.cabinet_enabled
                  ? 'Cabinet driver: gets an Open in cabinet email and a notification.'
                  : 'No cabinet: gets the email with Accept and Decline buttons.'}
              </div>
            )}
            {phoneMissing && (
              <div id={phoneErrorId} role="alert" style={errorStyle}>{PHONE_MISSING}</div>
            )}
          </>
        )}
      </div>

      {/* 2. Vehicle fieldset (radios) or, in Change vehicle, just the select below */}
      {!isVehicleOnly && (
        <fieldset style={{ border: 'none', margin: 0, padding: 0, minWidth: 0 }}>
          <legend style={{ ...labelStyle, padding: 0 }}>Vehicle</legend>
          {canKeep && current?.vehicle && radio('keep', `Keep the current vehicle (${vehicleShortLabel(current.vehicle)})`, false)}
          {driver &&
            radio(
              'default',
              def.vehicle
                ? `Use ${driver.name}'s default vehicle (${vehicleShortLabel(def.vehicle)})`
                : `Use ${driver.name}'s default vehicle`,
              !def.usable,
              def.reason,
            )}
          {radio('other', 'Choose another vehicle', false)}
          {!isPartner && radio('none', 'No vehicle yet', false)}
          {isPartner && (
            <div style={helperStyle}>A partner booking cannot be assigned without a vehicle.</div>
          )}
        </fieldset>
      )}

      {/* 3. The select */}
      {showSelect && (
        <div>
          <label htmlFor={vehicleSelectId} style={labelStyle}>Vehicle</label>
          {loading ? (
            <select id={vehicleSelectId} disabled style={{ ...inputBaseStyle, fontWeight: 400, maxWidth: '100%', minWidth: 0 }}>
              <option>Loading...</option>
            </select>
          ) : noFit ? (
            <div style={{ ...helperStyle, marginTop: 0 }}>
              No active vehicle fits this booking class.{' '}
              <Link href="/admin/fleet" style={{ color: 'var(--admin-text)', textDecoration: 'underline' }}>
                Add a vehicle in Fleet
              </Link>
            </div>
          ) : (
            <select
              id={vehicleSelectId}
              value={allowed.some((v) => v.id === otherId) ? otherId : ''}
              disabled={pending}
              onChange={(e) => {
                setOtherId(e.target.value)
                setError(null)
              }}
              style={{ ...inputBaseStyle, fontWeight: 400, maxWidth: '100%', minWidth: 0 }}
            >
              <option value="" disabled>Select vehicle...</option>
              {ordered.sameClass.length > 0 && (
                <optgroup label={`${classLabel(booking.vehicleClass)} (same class)`}>
                  {ordered.sameClass.map((v) => (
                    <option key={v.id} value={v.id}>{vehicleLabel(v)}</option>
                  ))}
                </optgroup>
              )}
              {ordered.upgrades.map((g) => (
                <optgroup key={g.vehicleClass} label={`Upgrade to ${classLabel(g.vehicleClass)}`}>
                  {g.vehicles.map((v) => (
                    <option key={v.id} value={v.id}>{vehicleLabel(v)}</option>
                  ))}
                </optgroup>
              ))}
            </select>
          )}
          {RULE_HELPER[booking.vehicleClass ?? ''] && (
            <div style={helperStyle}>{RULE_HELPER[booking.vehicleClass ?? '']}</div>
          )}
        </div>
      )}

      {/* Upgrade notice */}
      {upgrade && chosen && (
        <div style={{ ...helperStyle, marginTop: 0, display: 'flex', gap: '8px', alignItems: 'flex-start' }}>
          <Info size={16} aria-hidden="true" style={{ flexShrink: 0, marginTop: '2px' }} />
          <span>
            {`Upgrade: booked as ${bookedLabel}, runs in a ${classLabel(chosen.vehicle_class)} vehicle.`}
            {isPartner ? ` Waiting is charged at the ${bookedLabel} rate.` : ''}
          </span>
        </div>
      )}

      {/* Change vehicle helper */}
      {isVehicleOnly && (
        <div style={{ ...helperStyle, marginTop: 0 }}>
          <div>The driver sees the new vehicle on the trip sheet. Cabinet drivers also get a notification.</div>
          {isPartner && <div>GNet receives the new vehicle with the next update.</div>}
        </div>
      )}

      {error && (
        <div id={errorId} role="alert" style={errorStyle}>{error}</div>
      )}

      <div style={{ display: 'flex', gap: '8px', justifyContent: 'flex-end', flexWrap: 'wrap' }}>
        <button
          type="button"
          onClick={onClose}
          disabled={pending}
          style={{
            ...BUTTON_BASE,
            background: 'transparent',
            color: 'var(--admin-text)',
            border: '1px solid var(--admin-border)',
            cursor: pending ? 'not-allowed' : 'pointer',
          }}
        >
          {mode === 'assign' ? 'Close without assigning' : 'Keep current setup'}
        </button>
        <button
          type="submit"
          disabled={!canSubmit}
          style={{
            ...BUTTON_BASE,
            background: 'var(--admin-accent)',
            color: 'var(--admin-on-accent)',
            border: 'none',
            cursor: canSubmit ? 'pointer' : 'not-allowed',
            opacity: canSubmit ? 1 : 0.5,
          }}
        >
          {pending ? (mode === 'assign' ? 'Assigning...' : 'Saving...') : PRIMARY_LABEL[mode]}
        </button>
      </div>
    </form>
  )
}
