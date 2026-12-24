'use client'

import React, { useEffect, useMemo, useRef, useState } from 'react'
import { Modal } from '@/components/admin/Modal'
import { inputBaseStyle, labelStyle, errorStyle, focusRingHandlers } from '@/components/admin/adminFieldStyles'
import { VEHICLE_CLASS_LABELS } from '@/lib/panel-dto'
import { VEHICLE_CLASSES, isValidPlate, normalizePlate, vehicleShortLabel, type VehicleClass } from '@/lib/fleet'
import {
  bodyText,
  helperStyle,
  primaryButton,
  secondaryButton,
  type FleetDriver,
  type FleetRow,
} from '@/components/admin/fleet/fleet-ui'

// Phase 98 plan 98-10 (S2; D-01, D-03, D-04): add / edit one fleet vehicle in a modal. Vehicles are entered by hand. The
// client checks are UX only: the server schemas of plan 98-06 stay authoritative. Admin copy is English literals; no
// colour literals (admin-no-hardcoded-colors guard). Everything typed is rendered as React text only (T-98-30).

const FLEET_API = '/api/admin/fleet'
const DRIVERS_API = '/api/admin/drivers'

const SAVE_ERROR = 'Could not save the vehicle. Check your connection and try again.'
const DUPLICATE_ERROR = 'A vehicle with this plate already exists.'
const PLATE_FORMAT_ERROR = 'Use letters, digits, spaces and hyphens, up to 16 characters.'
const COLOUR_HELPER = 'Shown to the client in the reminder emails and sent to the partner.'
const PLATE_HELPER = 'Shown to the driver, the client and the partner. Spaces and capitals are tidied automatically.'
const YEAR_HELPER = 'Optional. Sent to the partner when filled in.'
const CLASS_HELPER =
  'A Business vehicle takes Business trips. A First Class vehicle takes First Class and Business trips. A Business Van takes Business Van and Business trips.'
const CLASS_LOCKED_HELPER =
  'The class cannot change while the vehicle is on future trips. Move those trips to another vehicle first.'
const DRIVERS_HELPER =
  'This car is pre-filled when you assign these drivers. You can pick another car for each trip. One car can be the default of several drivers.'
const REPLACE_LINE = 'Saving replaces the current default of these drivers.'
const PARTNER_WARNING = 'Partners already told about this car keep the old details until the trip is next updated.'

const FIELD_ORDER = ['make', 'model', 'color', 'plate', 'year', 'vehicleClass'] as const
type FieldName = (typeof FIELD_ORDER)[number]

type Values = {
  make: string
  model: string
  color: string
  plate: string
  year: string
  vehicleClass: VehicleClass | ''
}

type Errors = Partial<Record<FieldName, string>>

function nextYear(): number {
  return new Date().getUTCFullYear() + 1
}

/** Mirrors the server schema (fleet-admin-schemas): required text, plate pattern, four-digit year 1990 to next year. */
export function validateVehicleFields(values: Values): Errors {
  const errors: Errors = {}
  if (!values.make.trim()) errors.make = 'Make is required.'
  if (!values.model.trim()) errors.model = 'Model is required.'
  if (!values.color.trim()) errors.color = 'Colour is required.'
  const plate = normalizePlate(values.plate)
  if (!plate) errors.plate = 'Plate is required.'
  else if (!isValidPlate(plate)) errors.plate = PLATE_FORMAT_ERROR
  if (values.year !== '') {
    const y = Number(values.year)
    if (!/^\d{4}$/.test(values.year) || y < 1990 || y > nextYear()) {
      errors.year = `Enter a four-digit year from 1990 to ${nextYear()}.`
    }
  }
  if (!values.vehicleClass || !(VEHICLE_CLASSES as readonly string[]).includes(values.vehicleClass)) {
    errors.vehicleClass = 'Choose a class.'
  }
  return errors
}

export interface FleetVehicleFormProps {
  open: boolean
  /** The vehicle being edited; null adds a new one. */
  vehicle: FleetRow | null
  /** Every vehicle of the fleet, to name the "currently {Short label}" default of a driver. */
  fleet: FleetRow[]
  /** Called with the saved row and the drivers that now have it as their default. */
  onSaved: (vehicle: FleetRow, info: { warning?: string }) => void
  onClose: () => void
}

