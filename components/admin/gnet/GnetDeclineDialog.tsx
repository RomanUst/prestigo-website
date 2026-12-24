'use client'
import React, { useEffect, useRef, useState } from 'react'
import { Modal } from '../Modal'
import { errorStyle, inputBaseStyle, labelStyle } from '../adminFieldStyles'
import {
  DECLINE_COMMENT_MAX,
  DECLINE_REASON_CODES,
  DECLINE_REASON_LABELS,
  declineProviderNote,
  sanitizeDeclineComment,
  type GnetDeclineReason,
  type GnetPushSummary,
} from '@/lib/gnet-push-state'

// Phase 97 plan 09 (STAT-09, D-01..D-04): the office declines a partner reservation that is still pending. The dialog asks
// for a preset reason and an optional comment, previews the exact English text the partner receives (D-02), and says that
// declining is final (D-04). Only the confirm button sends the request; the route moves the booking to Cancelled and
// pushes REJECT after its response. The comment is typed by the office and rendered as React text only (T-97-31).

const FINAL_WARNING =
  'Declining is final. The booking moves to Cancelled and cannot be reopened. If the partner still wants the trip, they send a new reservation.'
const GENERIC_ERROR = 'Could not decline the reservation. Reload and try again.'

const ERROR_TEXT: Record<string, string> = {
  already_declined: 'This reservation was already declined. Reload the booking.',
}

function errorMessage(code: unknown): string {
  if (typeof code !== 'string' || code === '') return GENERIC_ERROR
  return ERROR_TEXT[code] ?? `Could not decline the reservation (${code}).`
}

const BUTTON_BASE: React.CSSProperties = {
  minHeight: '44px',
  padding: '0 24px',
  borderRadius: 'var(--admin-radius-md)',
  fontFamily: 'var(--font-montserrat)',
  fontSize: 'var(--admin-fs-body)',
  fontWeight: 'var(--admin-fw-strong)',
}

export interface GnetDeclineDialogProps {
  bookingId: string
  bookingReference?: string | null
  open: boolean
  onClose: () => void
  /** Called with the fresh push summary the route returned (null when it could not be read). */
  onDeclined: (push: GnetPushSummary | null) => void
}

export function GnetDeclineDialog({ bookingId, bookingReference, open, onClose, onDeclined }: GnetDeclineDialogProps) {
  const [reason, setReason] = useState<GnetDeclineReason | ''>('')
  const [comment, setComment] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // A second click before React re-renders must not send a second request.
  const inFlight = useRef(false)

  // A reopened dialog starts clean.
  useEffect(() => {
    if (!open) {
      setReason('')
      setComment('')
      setPending(false)
      setError(null)
      inFlight.current = false
    }
  }, [open])

  const cleanComment = sanitizeDeclineComment(comment)
  const preview = reason ? declineProviderNote(reason, cleanComment) : null

  async function confirm() {
    if (!reason || inFlight.current) return
    inFlight.current = true
    setPending(true)
    setError(null)
    try {
      const res = await fetch(`/api/admin/bookings/${bookingId}/gnet-decline`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(cleanComment ? { reason, comment: cleanComment } : { reason }),
      })
      const data = await res.json().catch(() => ({}))
      if (res.ok) {
        onDeclined((data?.push ?? null) as GnetPushSummary | null)
        return
      }
      setError(errorMessage(data?.error))
    } catch {
      setError(GENERIC_ERROR)
    } finally {
      inFlight.current = false
      setPending(false)
    }
  }

  return (
    // While the request is pending the dialog cannot be dismissed.
    <Modal isOpen={open} onClose={pending ? () => {} : onClose} title="Decline reservation">
      <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }} onClick={(e) => e.stopPropagation()}>
        {bookingReference && <p style={{ ...bodyText, ...mutedText }}>{bookingReference}</p>}
        <div>
          <label htmlFor={`gnet-decline-reason-${bookingId}`} style={labelStyle}>
            Reason
          </label>
          <select
            id={`gnet-decline-reason-${bookingId}`}
            value={reason}
            onChange={(e) => setReason(e.target.value as GnetDeclineReason | '')}
            disabled={pending}
            style={{ ...inputBaseStyle, fontWeight: 400 }}
            {...ringHandlers}
          >
            <option value="" disabled>
              Pick a reason...
            </option>
            {DECLINE_REASON_CODES.map((code) => (
              <option key={code} value={code}>
                {DECLINE_REASON_LABELS[code]}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor={`gnet-decline-comment-${bookingId}`} style={labelStyle}>
            Comment for the partner (optional)
          </label>
          <textarea
            id={`gnet-decline-comment-${bookingId}`}
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            maxLength={DECLINE_COMMENT_MAX}
            rows={3}
            disabled={pending}
            style={{ ...inputBaseStyle, fontWeight: 400, resize: 'vertical', boxSizing: 'border-box' }}
            {...ringHandlers}
          />
          <div style={{ ...mutedText, marginTop: '4px' }}>
            {comment.length} / {DECLINE_COMMENT_MAX}
          </div>
        </div>
        {preview && (
          <p data-testid="gnet-decline-preview" style={{ ...bodyText, overflowWrap: 'anywhere' }}>
            The partner receives: {preview}
          </p>
        )}
        <p style={{ ...bodyText, color: 'var(--status-danger-fg)' }}>{FINAL_WARNING}</p>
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
            Keep reservation
          </button>
          <button
            type="button"
            onClick={() => void confirm()}
            disabled={pending || reason === ''}
            style={{
              ...BUTTON_BASE,
              background: 'var(--admin-danger-solid)',
              border: 'none',
              color: 'var(--admin-on-danger)',
              cursor: pending || reason === '' ? 'not-allowed' : 'pointer',
              opacity: pending || reason === '' ? 0.6 : 1,
            }}
          >
            {pending ? 'Declining...' : 'Decline reservation'}
          </button>
        </div>
      </div>
    </Modal>
  )
}

// inputBaseStyle sets outline: none inline, so the field draws the admin focus ring itself.
const ringHandlers = {
  onFocus: (e: React.FocusEvent<HTMLElement>) => {
    e.currentTarget.style.outline = '2px solid var(--admin-focus)'
    e.currentTarget.style.outlineOffset = '2px'
  },
  onBlur: (e: React.FocusEvent<HTMLElement>) => {
    e.currentTarget.style.outline = 'none'
  },
}

const bodyText: React.CSSProperties = {
  margin: 0,
  fontFamily: 'var(--font-montserrat)',
  fontSize: 'var(--admin-fs-body)',
  color: 'var(--admin-text)',
  lineHeight: 1.5,
}

const mutedText: React.CSSProperties = {
  fontFamily: 'var(--font-montserrat)',
  fontSize: 'var(--admin-fs-label)',
  color: 'var(--admin-text-muted)',
}
