'use client'
import { useEffect, useState } from 'react'
import { Pencil, Trash2 } from 'lucide-react'
import { legacyVehicleText, type Driver } from './DriverForm'
import { vehicleShortLabel } from '@/lib/fleet'
import { DriverCabinetCell } from './DriverCabinetCell'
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
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null)
  const [deleteError, setDeleteError] = useState<Record<string, string>>({})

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

  function handleDeleteClick(id: string) {
    setConfirmDeleteId(id)
    setDeleteError(prev => {
      const next = { ...prev }
      delete next[id]
      return next
    })
    setTimeout(() => {
      setConfirmDeleteId(prev => (prev === id ? null : prev))
    }, 3000)
  }

  async function handleDeleteConfirm(id: string) {
    try {
      const res = await fetch(`/api/admin/drivers/${id}`, { method: 'DELETE' })
      if (res.ok) {
        setConfirmDeleteId(null)
        setDeleteError(prev => {
          const next = { ...prev }
          delete next[id]
          return next
        })
        onDeleted(id)
      } else {
        const json = await res.json()
        if (res.status === 409) {
          setDeleteError(prev => ({
            ...prev,
            [id]: json.error ?? 'Cannot delete — driver has an active assignment.',
          }))
        } else {
          setDeleteError(prev => ({
            ...prev,
            [id]: 'Something went wrong. Please try again.',
          }))
        }
      }
    } catch {
      setDeleteError(prev => ({
        ...prev,
        [id]: 'Something went wrong. Please try again.',
      }))
    }
  }

  function handleDeleteCancel(id: string) {
    setConfirmDeleteId(null)
    setDeleteError(prev => {
      const next = { ...prev }
      delete next[id]
      return next
    })
  }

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

                      {/* Delete button / confirm area */}
                      {confirmDeleteId === driver.id ? (
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                          <button
                            onClick={() => handleDeleteConfirm(driver.id)}
                            style={{
                              background: 'none',
                              border: 'none',
                              cursor: 'pointer',
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              minWidth: '44px',
                              minHeight: '44px',
                              padding: '0 8px',
                              fontFamily: 'var(--font-montserrat)',
                              fontSize: '11px',
                              fontWeight: 400,
                              letterSpacing: '0.08em',
                              textTransform: 'uppercase',
                              color: 'var(--status-danger-fg)',
                            }}
                          >
                            Confirm?
                          </button>
                          <button
                            onClick={() => handleDeleteCancel(driver.id)}
                            style={{
                              background: 'none',
                              border: 'none',
                              cursor: 'pointer',
                              fontFamily: 'var(--font-montserrat)',
                              fontSize: '11px',
                              fontWeight: 300,
                              color: 'var(--admin-text-muted)',
                              minHeight: '44px',
                              padding: '0 4px',
                            }}
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <button
                          onClick={() => handleDeleteClick(driver.id)}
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
                      )}
                    </div>

                    {/* Inline 409 / error message */}
                    {deleteError[driver.id] && (
                      <div
                        style={{
                          fontFamily: 'var(--font-montserrat)',
                          fontSize: '11px',
                          fontWeight: 400,
                          color: 'var(--status-danger-fg)',
                          padding: '0 8px',
                          maxWidth: '240px',
                        }}
                      >
                        {deleteError[driver.id]}
                      </div>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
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
