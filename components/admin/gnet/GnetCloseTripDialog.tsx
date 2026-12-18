'use client'
import React, { useEffect, useRef, useState } from 'react'
import { Modal } from '../Modal'
import { errorStyle, inputBaseStyle, labelStyle } from '../adminFieldStyles'
import type { GnetPushSummary } from '@/lib/gnet-push-state'

// Phase 97 plan 09 (D-13, D-14, D-15, D-22): the office closes a finished partner trip. The total starts at the amount the
// API suggests (push.closePrefillEur) and can be changed; GNet receives one all-inclusive line equal to it. The agreed
// price of the booking is never touched by this dialog. The check below mirrors the server's money rule (positive, at most
// two decimals, at most 100000); the route checks it again.

const MAX_TOTAL = 100000
const HINT = 'Enter a total above 0, up to 100000, with at most two decimals.'
const GENERIC_ERROR = 'Could not close the trip. Reload and try again.'

/** The parsed total, or null when the text is not a valid total. */
export function parseCloseTotal(raw: string): number | null {
  const text = raw.trim()
  if (!/^\d+(\.\d{1,2})?$/.test(text)) return null
  const n = Number(text)
  return n > 0 && n <= MAX_TOTAL ? n : null
}

const BUTTON_BASE: React.CSSProperties = {
  minHeight: '44px',
  padding: '0 24px',
  borderRadius: 'var(--admin-radius-md)',
  fontFamily: 'var(--font-montserrat)',
  fontSize: 'var(--admin-fs-body)',
  fontWeight: 'var(--admin-fw-strong)',
}

export interface GnetCloseTripDialogProps {
  bookingId: string
  /** The total the dialog starts with; null starts empty. */
  prefillEur: number | null
  open: boolean
  onClose: () => void
  /** Called with the fresh push summary the route returned (null when it could not be read). */
  onClosed: (push: GnetPushSummary | null) => void
}

function startValue(prefillEur: number | null): string {
  return prefillEur !== null && Number.isFinite(prefillEur) ? prefillEur.toFixed(2) : ''
}

export function GnetCloseTripDialog({ bookingId, prefillEur, open, onClose, onClosed }: GnetCloseTripDialogProps) {
  const [value, setValue] = useState(() => startValue(prefillEur))
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // A second click before React re-renders must not send a second request.
  const inFlight = useRef(false)

  // The latest suggestion, readable when the dialog opens without resetting typed input on a later refetch.
  const prefillRef = useRef(prefillEur)
  useEffect(() => {
    prefillRef.current = prefillEur
  })

  // Every opening starts at the suggested total, without an old error.
  useEffect(() => {
    if (open) {
      setValue(startValue(prefillRef.current))
      setError(null)
    } else {
      setPending(false)
      inFlight.current = false
    }
  }, [open])

  const total = parseCloseTotal(value)
  const showHint = value.trim() !== '' && total === null

  async function confirm() {
    if (total === null || inFlight.current) return
    inFlight.current = true
    setPending(true)
    setError(null)
    try {
      const res = await fetch(`/api/admin/bookings/${bookingId}/gnet-close`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ total_eur: total }),
      })
      const data = await res.json().catch(() => ({}))
      if (res.ok) {
        onClosed((data?.push ?? null) as GnetPushSummary | null)
        return
      }
      setError(typeof data?.error === 'string' && data.error ? `Could not close the trip (${data.error}).` : GENERIC_ERROR)
    } catch {
      setError(GENERIC_ERROR)
    } finally {
      inFlight.current = false
      setPending(false)
    }
  }

  const disabled = pending || total === null

  return (
    // While the request is pending the dialog cannot be dismissed.
    <Modal isOpen={open} onClose={pending ? () => {} : onClose} title="Close trip">
      <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }} onClick={(e) => e.stopPropagation()}>
        <div>
          <label htmlFor={`gnet-close-total-${bookingId}`} style={labelStyle}>
            Total for the partner (EUR)
          </label>
          <input
            id={`gnet-close-total-${bookingId}`}
            type="number"
            inputMode="decimal"
            min={0.01}
            max={MAX_TOTAL}
            step={0.01}
            value={value}
            onChange={(e) => setValue(e.target.value)}
            disabled={pending}
            style={{ ...inputBaseStyle, fontWeight: 400, boxSizing: 'border-box' }}
            onFocus={(e) => {
              e.currentTarget.style.outline = '2px solid var(--admin-focus)'
              e.currentTarget.style.outlineOffset = '2px'
            }}
            onBlur={(e) => {
              e.currentTarget.style.outline = 'none'
            }}
          />
          {showHint && (
            <div data-testid="gnet-close-hint" style={errorStyle}>
              {HINT}
            </div>
          )}
        </div>
        <p style={bodyText}>GNet receives one all-inclusive line equal to this total. The agreed price stays as it is.</p>
        {error && (
          <div role="alert" style={errorStyle}>
            {error}
          </div>
        )}
        <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'flex-end', gap: '8px' }}>
          <button
            type="button"
            onClick={onClose}
            disabled={pending}
            style={{
              ...BUTTON_BASE,
              background: 'transparent',
              border: '1px solid var(--admin-border-strong)',
              color: 'var(--admin-text)',
              cursor: pending ? 'not-allowed' : 'pointer',
              opacity: pending ? 0.6 : 1,
            }}
          >
            Not now
          </button>
          <button
            type="button"
            onClick={() => void confirm()}
            disabled={disabled}
            style={{
              ...BUTTON_BASE,
              background: 'var(--admin-accent)',
              border: '1px solid var(--admin-accent)',
              color: 'var(--admin-on-accent)',
              cursor: disabled ? 'not-allowed' : 'pointer',
              opacity: disabled ? 0.6 : 1,
            }}
          >
            {pending ? 'Sending...' : 'Send CLOSE'}
          </button>
        </div>
      </div>
    </Modal>
  )
}

const bodyText: React.CSSProperties = {
  margin: 0,
  fontFamily: 'var(--font-montserrat)',
  fontSize: 'var(--admin-fs-body)',
  color: 'var(--admin-text)',
  lineHeight: 1.5,
}
