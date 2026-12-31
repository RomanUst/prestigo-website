'use client'
import { useEffect, useRef, useState } from 'react'
import { Pencil, Trash2 } from 'lucide-react'
import { legacyVehicleText, type Driver } from './DriverForm'
import { vehicleShortLabel } from '@/lib/fleet'
import { DriverCabinetCell } from './DriverCabinetCell'
import { Modal } from './Modal'
import { BadgeShell } from './StatusBadge'
import { TEST_DRIVER_LABEL } from '@/lib/gnet-test-flag'

type DriversTableProps = {
  drivers: Driver[]
  onEdit: (driver: Driver) => void
  onDeleted: (id: string) => void
  onDriverChanged: (id: string, patch: Partial<Driver>) => void
}

const thStyle: React.CSSProperties = {
  fontFamily: 'var(--font-montserrat)',
  fontSize: '11px',
  fontWeight: 400,
  letterSpacing: '0.3em',
  textTransform: 'uppercase',
  color: 'var(--admin-text-muted)',
  padding: '10px 12px',
  textAlign: 'left',
}

const cellStyle: React.CSSProperties = {
  fontFamily: 'var(--font-montserrat)',
  fontSize: '13px',
  fontWeight: 300,
  color: 'var(--admin-text)',
  padding: '10px 12px',
  letterSpacing: '0.03em',
  borderBottom: '1px solid var(--admin-border)',
}

