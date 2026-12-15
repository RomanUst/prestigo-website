'use client'

import React, { useEffect, useRef, useState } from 'react'
import { inputBaseStyle, labelStyle, errorStyle, focusRingHandlers } from '@/components/admin/adminFieldStyles'
import { VEHICLE_CLASS_LABELS } from '@/lib/panel-dto'
import {
  GNET_TYPE_RE,
  GNET_VEHICLE_CLASSES,
  MAPPING_NOTE_MAX,
  NO_CRLF,
  type GnetVehicleClass,
  type GnetVehicleTypeRow,
} from '@/lib/gnet-admin-schemas'

// Phase 95-10 (MAP-01, D-06, D-07, D-08): add / edit form for a GNet type mapping, rendered inside <Modal>
// by GnetVehicleTypesPanel. Client-side validation is UX only: the server schemas of plan 95-04 stay authoritative.
// Admin copy is English literals; no colour literals (admin-no-hardcoded-colors guard).

const TYPES_API = '/api/admin/gnet/vehicle-types'

const SAVE_ERROR = 'Could not save the mapping. Check your connection and try again.'
const DUPLICATE_ERROR = 'This GNet type is already mapped. Edit the existing row instead.'
const TYPE_ERROR = 'Use capital letters, digits and underscores only, up to 50 characters.'
const CLASS_ERROR = 'Choose a dispatched class.'
const NOTE_ERROR = `Use up to ${MAPPING_NOTE_MAX} characters on one line.`
const TYPE_HELPER = 'As GNet sends it, for example SUV_LUX. Capital letters, digits and underscores only.'
const EXACT_HELPER = 'The dispatched class is what the partner asked for.'
const SUBSTITUTION_HELPER = 'The partner asked for a different kind of vehicle. Bookings show a Substitution chip.'

export type VehicleTypeFormMode = 'add' | 'edit'

export interface VehicleTypeFormValues {
  gnetType: string
  vehicleClass: GnetVehicleClass | ''
  isExact: boolean
  note: string
}

export type VehicleTypeFormErrors = Partial<Record<'gnetType' | 'vehicleClass' | 'note', string>>

/** Mirrors the server schema (GNET_TYPE_RE, the class enum, one-line note up to 200). The type is the key: not checked in edit mode. */
export function validateVehicleTypeFields(
  values: VehicleTypeFormValues,
  mode: VehicleTypeFormMode,
): VehicleTypeFormErrors {
  const errors: VehicleTypeFormErrors = {}
  if (mode === 'add' && !GNET_TYPE_RE.test(values.gnetType.trim())) errors.gnetType = TYPE_ERROR
  if (!values.vehicleClass || !(GNET_VEHICLE_CLASSES as readonly string[]).includes(values.vehicleClass)) {
    errors.vehicleClass = CLASS_ERROR
  }
  const note = values.note.trim()
  if (note.length > MAPPING_NOTE_MAX || !NO_CRLF.test(note)) errors.note = NOTE_ERROR
  return errors
}

interface GnetVehicleTypeFormProps {
  /** Present in edit mode, absent when adding. */
  mapping?: GnetVehicleTypeRow | null
  onSaved: (row: GnetVehicleTypeRow) => void
  onClose: () => void
}

