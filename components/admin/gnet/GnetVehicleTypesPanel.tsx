'use client'

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Pencil, RefreshCw, Trash2 } from 'lucide-react'
import { Modal } from '@/components/admin/Modal'
import { BadgeShell } from '@/components/admin/StatusBadge'
import GnetVehicleTypeForm from '@/components/admin/gnet/GnetVehicleTypeForm'
import GnetRemoveMappingDialog from '@/components/admin/gnet/GnetRemoveMappingDialog'
import { VEHICLE_CLASS_LABELS } from '@/lib/panel-dto'
import type { GnetVehicleTypeRow } from '@/lib/gnet-admin-schemas'

// Phase 95-10 (MAP-01, D-06, D-07, D-08): the Vehicle types tab of the admin "GNet" section.
// Admin copy is English literals (the admin is not localised). Colours come from --admin-* / --status-* tokens only.

const TYPES_API = '/api/admin/gnet/vehicle-types'
const DASH = '-'

const COLUMNS = ['GNet type', 'Dispatched class', 'Match', 'Note', 'Actions'] as const

const HELPER =
  'Maps the vehicle type GNet asks for to the class we dispatch. A type that is not listed is refused with a reason.'
const EMPTY_HEADING = 'No vehicle types mapped'
const EMPTY_BODY = 'Every reservation is refused until a GNet type is mapped. Add the first mapping.'
const LOAD_ERROR = 'Could not load vehicle types. Refresh to retry.'

/** Which modal is open: adding a new mapping, or editing one row. */
type FormState = { mode: 'add' } | { mode: 'edit'; mapping: GnetVehicleTypeRow } | null

/** Alphabetical by GNet type (the API already does this; local inserts and edits re-sort here). */
export function sortVehicleTypes(rows: GnetVehicleTypeRow[]): GnetVehicleTypeRow[] {
  return [...rows].sort((a, b) => (a.gnet_type < b.gnet_type ? -1 : a.gnet_type > b.gnet_type ? 1 : 0))
}

