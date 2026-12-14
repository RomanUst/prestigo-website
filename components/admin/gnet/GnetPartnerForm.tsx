'use client'

import React, { useEffect, useRef, useState } from 'react'
import { inputBaseStyle, labelStyle, errorStyle, focusRingHandlers } from '@/components/admin/adminFieldStyles'
import { NO_CRLF, PARTNER_LIMITS, type GnetPartnerRow } from '@/lib/gnet-admin-schemas'

// Phase 95-09 (MAP-02, D-05): add / edit form for a GNet partner, rendered inside <Modal> by GnetPartnersPanel.
// Client-side validation is UX only (T-95-29): the server schemas of plan 95-04 stay authoritative.
// Admin copy is English literals; no colour literals (admin-no-hardcoded-colors guard).

const PARTNERS_API = '/api/admin/gnet/partners'

const SAVE_ERROR = 'Could not save the partner. Check your connection and try again.'
const DUPLICATE_ERROR = 'A partner with this account number already exists.'
const ACCOUNT_HELPER_ADD =
  'Exactly as GNet sends it in account.accountNumber. The next reservation with this number lands on this partner.'
const ACCOUNT_HELPER_EDIT = 'The account number cannot be changed after the partner is created.'

export type PartnerFormMode = 'add' | 'edit'

export interface PartnerFormValues {
  accountNumber: string
  name: string
  contactName: string
  contactEmail: string
  contactPhone: string
  note: string
}

export type PartnerFormErrors = Partial<Record<keyof PartnerFormValues, string>>

// Same shape check as DriverForm; the server's zod .email() is the real gate.
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

function lineProblem(value: string, max: number): boolean {
  return value.length > max || !NO_CRLF.test(value)
}

/** Mirrors the server limits (PARTNER_LIMITS, NO_CRLF). The account number is a lookup key: not checked in edit mode. */
export function validatePartnerFields(values: PartnerFormValues, mode: PartnerFormMode): PartnerFormErrors {
  const errors: PartnerFormErrors = {}
  const account = values.accountNumber.trim()
  const name = values.name.trim()
  const contactName = values.contactName.trim()
  const email = values.contactEmail.trim()
  const phone = values.contactPhone.trim()
  const note = values.note.trim()

  if (mode === 'add') {
    if (!account) errors.accountNumber = 'Account number is required.'
    else if (lineProblem(account, PARTNER_LIMITS.accountNumber)) {
      errors.accountNumber = `Use up to ${PARTNER_LIMITS.accountNumber} characters on one line.`
    }
  }
  if (!name) errors.name = 'Name is required.'
  else if (lineProblem(name, PARTNER_LIMITS.name)) errors.name = `Use up to ${PARTNER_LIMITS.name} characters on one line.`
  if (contactName && lineProblem(contactName, PARTNER_LIMITS.contactName)) {
    errors.contactName = `Use up to ${PARTNER_LIMITS.contactName} characters on one line.`
  }
  if (email && (!EMAIL_RE.test(email) || lineProblem(email, PARTNER_LIMITS.contactEmail))) {
    errors.contactEmail = 'Enter a valid email address.'
  }
  if (phone && lineProblem(phone, PARTNER_LIMITS.contactPhone)) {
    errors.contactPhone = `Use up to ${PARTNER_LIMITS.contactPhone} characters on one line.`
  }
  if (note.length > PARTNER_LIMITS.note) errors.note = `Use up to ${PARTNER_LIMITS.note} characters.`
  return errors
}

interface GnetPartnerFormProps {
  /** Present in edit mode, absent when adding. */
  partner?: GnetPartnerRow | null
  onSaved: (partner: GnetPartnerRow) => void
  onClose: () => void
}