export default function GnetVehicleTypeForm({ mapping, onSaved, onClose }: GnetVehicleTypeFormProps) {
  const mode: VehicleTypeFormMode = mapping ? 'edit' : 'add'
  const [values, setValues] = useState<VehicleTypeFormValues>({
    gnetType: mapping?.gnet_type ?? '',
    vehicleClass: mapping?.vehicle_class ?? '',
    // A new row is a substitution until the operator says it is exact.
    isExact: mapping ? mapping.is_exact : false,
    note: mapping?.note ?? '',
  })
  // Validation copy appears only after a submit attempt.
  const [errors, setErrors] = useState<VehicleTypeFormErrors>({})
  const [duplicate, setDuplicate] = useState(false)
  const [saveError, setSaveError] = useState(false)
  const [saving, setSaving] = useState(false)
  const submittingRef = useRef(false)
  const typeRef = useRef<HTMLInputElement>(null)
  const classRef = useRef<HTMLSelectElement>(null)

  useEffect(() => {
    // The first editable field: the type when adding, the class when editing.
    ;(mode === 'add' ? typeRef : classRef).current?.focus()
  }, [mode])

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (submittingRef.current) return
    setSaveError(false)
    setDuplicate(false)

    const found = validateVehicleTypeFields(values, mode)
    setErrors(found)
    if (Object.keys(found).length > 0) return

    submittingRef.current = true
    setSaving(true)
    try {
      const note = values.note.trim() || null
      let res: Response
      if (mapping) {
        // Edit: the type is the key and never goes in the body.
        res = await fetch(`${TYPES_API}/${encodeURIComponent(mapping.gnet_type)}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ vehicle_class: values.vehicleClass, is_exact: values.isExact, note }),
        })
      } else {
        res = await fetch(TYPES_API, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            gnet_type: values.gnetType.trim(),
            vehicle_class: values.vehicleClass,
            is_exact: values.isExact,
            note,
          }),
        })
      }

      if (res.status === 409) {
        setDuplicate(true)
        return
      }
      if (!res.ok) {
        setSaveError(true)
        return
      }
      const json = (await res.json()) as { vehicleType?: GnetVehicleTypeRow }
      if (!json.vehicleType) {
        setSaveError(true)
        return
      }
      onSaved(json.vehicleType)
      onClose()
    } catch {
      setSaveError(true)
    } finally {
      submittingRef.current = false
      setSaving(false)
    }
  }

  const typeError = duplicate ? DUPLICATE_ERROR : errors.gnetType

  return (
    <form onSubmit={handleSubmit} noValidate>
      <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
        <div>
          <label htmlFor="gnet-vt-type" style={labelStyle}>
            GNet type
          </label>
          <input
            ref={typeRef}
            id="gnet-vt-type"
            type="text"
            value={values.gnetType}
            onChange={(e) => {
              setValues((prev) => ({ ...prev, gnetType: e.target.value.toUpperCase() }))
              setDuplicate(false)
            }}
            maxLength={50}
            autoCapitalize="characters"
            autoComplete="off"
            spellCheck={false}
            readOnly={mode === 'edit'}
            aria-readonly={mode === 'edit' ? true : undefined}
            aria-invalid={typeError ? true : undefined}
            aria-describedby={typeError ? 'gnet-vt-type-error gnet-vt-type-help' : 'gnet-vt-type-help'}
            style={{
              ...inputBaseStyle,
              fontWeight: 400,
              fontFamily: 'monospace',
              ...(mode === 'edit' ? { backgroundColor: 'var(--admin-hover)' } : null),
            }}
            {...focusRingHandlers}
          />
          <div id="gnet-vt-type-help" style={helperStyle}>
            {TYPE_HELPER}
          </div>
          {typeError && (
            <div id="gnet-vt-type-error" style={errorStyle}>
              {typeError}
            </div>
          )}
        </div>

        <div>
          <label htmlFor="gnet-vt-class" style={labelStyle}>
            Dispatched class
          </label>
          <select
            ref={classRef}
            id="gnet-vt-class"
            value={values.vehicleClass}
            onChange={(e) =>
              setValues((prev) => ({ ...prev, vehicleClass: e.target.value as GnetVehicleClass | '' }))
            }
            aria-invalid={errors.vehicleClass ? true : undefined}
            aria-describedby={errors.vehicleClass ? 'gnet-vt-class-error' : undefined}
            style={{ ...inputBaseStyle, fontWeight: 400 }}
            onFocus={(e) => {
              e.currentTarget.style.outline = '2px solid var(--admin-focus)'
              e.currentTarget.style.outlineOffset = '2px'
            }}
            onBlur={(e) => {
              e.currentTarget.style.outline = 'none'
            }}
          >
            <option value="" disabled>
              Choose a class
            </option>
            {GNET_VEHICLE_CLASSES.map((c) => (
              <option key={c} value={c}>
                {VEHICLE_CLASS_LABELS[c]}
              </option>
            ))}
          </select>
          {errors.vehicleClass && (
            <div id="gnet-vt-class-error" style={errorStyle}>
              {errors.vehicleClass}
            </div>
          )}
        </div>

        <fieldset style={{ border: 'none', margin: 0, padding: 0, minWidth: 0 }}>
          <legend style={{ ...labelStyle, padding: 0 }}>Match</legend>
          <MatchOption
            id="gnet-vt-match-exact"
            label="Exact match"
            helper={EXACT_HELPER}
            checked={values.isExact}
            onSelect={() => setValues((prev) => ({ ...prev, isExact: true }))}
          />
          <MatchOption
            id="gnet-vt-match-substitution"
            label="Substitution"
            helper={SUBSTITUTION_HELPER}
            checked={!values.isExact}
            onSelect={() => setValues((prev) => ({ ...prev, isExact: false }))}
          />
        </fieldset>

        <div>
          <label htmlFor="gnet-vt-note" style={labelStyle}>
            Note
          </label>
          <input
            id="gnet-vt-note"
            type="text"
            value={values.note}
            onChange={(e) => setValues((prev) => ({ ...prev, note: e.target.value }))}
            maxLength={MAPPING_NOTE_MAX}
            autoComplete="off"
            aria-invalid={errors.note ? true : undefined}
            aria-describedby={errors.note ? 'gnet-vt-note-error' : undefined}
            style={{ ...inputBaseStyle, fontWeight: 400 }}
            {...focusRingHandlers}
          />
          {errors.note && (
            <div id="gnet-vt-note-error" style={errorStyle}>
              {errors.note}
            </div>
          )}
        </div>

        {saveError && (
          <div role="alert" style={{ ...errorStyle, marginTop: 0 }}>
            {SAVE_ERROR}
          </div>
        )}
      </div>

      {/* The action row is the form's last child: the sticky rule in admin-theme.css keeps it visible. */}
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', paddingTop: '16px' }}>
        <button type="button" onClick={onClose} style={secondaryButton}>
          Cancel
        </button>
        <button
          type="submit"
          disabled={saving}
          style={{ ...primaryButton, opacity: saving ? 0.6 : 1, cursor: saving ? 'default' : 'pointer' }}
        >
          {saving ? 'Saving...' : mode === 'add' ? 'Add mapping' : 'Save changes'}
        </button>
      </div>
    </form>
  )
}

function MatchOption({
  id,
  label,
  helper,
  checked,
  onSelect,
}: {
  id: string
  label: string
  helper: string
  checked: boolean
  onSelect: () => void
}) {
  return (
    <div style={{ display: 'flex', alignItems: 'flex-start', gap: '8px', marginTop: '8px' }}>
      <input
        type="radio"
        id={id}
        name="gnet-vt-match"
        checked={checked}
        onChange={onSelect}
        aria-describedby={`${id}-help`}
        style={{ accentColor: 'var(--admin-accent)', width: '20px', height: '20px', margin: '12px 0 0', flexShrink: 0 }}
      />
      <div style={{ minHeight: '44px', display: 'flex', flexDirection: 'column', justifyContent: 'center' }}>
        <label htmlFor={id} style={optionLabelStyle}>
          {label}
        </label>
        <div id={`${id}-help`} style={{ ...helperStyle, marginTop: 0 }}>
          {helper}
        </div>
      </div>
    </div>
  )
}

const optionLabelStyle: React.CSSProperties = {
  fontFamily: 'var(--font-montserrat)',
  fontSize: 'var(--admin-fs-body)',
  fontWeight: 'var(--admin-fw-strong)',
  color: 'var(--admin-text)',
  lineHeight: 1.5,
  cursor: 'pointer',
}

const helperStyle: React.CSSProperties = {
  fontFamily: 'var(--font-montserrat)',
  fontSize: 'var(--admin-fs-label)',
  fontWeight: 400,
  color: 'var(--admin-text-muted)',
  marginTop: '4px',
}

const buttonBase: React.CSSProperties = {
  minHeight: '44px',
  padding: '0 24px',
  borderRadius: 'var(--admin-radius-md)',
  fontFamily: 'var(--font-montserrat)',
  fontSize: 'var(--admin-fs-body)',
  lineHeight: 1.5,
}

const primaryButton: React.CSSProperties = {
  ...buttonBase,
  background: 'var(--admin-accent)',
  color: 'var(--admin-on-accent)',
  border: 'none',
  fontWeight: 'var(--admin-fw-strong)',
}

const secondaryButton: React.CSSProperties = {
  ...buttonBase,
  background: 'transparent',
  color: 'var(--admin-text)',
  border: '1px solid var(--admin-border)',
  fontWeight: 400,
  cursor: 'pointer',
}
