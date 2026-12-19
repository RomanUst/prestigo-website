'use client'
import { useState, useEffect, useRef } from 'react'
import Link from 'next/link'
import { VEHICLE_CLASS_LABELS } from '@/lib/panel-dto'
import { VEHICLE_CLASSES, vehicleShortLabel, type FleetVehicleRow } from '@/lib/fleet'

// Phase 98 plan 98-10 (S4; D-01, D-02, D-04): the driver card holds one optional default vehicle picked from the fleet.
// The old free-text vehicle_info / vehicle_plate columns are read only, as a muted hint while no default is set; this
// form never sends them (the routes no longer write them).
const FLEET_API = '/api/admin/fleet'
const VEHICLE_HELPER = 'Pre-filled when you assign this driver. You can pick another car for each trip.'
const FLEET_LOAD_ERROR = 'Could not load the fleet. Refresh to retry.'

const inputBaseStyle: React.CSSProperties = {
  backgroundColor: 'var(--admin-input-bg)',
  border: '1px solid var(--admin-border-strong)',
  color: 'var(--admin-text)',
  fontFamily: 'var(--font-montserrat)',
  fontSize: '13px',
  fontWeight: 300,
  letterSpacing: '0.03em',
  padding: '8px 12px',
  minHeight: '44px',
  borderRadius: '4px',
  outline: 'none',
  width: '100%',
}

const labelStyle: React.CSSProperties = {
  display: 'block',
  fontFamily: 'var(--font-montserrat)',
  fontSize: '11px',
  fontWeight: 400,
  letterSpacing: '0.3em',
  textTransform: 'uppercase',
  color: 'var(--admin-text-muted)',
  marginBottom: '4px',
}

const errorStyle: React.CSSProperties = {
  fontFamily: 'var(--font-montserrat)',
  fontSize: '11px',
  fontWeight: 400,
  color: 'var(--status-danger-fg)',
  marginTop: '4px',
}

const helperStyle: React.CSSProperties = {
  fontFamily: 'var(--font-montserrat)',
  fontSize: 'var(--admin-fs-label)',
  fontWeight: 400,
  color: 'var(--admin-text-muted)',
  marginTop: '4px',
}

export interface Driver {
  id: string
  name: string
  email: string
  phone: string
  /** Phase 98: the fleet vehicle pre-filled when this driver is assigned (null = none). */
  default_vehicle_id?: string | null
  /** Legacy free text (D-04): kept for the read-only hint, never written any more. */
  vehicle_info?: string | null
  vehicle_plate?: string | null
  cabinet_enabled: boolean
  cabinet_invited_at: string | null
  created_at: string
}

/** The old note of a driver card as one line, or null when both legacy columns are empty. */
export function legacyVehicleText(driver: Pick<Driver, 'vehicle_info' | 'vehicle_plate'> | null | undefined): string | null {
  const text = [driver?.vehicle_info, driver?.vehicle_plate]
    .map((t) => (t ?? '').trim())
    .filter(Boolean)
    .join(', ')
  return text === '' ? null : text
}

type FleetOption = Pick<FleetVehicleRow, 'id' | 'make' | 'model' | 'plate' | 'vehicle_class' | 'active'>

/** Active vehicles ordered by class (the VEHICLE_CLASSES order), then make, model, plate. */
function orderedActive(vehicles: FleetOption[]): FleetOption[] {
  const rank = (c: string) => {
    const i = (VEHICLE_CLASSES as readonly string[]).indexOf(c)
    return i === -1 ? VEHICLE_CLASSES.length : i
  }
  return vehicles
    .filter((v) => v.active)
    .sort(
      (a, b) =>
        rank(a.vehicle_class) - rank(b.vehicle_class) ||
        a.make.localeCompare(b.make, 'en') ||
        a.model.localeCompare(b.model, 'en') ||
        a.plate.localeCompare(b.plate, 'en'),
    )
}

