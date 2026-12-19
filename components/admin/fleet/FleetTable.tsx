'use client'

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { RefreshCw } from 'lucide-react'
import { BadgeShell } from '@/components/admin/StatusBadge'
import FleetVehicleForm from '@/components/admin/fleet/FleetVehicleForm'
import FleetSwitchOffDialog, { switchOffMessage } from '@/components/admin/fleet/FleetSwitchOffDialog'
import {
  bodyText,
  primaryButton,
  secondaryButton,
  sortFleet,
  visuallyHidden,
  type FleetRow,
} from '@/components/admin/fleet/fleet-ui'
import { VEHICLE_CLASS_LABELS } from '@/lib/panel-dto'
import { vehicleShortLabel } from '@/lib/fleet'

// Phase 98 plan 98-10 (S1; D-03, D-04, STAT-05): the Fleet list. Vehicles are entered by hand; nothing is imported.
// Admin copy is English literals. Colours come from --admin-* / --status-* tokens only. Everything typed by the office
// is React text only (T-98-30).

const FLEET_API = '/api/admin/fleet'
const DASH = '-'

const COLUMNS = ['Vehicle', 'Plate', 'Colour', 'Class', 'Default for', 'Actions'] as const

const EMPTY_HEADING = 'No vehicles yet'
const EMPTY_BODY = 'Add your cars here first. Then pick a default car on each driver card and a car for every trip.'
const LOAD_ERROR = 'Could not load the fleet. Refresh to retry.'
const SWITCH_ON_OK = 'Vehicle switched on.'
const SWITCH_ON_ERROR = 'Could not switch the vehicle on. Try again.'
const DEFAULT_DRIVERS_WARNING =
  'Vehicle saved, but the default drivers could not be linked. Edit the vehicle to try again.'

/** Which modal is open: adding a vehicle or editing one row. */
type FormState = { mode: 'add' } | { mode: 'edit'; vehicleId: string } | null

/** Driver names for the Default for cell: first two, then '+{N}'. */
export function defaultForText(names: string[]): string {
  if (names.length <= 2) return names.join(', ')
  return `${names.slice(0, 2).join(', ')} +${names.length - 2}`
}