export function DriversTable({ drivers, onEdit, onDeleted, onDriverChanged }: DriversTableProps) {
  // Phase 98 (D-01, D-04): vehicle id -> short label, from the fleet. A failed read leaves the map empty, so the column
  // falls back to the muted dash or the old note instead of breaking the table.
  const [vehicleLabels, setVehicleLabels] = useState<Record<string, string>>({})
  const [deleting, setDeleting] = useState<Driver | null>(null)

  useEffect(() => {
    let cancelled = false
    async function loadFleet() {
      try {
        const res = await fetch('/api/admin/fleet')
        if (!res.ok) return
        const json = (await res.json()) as { vehicles?: Array<{ id: string; model: string; plate: string }> }
        if (cancelled || !Array.isArray(json.vehicles)) return
        setVehicleLabels(Object.fromEntries(json.vehicles.map(v => [v.id, vehicleShortLabel(v)])))
      } catch {
        // Keep the empty map.
      }
    }
    void loadFleet()
    return () => {
      cancelled = true
    }
  }, [])

  if (drivers.length === 0) {
    return (
      <div
        style={{
          textAlign: 'center',
          padding: '48px 24px',
          border: '1px solid var(--admin-border)',
          borderRadius: '8px',
          backgroundColor: 'var(--admin-surface)',
        }}
      >
        <div
          style={{
            fontFamily: 'var(--font-montserrat)',
            fontSize: '13px',
            fontWeight: 300,
            color: 'var(--admin-text)',
            marginBottom: '8px',
          }}
        >
          No drivers yet.
        </div>
        <div
          style={{
            fontFamily: 'var(--font-montserrat)',
            fontSize: '13px',
            fontWeight: 300,
            color: 'var(--admin-text-muted)',
          }}
        >
          Add your first driver to start assigning them to bookings.
        </div>
      </div>
    )
  }

  return (
    <div
      style={{
        backgroundColor: 'var(--admin-surface)',
        border: '1px solid var(--admin-border)',
        borderRadius: '8px',
        overflow: 'hidden',
      }}
    >
      <div style={{ overflowX: 'auto' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse' }}>
          <thead>
            <tr style={{ borderBottom: '1px solid var(--admin-border)' }}>
              <th style={thStyle}>Name</th>
              <th style={thStyle}>Email</th>
              <th style={thStyle}>Phone</th>
              <th style={thStyle}>Default vehicle</th>
              <th style={thStyle}>Cabinet</th>
              <th style={thStyle}>Actions</th>
            </tr>
          </thead>
          <tbody>
            {drivers.map(driver => (
              <tr key={driver.id}>
                <td style={cellStyle}>
                  <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px' }}>
                    <span>{driver.name}</span>
                    {/* Phase 100 (D-08): a row without the field is not a test driver */}
                    {driver.is_test === true && (
                      <span data-testid={`driver-test-${driver.id}`} style={{ display: 'inline-flex', maxWidth: '100%' }}>
                        <BadgeShell family="neutral" label={TEST_DRIVER_LABEL} />
                      </span>
                    )}
                    {/* Phase 105 (plan 105-13): asked in the driver app; nothing is deleted until the office acts */}
                    {driver.deletion_requested_at && (
                      <span data-testid={`driver-deletion-${driver.id}`} style={{ display: 'inline-flex', maxWidth: '100%' }}>
                        <BadgeShell family="danger" label={`Asked to delete account, ${pragueDay(driver.deletion_requested_at)}`} />
                      </span>
                    )}
                  </div>
                </td>
                <td style={cellStyle}>{driver.email}</td>
                <td style={cellStyle}>
                  {driver.phone || (
                    <span style={{ color: 'var(--admin-text-muted)' }}>—</span>
                  )}
                </td>
                <td style={{ ...cellStyle, overflowWrap: 'anywhere' }}>
                  <DefaultVehicleCell driver={driver} labels={vehicleLabels} />
                </td>
                <td style={{ ...cellStyle, minWidth: '160px' }}>
                  <DriverCabinetCell
                    driver={driver}
                    onChanged={patch => onDriverChanged(driver.id, patch)}
                  />
                </td>
                <td style={{ ...cellStyle, padding: '0 4px' }}>
                  <div style={{ display: 'flex', alignItems: 'flex-start', flexDirection: 'column', gap: '4px' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                      {/* Edit button */}
                      <button
                        onClick={() => onEdit(driver)}
                        aria-label="Edit driver"
                        style={{
                          background: 'none',
                          border: 'none',
                          cursor: 'pointer',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          minWidth: '44px',
                          minHeight: '44px',
                          padding: '0',
                          color: 'var(--admin-text-muted)',
                          transition: 'color 150ms ease',
                        }}
                        onMouseEnter={e => { (e.currentTarget as HTMLButtonElement).style.color = 'var(--admin-text)' }}
                        onMouseLeave={e => { (e.currentTarget as HTMLButtonElement).style.color = 'var(--admin-text-muted)' }}
                      >
                        <Pencil size={16} />
                      </button>

                      <button
                        onClick={() => setDeleting(driver)}
                        aria-label="Delete driver"
                        style={{
                          background: 'none',
                          border: 'none',
                          cursor: 'pointer',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          minWidth: '44px',
                          minHeight: '44px',
                          padding: '0',
                          color: 'var(--admin-text-muted)',
                          transition: 'color 150ms ease',
                        }}
                        onMouseEnter={e => { (e.currentTarget as HTMLButtonElement).style.color = 'var(--status-danger-fg)' }}
                        onMouseLeave={e => { (e.currentTarget as HTMLButtonElement).style.color = 'var(--admin-text-muted)' }}
                      >
                        <Trash2 size={16} />
                      </button>
                    </div>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {deleting && (
        <DeleteDriverDialog
          driver={deleting}
          onClose={() => setDeleting(null)}
          onDeleted={() => {
            setDeleting(null)
            onDeleted(deleting.id)
          }}
        />
      )}
    </div>
  )
}

const dialogText: React.CSSProperties = {
  fontFamily: 'var(--font-montserrat)',
  fontSize: 'var(--admin-fs-body)',
  fontWeight: 400,
  margin: '0 0 16px',
}

const dialogButton: React.CSSProperties = {
  borderRadius: 'var(--admin-radius-sm)',
  fontFamily: 'var(--font-montserrat)',
  fontSize: 'var(--admin-fs-body)',
  fontWeight: 'var(--admin-fw-strong)',
  padding: '8px 24px',
  minHeight: '44px',
}

/** Migration 128: the person is deleted, the finished rides stay. It can not be undone, so it is asked in full. */
function DeleteDriverDialog({ driver, onClose, onDeleted }: { driver: Driver; onClose: () => void; onDeleted: () => void }) {
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const keepRef = useRef<HTMLButtonElement>(null)

  useEffect(() => keepRef.current?.focus(), [])

  async function confirm() {
    setSaving(true)
    setError(null)
    try {
      const res = await fetch(`/api/admin/drivers/${driver.id}`, { method: 'DELETE' })
      // 404: somebody else deleted the driver already.
      if (res.ok || res.status === 404) return onDeleted()
      const json = (await res.json().catch(() => null)) as { error?: string } | null
      setError(res.status === 409 && json?.error ? json.error : 'Could not delete the driver. Try again.')
    } catch {
      setError('Could not delete the driver. Try again.')
    }
    setSaving(false)
  }

  const cursor = saving ? 'not-allowed' : 'pointer'
  const opacity = saving ? 0.7 : 1
  return (
    <Modal isOpen onClose={() => { if (!saving) onClose() }} title="Delete driver">
      <p style={{ ...dialogText, color: 'var(--admin-text)' }}>
        {`The name, email, phone and access of ${driver.name} are deleted for good. Finished rides stay in the records and show "Deleted driver". This can not be undone.`}
      </p>
      {error && (
        <div role="alert" style={{ ...dialogText, color: 'var(--status-danger-fg)', overflowWrap: 'anywhere' }}>
          {error}
        </div>
      )}
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '12px', flexWrap: 'wrap' }}>
        <button
          ref={keepRef}
          type="button"
          onClick={onClose}
          disabled={saving}
          style={{ ...dialogButton, background: 'transparent', border: '1px solid var(--admin-border-strong)', color: 'var(--admin-text)', cursor, opacity }}
        >
          Keep driver
        </button>
        <button
          type="button"
          onClick={confirm}
          disabled={saving}
          style={{ ...dialogButton, background: 'var(--admin-danger-solid)', border: 'none', color: 'var(--admin-on-danger)', cursor, opacity }}
        >
          {saving ? 'Deleting…' : 'Delete driver'}
        </button>
      </div>
    </Modal>
  )
}

function pragueDay(iso: string): string {
  return new Date(iso).toLocaleDateString('en-GB', { timeZone: 'Europe/Prague', day: 'numeric', month: 'short', year: 'numeric' })
}

/** D-04: the default vehicle's short label; with no default a muted dash, or the old note when one is still on the card. */
function DefaultVehicleCell({ driver, labels }: { driver: Driver; labels: Record<string, string> }) {
  const label = driver.default_vehicle_id ? labels[driver.default_vehicle_id] : undefined
  if (label) return <>{label}</>
  const old = legacyVehicleText(driver)
  return <span style={{ color: 'var(--admin-text-muted)' }}>{old ? `Old: ${old}` : '-'}</span>
}