type DriverFormProps = {
  driver?: Driver | null
  onSaved: (driver: Driver) => void
  onClose: () => void
}

export function DriverForm({ driver, onSaved, onClose }: DriverFormProps) {
  const [name, setName] = useState(driver?.name ?? '')
  const [email, setEmail] = useState(driver?.email ?? '')
  const [phone, setPhone] = useState(driver?.phone ?? '')
  const [vehicleId, setVehicleId] = useState(driver?.default_vehicle_id ?? '')
  // null = loading; 'error' = the fleet could not be read (the default is then left out of the save body).
  const [fleet, setFleet] = useState<FleetOption[] | null | 'error'>(null)
  const [nameError, setNameError] = useState<string | null>(null)
  const [emailError, setEmailError] = useState<string | null>(null)
  const [formError, setFormError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const nameRef = useRef<HTMLInputElement>(null)
  const submittingRef = useRef(false)

  // Focus first input on mount
  useEffect(() => {
    nameRef.current?.focus()
  }, [])

  // Re-populate fields when driver prop changes (edit mode re-open)
  useEffect(() => {
    setName(driver?.name ?? '')
    setEmail(driver?.email ?? '')
    setPhone(driver?.phone ?? '')
    setVehicleId(driver?.default_vehicle_id ?? '')
    setNameError(null)
    setEmailError(null)
    setFormError(null)
  }, [driver])

  // The vehicles the select offers: the whole fleet, filtered to the active ones when shown.
  useEffect(() => {
    let cancelled = false
    async function loadFleet() {
      try {
        const res = await fetch(FLEET_API)
        if (!res.ok) throw new Error(`status ${res.status}`)
        const json = (await res.json()) as { vehicles?: FleetOption[] }
        if (!Array.isArray(json.vehicles)) throw new Error('bad shape')
        if (!cancelled) setFleet(json.vehicles)
      } catch {
        if (!cancelled) setFleet('error')
      }
    }
    void loadFleet()
    return () => {
      cancelled = true
    }
  }, [])

  const options = Array.isArray(fleet) ? orderedActive(fleet) : []
  const fleetReady = Array.isArray(fleet)
  // A default that is no longer on offer (switched off, or unknown) reads as no default; the server clears it on switch-off.
  const selectedId = options.some((v) => v.id === vehicleId) ? vehicleId : ''
  const legacyText = selectedId === '' ? legacyVehicleText(driver) : null

  function validateEmail(value: string): boolean {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim())
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (submittingRef.current) return
    setNameError(null)
    setEmailError(null)
    setFormError(null)

    let hasError = false
    if (!name.trim()) {
      setNameError('Name is required.')
      hasError = true
    }
    if (!validateEmail(email)) {
      setEmailError('Enter a valid email address.')
      hasError = true
    }
    if (hasError) return

    submittingRef.current = true
    setSaving(true)
    try {
      const isEdit = Boolean(driver)
      const url = isEdit ? `/api/admin/drivers/${driver!.id}` : '/api/admin/drivers'
      const method = isEdit ? 'PATCH' : 'POST'

      const body: Record<string, string | null> = { name: name.trim(), email: email.trim() }
      if (phone.trim() !== '' || isEdit) body.phone = phone.trim() || null
      // Only a loaded fleet can say what the default is: a failed read must not clear it by accident.
      if (fleetReady) body.default_vehicle_id = selectedId || null

      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })

      const json = await res.json()

      if (!res.ok) {
        setFormError(json.error ?? 'Something went wrong. Please try again.')
        return
      }

      const saved = Array.isArray(json.data) ? json.data[0] : json.data
      onSaved(saved as Driver)
      onClose()
    } catch {
      setFormError('Something went wrong. Please try again.')
    } finally {
      submittingRef.current = false
      setSaving(false)
    }
  }

  const isEdit = Boolean(driver)

  return (
    <form onSubmit={handleSubmit}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>

        {/* Name */}
        <div>
          <label htmlFor="driver-name" style={labelStyle}>Name</label>
          <input
            ref={nameRef}
            id="driver-name"
            type="text"
            value={name}
            onChange={e => setName(e.target.value)}
            maxLength={200}
            style={inputBaseStyle}
          />
          {nameError && <div style={errorStyle}>{nameError}</div>}
        </div>

        {/* Email */}
        <div>
          <label htmlFor="driver-email" style={labelStyle}>Email</label>
          <input
            id="driver-email"
            type="email"
            value={email}
            onChange={e => setEmail(e.target.value)}
            maxLength={200}
            style={inputBaseStyle}
          />
          {emailError && <div style={errorStyle}>{emailError}</div>}
        </div>

        {/* Phone */}
        <div>
          <label htmlFor="driver-phone" style={labelStyle}>Phone</label>
          <input
            id="driver-phone"
            type="tel"
            value={phone}
            onChange={e => setPhone(e.target.value)}
            maxLength={200}
            style={inputBaseStyle}
          />
        </div>

        {/* Default vehicle (D-01): one fleet vehicle, pre-filled on assignment */}
        <div>
          <label htmlFor="driver-default-vehicle" style={labelStyle}>Default vehicle</label>
          <select
            id="driver-default-vehicle"
            value={selectedId}
            disabled={!fleetReady || options.length === 0}
            onChange={e => setVehicleId(e.target.value)}
            aria-describedby="driver-default-vehicle-help driver-default-vehicle-note"
            style={{ ...inputBaseStyle, fontWeight: 400 }}
          >
            {fleetReady && options.length === 0 ? (
              <option value="">No vehicles yet</option>
            ) : (
              <>
                <option value="">No default vehicle</option>
                {options.map(v => (
                  <option key={v.id} value={v.id}>
                    {vehicleShortLabel(v)} · {VEHICLE_CLASS_LABELS[v.vehicle_class] ?? v.vehicle_class}
                  </option>
                ))}
              </>
            )}
          </select>
          <div id="driver-default-vehicle-help" style={helperStyle}>{VEHICLE_HELPER}</div>
          <div id="driver-default-vehicle-note">
            {fleetReady && options.length === 0 && (
              <div style={helperStyle}>
                <Link href="/admin/fleet" style={{ color: 'var(--admin-text)', textDecoration: 'underline' }}>
                  Add a vehicle in Fleet
                </Link>
              </div>
            )}
            {fleet === 'error' && <div style={errorStyle}>{FLEET_LOAD_ERROR}</div>}
            {legacyText && (
              <div style={{ ...helperStyle, overflowWrap: 'anywhere' }}>
                Old note on this card: {legacyText}. It is not shown anywhere any more. Pick the vehicle from the list.
              </div>
            )}
          </div>
        </div>

        {/* Form-level error */}
        {formError && <div style={errorStyle}>{formError}</div>}

        {/* Button row */}
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '12px', marginTop: '16px' }}>
          <button
            type="button"
            onClick={onClose}
            style={{
              background: 'none',
              border: 'none',
              color: 'var(--admin-text-muted)',
              fontFamily: 'var(--font-montserrat)',
              fontSize: '13px',
              cursor: 'pointer',
              minHeight: '44px',
            }}
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={saving}
            style={{
              backgroundColor: 'var(--admin-accent)',
              color: 'var(--admin-on-accent)',
              border: 'none',
              borderRadius: '4px',
              padding: '8px 24px',
              fontFamily: 'var(--font-montserrat)',
              fontSize: '13px',
              fontWeight: 400,
              cursor: saving ? 'not-allowed' : 'pointer',
              minHeight: '44px',
              opacity: saving ? 0.7 : 1,
            }}
          >
            {saving ? '...' : isEdit ? 'Save Changes' : 'Add Driver'}
          </button>
        </div>
      </div>
    </form>
  )
}