export default function GnetVehicleTypesPanel() {
  const [types, setTypes] = useState<GnetVehicleTypeRow[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState(false)
  const [hovered, setHovered] = useState<string | null>(null)
  const [form, setForm] = useState<FormState>(null)
  const [removing, setRemoving] = useState<string | null>(null)
  const [focusAdd, setFocusAdd] = useState(false)
  const addButton = useRef<HTMLButtonElement>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setLoadError(false)
    try {
      const res = await fetch(TYPES_API)
      if (!res.ok) throw new Error(`status ${res.status}`)
      const json = (await res.json()) as { vehicleTypes?: GnetVehicleTypeRow[] }
      setTypes(Array.isArray(json.vehicleTypes) ? json.vehicleTypes : [])
    } catch {
      setLoadError(true)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const rows = useMemo(() => sortVehicleTypes(types), [types])

  // Insert or replace a row locally after a save: no refetch.
  const handleSaved = useCallback((saved: GnetVehicleTypeRow) => {
    setTypes((prev) =>
      prev.some((t) => t.gnet_type === saved.gnet_type)
        ? prev.map((t) => (t.gnet_type === saved.gnet_type ? saved : t))
        : [...prev, saved],
    )
  }, [])

  const closeForm = useCallback(() => setForm(null), [])
  const closeRemove = useCallback(() => setRemoving(null), [])

  // The row (and its trash button, the dialog's trigger) leaves without a refetch: focus goes to Add mapping.
  const handleRemoved = useCallback((gnetType: string) => {
    setTypes((prev) => prev.filter((t) => t.gnet_type !== gnetType))
    setRemoving(null)
    setFocusAdd(true)
  }, [])

  useEffect(() => {
    if (!focusAdd) return
    addButton.current?.focus()
    setFocusAdd(false)
  }, [focusAdd])

  return (
    <div>
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'flex-start',
          flexWrap: 'wrap',
          gap: '16px',
          marginBottom: '16px',
        }}
      >
        <p style={{ ...bodyText, color: 'var(--admin-text-muted)', maxWidth: '640px', margin: 0 }}>{HELPER}</p>
        <button type="button" ref={addButton} style={primaryButton} onClick={() => setForm({ mode: 'add' })}>
          Add mapping
        </button>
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
            Refresh vehicle types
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
        <table style={{ width: '100%', minWidth: '720px', borderCollapse: 'collapse' }}>
          <thead>
            <tr style={{ borderBottom: '1px solid var(--admin-border)', height: '48px' }}>
              {COLUMNS.map((c) => (
                <th key={c} scope="col" style={c === 'Actions' ? hiddenHeadStyle : headStyle}>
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
                  <div style={{ margin: '8px 0 0' }}>{EMPTY_BODY}</div>
                </td>
              </tr>
            ) : (
              rows.map((t) => (
                <VehicleTypeRow
                  key={t.gnet_type}
                  type={t}
                  hovered={hovered === t.gnet_type}
                  onHover={(on) => setHovered(on ? t.gnet_type : null)}
                  onEdit={() => setForm({ mode: 'edit', mapping: t })}
                  onRemove={() => setRemoving(t.gnet_type)}
                />
              ))
            )}
          </tbody>
        </table>
      </div>

      <Modal
        isOpen={form !== null}
        onClose={closeForm}
        title={form?.mode === 'edit' ? 'Edit mapping' : 'Add mapping'}
      >
        {form && (
          <GnetVehicleTypeForm
            key={form.mode === 'edit' ? form.mapping.gnet_type : 'add'}
            mapping={form.mode === 'edit' ? form.mapping : null}
            onSaved={handleSaved}
            onClose={closeForm}
          />
        )}
      </Modal>

      <GnetRemoveMappingDialog
        key={removing ?? 'none'}
        gnetType={removing}
        onRemoved={handleRemoved}
        onClose={closeRemove}
      />
    </div>
  )
}

function VehicleTypeRow({
  type,
  hovered,
  onHover,
  onEdit,
  onRemove,
}: {
  type: GnetVehicleTypeRow
  hovered: boolean
  onHover: (on: boolean) => void
  onEdit: () => void
  onRemove: () => void
}) {
  const [editHover, setEditHover] = useState(false)
  const [trashHover, setTrashHover] = useState(false)
  const note = type.note && type.note.trim() !== '' ? type.note : null
  return (
    <tr
      data-testid={`gnet-vehicle-type-row-${type.gnet_type}`}
      onMouseEnter={() => onHover(true)}
      onMouseLeave={() => onHover(false)}
      style={{
        background: hovered ? 'var(--admin-hover)' : 'var(--admin-surface)',
        borderBottom: '1px solid var(--admin-border)',
      }}
    >
      <td
        style={{
          ...cellStyle,
          ...truncate,
          fontFamily: 'monospace',
          fontWeight: 'var(--admin-fw-strong)',
        }}
        title={type.gnet_type}
      >
        {type.gnet_type}
      </td>
      <td style={cellStyle}>{VEHICLE_CLASS_LABELS[type.vehicle_class] ?? type.vehicle_class}</td>
      <td style={cellStyle}>
        {type.is_exact ? (
          <BadgeShell family="neutral" label="Exact" />
        ) : (
          <BadgeShell family="amber" label="Substitution" />
        )}
      </td>
      <td
        style={{ ...cellStyle, color: note ? 'var(--admin-text)' : 'var(--admin-text-muted)' }}
        title={note ?? undefined}
      >
        <span style={{ ...truncate, display: 'block' }} title={note ?? undefined}>
          {note ?? DASH}
        </span>
      </td>
      <td style={{ ...cellStyle, height: 'auto', minHeight: '48px' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: '8px' }}>
          <button
            type="button"
            onClick={onEdit}
            onMouseEnter={() => setEditHover(true)}
            onMouseLeave={() => setEditHover(false)}
            aria-label={`Edit mapping ${type.gnet_type}`}
            style={{ ...iconButton, color: editHover ? 'var(--admin-text)' : 'var(--admin-text-muted)' }}
          >
            <Pencil size={16} aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={onRemove}
            onMouseEnter={() => setTrashHover(true)}
            onMouseLeave={() => setTrashHover(false)}
            aria-label={`Remove mapping ${type.gnet_type}`}
            style={{ ...iconButton, color: trashHover ? 'var(--status-danger-fg)' : 'var(--admin-text-muted)' }}
          >
            <Trash2 size={16} aria-hidden="true" />
          </button>
        </div>
      </td>
    </tr>
  )
}

const bodyText: React.CSSProperties = {
  fontFamily: 'var(--font-montserrat)',
  fontSize: 'var(--admin-fs-body)',
  fontWeight: 400,
  lineHeight: 1.5,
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

// Visually hidden header for the actions column (still read by assistive technology).
const hiddenHeadStyle: React.CSSProperties = {
  position: 'absolute',
  width: '1px',
  height: '1px',
  padding: 0,
  margin: '-1px',
  overflow: 'hidden',
  clip: 'rect(0, 0, 0, 0)',
  whiteSpace: 'nowrap',
  border: 0,
}

const cellStyle: React.CSSProperties = {
  padding: '0 16px',
  height: '48px',
  textAlign: 'left',
  verticalAlign: 'middle',
  ...bodyText,
  color: 'var(--admin-text)',
}

const truncate: React.CSSProperties = {
  maxWidth: '280px',
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
}

const emptyCellStyle: React.CSSProperties = {
  padding: '48px 32px',
  textAlign: 'center',
  ...bodyText,
  color: 'var(--admin-text-muted)',
}

const iconButton: React.CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  width: '44px',
  height: '44px',
  background: 'transparent',
  border: 'none',
  cursor: 'pointer',
}

const primaryButton: React.CSSProperties = {
  minHeight: '44px',
  padding: '0 24px',
  background: 'var(--admin-accent)',
  color: 'var(--admin-on-accent)',
  border: 'none',
  borderRadius: 'var(--admin-radius-md)',
  cursor: 'pointer',
  ...bodyText,
  fontWeight: 'var(--admin-fw-strong)',
}

const secondaryButton: React.CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  gap: '8px',
  minHeight: '44px',
  padding: '0 16px',
  background: 'transparent',
  color: 'var(--admin-text)',
  border: '1px solid var(--admin-border)',
  borderRadius: 'var(--admin-radius-md)',
  cursor: 'pointer',
  ...bodyText,
}