export default function GnetPartnerForm({ partner, onSaved, onClose }: GnetPartnerFormProps) {
  const mode: PartnerFormMode = partner ? 'edit' : 'add'
  const [values, setValues] = useState<PartnerFormValues>({
    accountNumber: partner ? (partner.account_number ?? '-') : '',
    name: partner?.name ?? '',
    contactName: partner?.contact_name ?? '',
    contactEmail: partner?.contact_email ?? '',
    contactPhone: partner?.contact_phone ?? '',
    note: partner?.note ?? '',
  })
  // Validation copy appears only after a submit attempt.
  const [errors, setErrors] = useState<PartnerFormErrors>({})
  const [duplicate, setDuplicate] = useState(false)
  const [saveError, setSaveError] = useState(false)
  const [saving, setSaving] = useState(false)
  const submittingRef = useRef(false)
  const accountRef = useRef<HTMLInputElement>(null)
  const nameRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    // The first editable field: the account number when adding, the name when editing.
    ;(mode === 'add' ? accountRef : nameRef).current?.focus()
  }, [mode])

  function set<K extends keyof PartnerFormValues>(key: K, value: PartnerFormValues[K]) {
    setValues((prev) => ({ ...prev, [key]: value }))
    if (key === 'accountNumber') setDuplicate(false)
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (submittingRef.current) return
    setSaveError(false)
    setDuplicate(false)

    const found = validatePartnerFields(values, mode)
    setErrors(found)
    if (Object.keys(found).length > 0) return

    submittingRef.current = true
    setSaving(true)
    try {
      const trimmed = {
        name: values.name.trim(),
        contact_name: values.contactName.trim(),
        contact_email: values.contactEmail.trim(),
        contact_phone: values.contactPhone.trim(),
        note: values.note.trim(),
      }
      let res: Response
      if (partner) {
        // Edit: empty optional fields clear the stored value (NULL).
        res = await fetch(`${PARTNERS_API}/${partner.id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: trimmed.name,
            contact_name: trimmed.contact_name || null,
            contact_email: trimmed.contact_email || null,
            contact_phone: trimmed.contact_phone || null,
            note: trimmed.note || null,
          }),
        })
      } else {
        const body: Record<string, string> = { account_number: values.accountNumber.trim(), name: trimmed.name }
        if (trimmed.contact_name) body.contact_name = trimmed.contact_name
        if (trimmed.contact_email) body.contact_email = trimmed.contact_email
        if (trimmed.contact_phone) body.contact_phone = trimmed.contact_phone
        if (trimmed.note) body.note = trimmed.note
        res = await fetch(PARTNERS_API, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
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
      const json = (await res.json()) as { partner?: GnetPartnerRow }
      if (!json.partner) {
        setSaveError(true)
        return
      }
      onSaved(json.partner)
      onClose()
    } catch {
      setSaveError(true)
    } finally {
      submittingRef.current = false
      setSaving(false)
    }
  }

  const accountError = duplicate ? DUPLICATE_ERROR : errors.accountNumber
  const accountHelper = mode === 'add' ? ACCOUNT_HELPER_ADD : ACCOUNT_HELPER_EDIT

  return (
    <form onSubmit={handleSubmit} noValidate>
      <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
        <div>
          <label htmlFor="gnet-partner-account" style={labelStyle}>
            Account number
          </label>
          <input
            ref={accountRef}
            id="gnet-partner-account"
            type="text"
            value={values.accountNumber}
            onChange={(e) => set('accountNumber', e.target.value)}
            maxLength={PARTNER_LIMITS.accountNumber}
            readOnly={mode === 'edit'}
            aria-readonly={mode === 'edit' ? true : undefined}
            aria-invalid={accountError ? true : undefined}
            aria-describedby={
              accountError ? 'gnet-partner-account-error gnet-partner-account-help' : 'gnet-partner-account-help'
            }
            autoComplete="off"
            style={{
              ...inputBaseStyle,
              fontWeight: 400,
              fontFamily: 'monospace',
              ...(mode === 'edit' ? { backgroundColor: 'var(--admin-hover)' } : null),
            }}
            {...focusRingHandlers}
          />
          <div id="gnet-partner-account-help" style={helperStyle}>
            {accountHelper}
          </div>
          {accountError && (
            <div id="gnet-partner-account-error" style={errorStyle}>
              {accountError}
            </div>
          )}
        </div>

        <TextField
          id="gnet-partner-name"
          label="Name"
          value={values.name}
          onChange={(v) => set('name', v)}
          max={PARTNER_LIMITS.name}
          error={errors.name}
          inputRef={nameRef}
        />
        <TextField
          id="gnet-partner-contact-name"
          label="Contact name"
          value={values.contactName}
          onChange={(v) => set('contactName', v)}
          max={PARTNER_LIMITS.contactName}
          error={errors.contactName}
        />
        <TextField
          id="gnet-partner-contact-email"
          label="Contact email"
          type="email"
          value={values.contactEmail}
          onChange={(v) => set('contactEmail', v)}
          max={PARTNER_LIMITS.contactEmail}
          error={errors.contactEmail}
        />
        <TextField
          id="gnet-partner-contact-phone"
          label="Contact phone"
          type="tel"
          value={values.contactPhone}
          onChange={(v) => set('contactPhone', v)}
          max={PARTNER_LIMITS.contactPhone}
          error={errors.contactPhone}
        />

        <div>
          <label htmlFor="gnet-partner-note" style={labelStyle}>
            Note
          </label>
          <textarea
            id="gnet-partner-note"
            rows={3}
            value={values.note}
            onChange={(e) => set('note', e.target.value)}
            maxLength={PARTNER_LIMITS.note}
            aria-invalid={errors.note ? true : undefined}
            aria-describedby={errors.note ? 'gnet-partner-note-error' : undefined}
            style={{ ...inputBaseStyle, fontWeight: 400, resize: 'vertical', fontFamily: 'var(--font-montserrat)' }}
            onFocus={(e) => {
              e.currentTarget.style.outline = '2px solid var(--admin-focus)'
              e.currentTarget.style.outlineOffset = '2px'
            }}
            onBlur={(e) => {
              e.currentTarget.style.outline = 'none'
            }}
          />
          {errors.note && (
            <div id="gnet-partner-note-error" style={errorStyle}>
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
          {saving ? 'Saving...' : mode === 'add' ? 'Add partner' : 'Save changes'}
        </button>
      </div>
    </form>
  )
}

function TextField({
  id,
  label,
  value,
  onChange,
  max,
  error,
  type = 'text',
  inputRef,
}: {
  id: string
  label: string
  value: string
  onChange: (v: string) => void
  max: number
  error?: string
  type?: 'text' | 'email' | 'tel'
  inputRef?: React.Ref<HTMLInputElement>
}) {
  return (
    <div>
      <label htmlFor={id} style={labelStyle}>
        {label}
      </label>
      <input
        ref={inputRef}
        id={id}
        type={type}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        maxLength={max}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : undefined}
        style={{ ...inputBaseStyle, fontWeight: 400 }}
        {...focusRingHandlers}
      />
      {error && (
        <div id={`${id}-error`} style={errorStyle}>
          {error}
        </div>
      )}
    </div>
  )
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