export default function FleetTable() {
  const [vehicles, setVehicles] = useState<FleetRow[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState(false)
  const [hovered, setHovered] = useState<string | null>(null)
  const [form, setForm] = useState<FormState>(null)
  const [switchOff, setSwitchOff] = useState<FleetRow | null>(null)
  // One polite live region for the results of this page: { text, error }.
  const [notice, setNotice] = useState<{ text: string; error: boolean } | null>(null)
  const switchingOn = useRef(new Set<string>())

  const load = useCallback(async () => {
    setLoading(true)
    setLoadError(false)
    try {
      const res = await fetch(FLEET_API)
      if (!res.ok) throw new Error(`status ${res.status}`)
      const json = (await res.json()) as { vehicles?: FleetRow[] }
      setVehicles(Array.isArray(json.vehicles) ? json.vehicles : [])
    } catch {
      setLoadError(true)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const rows = useMemo(() => sortFleet(vehicles), [vehicles])
  const editing = form?.mode === 'edit' ? (vehicles.find((v) => v.id === form.vehicleId) ?? null) : null

  // Insert or replace a row locally after a save: no refetch. A driver ticked here leaves the Default for list of any
  // other vehicle (a driver has one default).
  const handleSaved = useCallback((saved: FleetRow, info: { warning?: string }) => {
    const taken = new Set(saved.defaultFor.map((d) => d.id))
    setVehicles((prev) => {
      const stripped = prev.map((v) =>
        v.id === saved.id ? v : { ...v, defaultFor: v.defaultFor.filter((d) => !taken.has(d.id)) },
      )
      return stripped.some((v) => v.id === saved.id)
        ? stripped.map((v) => (v.id === saved.id ? saved : v))
        : [...stripped, saved]
    })
    setNotice(info.warning === 'default_drivers_failed' ? { text: DEFAULT_DRIVERS_WARNING, error: true } : null)
  }, [])

  const closeForm = useCallback(() => setForm(null), [])
  const closeSwitchOff = useCallback(() => setSwitchOff(null), [])

  // The confirmed switch-off: the row turns into a Switched off row (the server cleared its defaults and released its
  // trips), without a refetch.
  const handleSwitchedOff = useCallback((vehicle: FleetRow, released: number) => {
    setVehicles((prev) =>
      prev.map((v) => (v.id === vehicle.id ? { ...v, active: false, defaultFor: [], futureTripCount: 0 } : v)),
    )
    setNotice({ text: switchOffMessage(released), error: false })
  }, [])

  const handleSwitchOn = useCallback(async (vehicle: FleetRow) => {
    if (switchingOn.current.has(vehicle.id)) return
    switchingOn.current.add(vehicle.id)
    setNotice(null)
    try {
      const res = await fetch(`${FLEET_API}/${vehicle.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ active: true }),
      })
      if (!res.ok) {
        setNotice({ text: SWITCH_ON_ERROR, error: true })
        return
      }
      setVehicles((prev) => prev.map((v) => (v.id === vehicle.id ? { ...v, active: true } : v)))
      setNotice({ text: SWITCH_ON_OK, error: false })
    } catch {
      setNotice({ text: SWITCH_ON_ERROR, error: true })
    } finally {
      switchingOn.current.delete(vehicle.id)
    }
  }, [])

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: '16px' }}>
        <button type="button" style={primaryButton} onClick={() => setForm({ mode: 'add' })}>
          Add vehicle
        </button>
      </div>

      {/* The one polite live region of the page: save results and switch on / off results. */}
      <div
        role="status"
        aria-live="polite"
        style={{
          ...bodyText,
          color: notice?.error ? 'var(--status-danger-fg)' : 'var(--admin-text)',
          minHeight: notice ? undefined : 0,
          marginBottom: notice ? '16px' : 0,
        }}
      >
        {notice?.text}
      </div>

      {loadError && (
        <div
          role="alert"
          style={{
            display: 'flex',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: '16px',
            marginBottom: '16px',
            ...bodyText,
            color: 'var(--status-danger-fg)',
          }}
        >
          <span>{LOAD_ERROR}</span>
          <button type="button" onClick={() => void load()} style={secondaryButton}>
            <RefreshCw size={16} aria-hidden="true" />
            Refresh fleet
          </button>
        </div>
      )}

      <div
        style={{
          width: '100%',
          backgroundColor: 'var(--admin-surface)',
          border: '1px solid var(--admin-border)',
          borderRadius: 'var(--admin-radius-md)',
          overflowX: 'auto',
        }}
      >
        <table style={{ width: '100%', minWidth: '760px', borderCollapse: 'collapse' }}>
          <thead>
            <tr style={{ borderBottom: '1px solid var(--admin-border)', height: '48px' }}>
              {COLUMNS.map((c) => (
                <th key={c} scope="col" style={c === 'Actions' ? visuallyHidden : headStyle}>
                  {c}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr>
                <td colSpan={COLUMNS.length} style={emptyCellStyle}>
                  Loading...
                </td>
              </tr>
            ) : rows.length === 0 && !loadError ? (
              <tr>
                <td colSpan={COLUMNS.length} style={emptyCellStyle}>
                  <div
                    style={{
                      fontFamily: 'var(--admin-font-heading)',
                      fontSize: 'var(--admin-fs-heading)',
                      fontWeight: 'var(--admin-fw-heading)',
                      color: 'var(--admin-text)',
                      lineHeight: 1.2,
                    }}
                  >
                    {EMPTY_HEADING}
                  </div>
                  <div style={{ margin: '8px 0 16px' }}>{EMPTY_BODY}</div>
                  <button type="button" style={primaryButton} onClick={() => setForm({ mode: 'add' })}>
                    Add vehicle
                  </button>
                </td>
              </tr>
            ) : (
              rows.map((v) => (
                <FleetRowView
                  key={v.id}
                  vehicle={v}
                  hovered={hovered === v.id}
                  onHover={(on) => setHovered(on ? v.id : null)}
                  onEdit={() => setForm({ mode: 'edit', vehicleId: v.id })}
                  onSwitchOff={() => {
                    setNotice(null)
                    setSwitchOff(v)
                  }}
                  onSwitchOn={() => void handleSwitchOn(v)}
                />
              ))
            )}
          </tbody>
        </table>
      </div>

      <FleetVehicleForm
        open={form !== null && (form.mode === 'add' || editing !== null)}
        vehicle={form?.mode === 'edit' ? editing : null}
        fleet={vehicles}
        onSaved={handleSaved}
        onClose={closeForm}
      />

      <FleetSwitchOffDialog vehicle={switchOff} onClose={closeSwitchOff} onSwitchedOff={handleSwitchedOff} />
    </div>
  )
}

function FleetRowView({
  vehicle,
  hovered,
  onHover,
  onEdit,
  onSwitchOff,
  onSwitchOn,
}: {
  vehicle: FleetRow
  hovered: boolean
  onHover: (on: boolean) => void
  onEdit: () => void
  onSwitchOff: () => void
  onSwitchOn: () => void
}) {
  const off = !vehicle.active
  const names = vehicle.defaultFor.map((d) => d.name)
  const muted = off ? 'var(--admin-text-muted)' : 'var(--admin-text)'
  const short = vehicleShortLabel(vehicle)
  return (
    <tr
      data-testid={`fleet-row-${vehicle.id}`}
      onMouseEnter={() => onHover(true)}
      onMouseLeave={() => onHover(false)}
      style={{
        background: hovered ? 'var(--admin-hover)' : 'var(--admin-surface)',
        borderBottom: '1px solid var(--admin-border)',
      }}
    >
      <td style={{ ...cellStyle, color: muted }}>
        <span style={{ fontWeight: 'var(--admin-fw-strong)' }}>
          {vehicle.make} {vehicle.model}
        </span>
        {vehicle.year != null && <span style={{ color: 'var(--admin-text-muted)' }}> {vehicle.year}</span>}
        {off && (
          <>
            {' '}
            <BadgeShell family="neutral" label="Switched off" />
          </>
        )}
      </td>
      <td style={{ ...cellStyle, color: muted, fontVariantNumeric: 'tabular-nums' }}>{vehicle.plate}</td>
      <td style={{ ...cellStyle, color: muted }}>{vehicle.color ?? DASH}</td>
      <td style={{ ...cellStyle, color: muted }}>{VEHICLE_CLASS_LABELS[vehicle.vehicle_class] ?? vehicle.vehicle_class}</td>
      <td
        style={{ ...cellStyle, color: names.length > 0 ? muted : 'var(--admin-text-muted)' }}
        title={names.length > 2 ? names.join(', ') : undefined}
      >
        {names.length > 0 ? defaultForText(names) : DASH}
      </td>
      <td style={{ ...cellStyle, whiteSpace: 'nowrap' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: '8px' }}>
          <button type="button" onClick={onEdit} aria-label={`Edit vehicle ${short}`} style={textButton}>
            Edit vehicle
          </button>
          {off ? (
            <button type="button" onClick={onSwitchOn} aria-label={`Switch on ${short}`} style={textButton}>
              Switch on
            </button>
          ) : (
            <button type="button" onClick={onSwitchOff} aria-label={`Switch off ${short}`} style={textButton}>
              Switch off
            </button>
          )}
        </div>
      </td>
    </tr>
  )
}

const labelText: React.CSSProperties = {
  fontFamily: 'var(--font-montserrat)',
  fontSize: 'var(--admin-fs-label)',
  fontWeight: 'var(--admin-fw-strong)',
  lineHeight: 1.5,
}

const headStyle: React.CSSProperties = {
  padding: '0 16px',
  textAlign: 'left',
  ...labelText,
  textTransform: 'uppercase',
  letterSpacing: '0.3em',
  color: 'var(--admin-text-muted)',
}

const cellStyle: React.CSSProperties = {
  padding: '0 16px',
  height: '48px',
  textAlign: 'left',
  verticalAlign: 'middle',
  ...bodyText,
  color: 'var(--admin-text)',
  overflowWrap: 'anywhere',
}

const emptyCellStyle: React.CSSProperties = {
  padding: '48px 32px',
  textAlign: 'center',
  ...bodyText,
  color: 'var(--admin-text-muted)',
}

const textButton: React.CSSProperties = {
  minHeight: '44px',
  padding: '0 8px',
  background: 'transparent',
  border: 'none',
  color: 'var(--admin-text)',
  cursor: 'pointer',
  ...bodyText,
}
