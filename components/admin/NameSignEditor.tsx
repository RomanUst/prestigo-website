'use client'

import { useEffect, useState } from 'react'
import { inputBaseStyle, errorStyle } from './adminFieldStyles'

// The office's part of the name sign (Backlog 999.15): what the sign says now, a field for the office's own text and
// a way back to the default. Reads and saves through /api/admin/bookings/{id}/name-sign.

interface OfficeNameSign {
  shown: { text: string; source: 'office' | 'partner' | 'client' } | null
  officeText: string
  defaultText: string | null
  editable: boolean
}

/** A reply of another shape (a proxy page, an old server) is treated as a failed read, never rendered. */
function asOfficeNameSign(value: unknown): OfficeNameSign | null {
  if (!value || typeof value !== 'object') return null
  const v = value as Record<string, unknown>
  if (typeof v.officeText !== 'string' || typeof v.editable !== 'boolean') return null
  const shown = v.shown as { text?: unknown; source?: unknown } | null | undefined
  const okShown =
    shown === null ||
    (typeof shown === 'object' && typeof shown?.text === 'string' && (shown.source === 'office' || shown.source === 'partner' || shown.source === 'client'))
  if (!okShown) return null
  if (v.defaultText !== null && typeof v.defaultText !== 'string') return null
  return value as OfficeNameSign
}

const MAX = 80
const SOURCE_HINT: Record<'office' | 'partner' | 'client', string> = {
  office: 'Text set by the office.',
  partner: "The partner's name sign.",
  client: "The client's name.",
}

const buttonStyle: React.CSSProperties = {
  background: 'transparent',
  border: '1px solid var(--admin-border-strong)',
  color: 'var(--admin-text)',
  borderRadius: 'var(--admin-radius-md)',
  minHeight: 44,
  padding: '8px 16px',
  fontFamily: 'var(--font-montserrat)',
  fontSize: 'var(--admin-fs-label)',
  cursor: 'pointer',
}

export function NameSignEditor({ bookingId }: { bookingId: string }) {
  const [sign, setSign] = useState<OfficeNameSign | null>(null)
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null)

  useEffect(() => {
    let alive = true
    fetch(`/api/admin/bookings/${bookingId}/name-sign`)
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error('read'))))
      .then((raw: unknown) => {
        const data = asOfficeNameSign(raw)
        if (!data) throw new Error('shape')
        if (!alive) return
        setSign(data)
        setDraft(data.officeText)
      })
      .catch(() => {
        if (alive) setStatus({ kind: 'error', text: 'The name sign could not be loaded.' })
      })
    return () => {
      alive = false
    }
  }, [bookingId])

  async function save(text: string) {
    if (busy) return
    setBusy(true)
    setStatus(null)
    try {
      const res = await fetch(`/api/admin/bookings/${bookingId}/name-sign`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text }),
      })
      if (!res.ok) throw new Error('save')
      const data = asOfficeNameSign(await res.json())
      if (!data) throw new Error('shape')
      setSign(data)
      setDraft(data.officeText)
      setStatus({ kind: 'ok', text: text.trim() === '' ? 'Back to the default.' : 'Saved.' })
    } catch {
      setStatus({ kind: 'error', text: 'Not saved. Try again.' })
    } finally {
      setBusy(false)
    }
  }

  if (!sign) {
    return status ? <span style={errorStyle}>{status.text}</span> : <span style={{ color: 'var(--admin-text-muted)' }}>Loading...</span>
  }

  const changed = draft.trim() !== sign.officeText

  return (
    <div data-testid={`name-sign-editor-${bookingId}`} style={{ display: 'flex', flexDirection: 'column', gap: 8, minWidth: 0 }}>
      <div
        style={{
          background: 'var(--admin-hover)',
          border: '1px solid var(--admin-border-strong)',
          borderRadius: 'var(--admin-radius-md)',
          padding: 16,
          color: 'var(--admin-text)',
          overflowWrap: 'anywhere',
        }}
      >
        {sign.shown ? sign.shown.text : 'No name to show.'}
      </div>
      <span style={{ fontSize: 'var(--admin-fs-label)', color: 'var(--admin-text-muted)' }}>
        {sign.shown ? SOURCE_HINT[sign.shown.source] : 'The driver sees no sign for this booking.'} The driver opens it full screen from the trip.
      </span>
      {sign.editable ? (
        <>
          <label htmlFor={`name-sign-input-${bookingId}`} style={{ fontSize: 'var(--admin-fs-label)', color: 'var(--admin-text-muted)' }}>
            Own text for the sign (empty = default{sign.defaultText ? `: ${sign.defaultText}` : ''})
          </label>
          <input
            id={`name-sign-input-${bookingId}`}
            type="text"
            value={draft}
            maxLength={MAX}
            onChange={(e) => setDraft(e.target.value)}
            disabled={busy}
            style={{ ...inputBaseStyle, fontWeight: 400 }}
          />
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
            <button type="button" style={buttonStyle} disabled={busy || !changed} onClick={() => void save(draft)}>
              Save name sign
            </button>
            {sign.officeText !== '' ? (
              <button type="button" style={buttonStyle} disabled={busy} onClick={() => void save('')}>
                Use the default
              </button>
            ) : null}
            <span role="status" aria-live="polite" style={status?.kind === 'error' ? errorStyle : { color: 'var(--admin-text-muted)', fontSize: 'var(--admin-fs-label)' }}>
              {status?.text ?? ''}
            </span>
          </div>
        </>
      ) : null}
    </div>
  )
}