export default function FleetVehicleForm({ open, vehicle, fleet, onSaved, onClose }: FleetVehicleFormProps) {
  const [pending, setPending] = useState(false)
  return (
    // While the request is pending the modal cannot be dismissed.
    <Modal isOpen={open} onClose={pending ? () => {} : onClose} title={vehicle ? 'Edit vehicle' : 'Add vehicle'}>
      {open && (
        <VehicleFormBody
          key={vehicle?.id ?? 'add'}
          vehicle={vehicle}
          fleet={fleet}
          onPendingChange={setPending}
          onSaved={onSaved}
          onClose={onClose}
        />
      )}
    </Modal>
  )
}

function VehicleFormBody({
  vehicle,
  fleet,
  onPendingChange,
  onSaved,
  onClose,
}: {
  vehicle: FleetRow | null
  fleet: FleetRow[]
  onPendingChange: (pending: boolean) => void
  onSaved: FleetVehicleFormProps['onSaved']
  onClose: () => void
}) {
  const isEdit = vehicle !== null
  const classLocked = isEdit && vehicle.futureTripCount > 0
  const [values, setValues] = useState<Values>({
    make: vehicle?.make ?? '',
    model: vehicle?.model ?? '',
    color: vehicle?.color ?? '',
    plate: vehicle?.plate ?? '',
    year: vehicle?.year != null ? String(vehicle.year) : '',
    vehicleClass: vehicle?.vehicle_class ?? '',
  })
  const [touched, setTouched] = useState<Partial<Record<FieldName, boolean>>>({})
  const [duplicate, setDuplicate] = useState(false)
  const [classLockedError, setClassLockedError] = useState(false)
  const [saveError, setSaveError] = useState(false)
  const [saving, setSaving] = useState(false)
  const inFlight = useRef(false)
  const makeRef = useRef<HTMLInputElement>(null)

  // Default drivers: every driver on the roster (there is no active flag on a driver). null = not loaded (yet / failed).
  const [drivers, setDrivers] = useState<FleetDriver[] | null>(null)
  const [ticked, setTicked] = useState<Set<string>>(() => new Set((vehicle?.defaultFor ?? []).map((d) => d.id)))

  useEffect(() => {
    makeRef.current?.focus()
  }, [])

  useEffect(() => {
    let cancelled = false
    async function loadDrivers() {
      try {
        const res = await fetch(DRIVERS_API)
        if (!res.ok) return
        const json = (await res.json()) as { data?: FleetDriver[] }
        if (!cancelled) setDrivers(Array.isArray(json.data) ? json.data : [])
      } catch {
        // The field stays out of the form and out of the save body: nothing is cleared by accident.
      }
    }
    void loadDrivers()
    return () => {
      cancelled = true
    }
  }, [])

  const allErrors = useMemo(() => validateVehicleFields(values), [values])
  const errors: Errors = {}
  for (const f of FIELD_ORDER) {
    if (touched[f] && allErrors[f]) errors[f] = allErrors[f]
  }
  if (duplicate) errors.plate = DUPLICATE_ERROR

  const switchedOff = isEdit && !vehicle.active
  const showDrivers = !switchedOff && drivers !== null

  function setField<K extends keyof Values>(key: K, value: Values[K]) {
    setValues((prev) => ({ ...prev, [key]: value }))
  }

  function touch(field: FieldName) {
    setTouched((prev) => ({ ...prev, [field]: true }))
  }

  /** Drivers ticked here that currently use another vehicle as their default. */
  const replacedCount = (drivers ?? []).filter(
    (d) => ticked.has(d.id) && d.default_vehicle_id && d.default_vehicle_id !== vehicle?.id,
  ).length

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (inFlight.current) return
    setSaveError(false)
    setDuplicate(false)
    setClassLockedError(false)

    setTouched({ make: true, model: true, color: true, plate: true, year: true, vehicleClass: true })
    const found = validateVehicleFields(values)
    if (Object.keys(found).length > 0) return

    inFlight.current = true
    setSaving(true)
    onPendingChange(true)
    try {
      const plate = normalizePlate(values.plate)
      const fields: Record<string, unknown> = {
        make: values.make.trim(),
        model: values.model.trim(),
        color: values.color.trim(),
        plate,
        year: values.year === '' ? null : Number(values.year),
      }
      if (!classLocked) fields.vehicle_class = values.vehicleClass
      // An empty roster skips the field (UI-SPEC S2): nothing is sent, nothing is cleared.
      if (showDrivers && drivers.length > 0) fields.default_driver_ids = [...ticked]

      const res = await fetch(isEdit ? `${FLEET_API}/${vehicle.id}` : FLEET_API, {
        method: isEdit ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(fields),
      })
      if (res.status === 409) {
        setDuplicate(true)
        return
      }
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: unknown }
        if (data?.error === 'class_locked') setClassLockedError(true)
        else setSaveError(true)
        return
      }
      const json = (await res.json()) as {
        vehicle?: FleetRow
        defaultFor?: FleetRow['defaultFor']
        warning?: string
      }
      if (!json.vehicle) {
        setSaveError(true)
        return
      }
      onSaved(
        {
          ...json.vehicle,
          defaultFor: json.defaultFor ?? [],
          futureTripCount: vehicle?.futureTripCount ?? 0,
        },
        { warning: json.warning },
      )
      onClose()
    } catch {
      setSaveError(true)
    } finally {
      inFlight.current = false
      setSaving(false)
      onPendingChange(false)
    }
  }

  function textField(opts: {
    field: 'make' | 'model' | 'color' | 'plate'
    label: string
    placeholder: string
    maxLength: number
    helper?: string
    inputRef?: React.Ref<HTMLInputElement>
  }) {
    const { field, label, placeholder, maxLength, helper, inputRef } = opts
    const id = `fleet-${field}`
    const error = errors[field]
    const describedBy = [error ? `${id}-error` : '', helper ? `${id}-help` : ''].filter(Boolean).join(' ') || undefined
    return (
      <div>
        <label htmlFor={id} style={labelStyle}>
          {label}
        </label>
        <input
          ref={inputRef}
          id={id}
          type="text"
          value={values[field]}
          maxLength={maxLength}
          placeholder={placeholder}
          autoComplete="off"
          autoCapitalize={field === 'plate' ? 'characters' : undefined}
          spellCheck={false}
          onChange={(e) => {
            setField(field, e.target.value)
            if (field === 'plate') setDuplicate(false)
          }}
          onBlur={(e) => {
            if (field === 'plate') setField('plate', normalizePlate(e.target.value))
            touch(field)
            e.currentTarget.style.outline = 'none'
          }}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
          style={{
            ...inputBaseStyle,
            fontWeight: 400,
            ...(field === 'plate' ? { fontVariantNumeric: 'tabular-nums' } : null),
          }}
          onFocus={focusRingHandlers.onFocus}
        />
        {helper && (
          <div id={`${id}-help`} style={helperStyle}>
            {helper}
          </div>
        )}
        {error && (
          <div id={`${id}-error`} role="alert" style={{ ...errorStyle, overflowWrap: 'anywhere' }}>
            {error}
          </div>
        )}
      </div>
    )
  }

  const classError = errors.vehicleClass ?? (classLockedError ? CLASS_LOCKED_HELPER : undefined)

  return (
    <form onSubmit={handleSubmit} noValidate>
      <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
        {textField({ field: 'make', label: 'Make', placeholder: 'Mercedes-Benz', maxLength: 50, inputRef: makeRef })}
        {textField({ field: 'model', label: 'Model', placeholder: 'E-Class', maxLength: 50 })}
        {textField({ field: 'color', label: 'Colour', placeholder: 'Black', maxLength: 30, helper: COLOUR_HELPER })}
        {textField({ field: 'plate', label: 'Plate', placeholder: '1AB 2345', maxLength: 16, helper: PLATE_HELPER })}

        <div>
          <label htmlFor="fleet-year" style={labelStyle}>
            Year
          </label>
          <input
            id="fleet-year"
            type="text"
            inputMode="numeric"
            value={values.year}
            maxLength={4}
            placeholder="2024"
            autoComplete="off"
            onChange={(e) => setField('year', e.target.value.replace(/\D/g, '').slice(0, 4))}
            onBlur={(e) => {
              touch('year')
              e.currentTarget.style.outline = 'none'
            }}
            aria-invalid={errors.year ? true : undefined}
            aria-describedby={errors.year ? 'fleet-year-error fleet-year-help' : 'fleet-year-help'}
            style={{ ...inputBaseStyle, fontWeight: 400, fontVariantNumeric: 'tabular-nums' }}
            onFocus={focusRingHandlers.onFocus}
          />
          <div id="fleet-year-help" style={helperStyle}>
            {YEAR_HELPER}
          </div>
          {errors.year && (
            <div id="fleet-year-error" role="alert" style={errorStyle}>
              {errors.year}
            </div>
          )}
        </div>

        <div>
          <label htmlFor="fleet-class" style={labelStyle}>
            Class
          </label>
          <select
            id="fleet-class"
            value={values.vehicleClass}
            disabled={classLocked}
            onChange={(e) => {
              setField('vehicleClass', e.target.value as VehicleClass | '')
              setClassLockedError(false)
            }}
            onBlur={(e) => {
              touch('vehicleClass')
              e.currentTarget.style.outline = 'none'
            }}
            aria-invalid={classError ? true : undefined}
            aria-describedby={classError ? 'fleet-class-error fleet-class-help' : 'fleet-class-help'}
            style={{
              ...inputBaseStyle,
              fontWeight: 400,
              ...(classLocked ? { cursor: 'not-allowed', opacity: 0.6 } : null),
            }}
            onFocus={(e) => {
              e.currentTarget.style.outline = '2px solid var(--admin-focus)'
              e.currentTarget.style.outlineOffset = '2px'
            }}
          >
            <option value="" disabled>
              Choose a class
            </option>
            {VEHICLE_CLASSES.map((c) => (
              <option key={c} value={c}>
                {VEHICLE_CLASS_LABELS[c]}
              </option>
            ))}
          </select>
          <div id="fleet-class-help" style={helperStyle}>
            {classLocked ? CLASS_LOCKED_HELPER : CLASS_HELPER}
          </div>
          {classError && (
            <div id="fleet-class-error" role="alert" style={errorStyle}>
              {classError}
            </div>
          )}
        </div>

        {drivers !== null && !switchedOff && (
          <fieldset style={{ border: 'none', margin: 0, padding: 0, minWidth: 0 }}>
            <legend style={{ ...labelStyle, padding: 0 }}>Default for drivers</legend>
            <div style={{ ...helperStyle, marginTop: 0, marginBottom: '8px' }}>{DRIVERS_HELPER}</div>
            {drivers.length === 0 ? (
              <div style={{ ...bodyText, color: 'var(--admin-text-muted)' }}>No active drivers.</div>
            ) : (
              <div style={{ maxHeight: '280px', overflowY: 'auto' }}>
                {drivers.map((d) => {
                  const id = `fleet-driver-${d.id}`
                  const other =
                    d.default_vehicle_id && d.default_vehicle_id !== vehicle?.id
                      ? fleet.find((f) => f.id === d.default_vehicle_id)
                      : undefined
                  return (
                    <div key={d.id} style={{ display: 'flex', alignItems: 'center', gap: '8px', minHeight: '44px' }}>
                      <input
                        type="checkbox"
                        id={id}
                        checked={ticked.has(d.id)}
                        onChange={(e) =>
                          setTicked((prev) => {
                            const next = new Set(prev)
                            if (e.target.checked) next.add(d.id)
                            else next.delete(d.id)
                            return next
                          })
                        }
                        style={{ accentColor: 'var(--admin-accent)', width: '20px', height: '20px', flexShrink: 0 }}
                      />
                      <label
                        htmlFor={id}
                        style={{ ...bodyText, color: 'var(--admin-text)', cursor: 'pointer', overflowWrap: 'anywhere' }}
                      >
                        {d.name}
                        {other && (
                          <span style={{ color: 'var(--admin-text-muted)' }}>
                            {' '}
                            currently {vehicleShortLabel({ model: other.model, plate: other.plate })}
                          </span>
                        )}
                      </label>
                    </div>
                  )
                })}
              </div>
            )}
            {replacedCount > 0 && <div style={helperStyle}>{REPLACE_LINE}</div>}
          </fieldset>
        )}

        {isEdit && vehicle.futureTripCount > 0 && <div style={helperStyle}>{PARTNER_WARNING}</div>}

        {saveError && (
          <div role="alert" style={{ ...errorStyle, marginTop: 0 }}>
            {SAVE_ERROR}
          </div>
        )}
      </div>

      {/* The action row is the form's last child: the sticky rule in admin-theme.css keeps it visible. */}
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', paddingTop: '16px' }}>
        <button type="button" onClick={onClose} disabled={saving} style={secondaryButton}>
          Discard changes
        </button>
        <button
          type="submit"
          disabled={saving}
          style={{ ...primaryButton, opacity: saving ? 0.6 : 1, cursor: saving ? 'default' : 'pointer' }}
        >
          {saving ? 'Saving...' : isEdit ? 'Save changes' : 'Add vehicle'}
        </button>
      </div>
    </form>
  )
}
