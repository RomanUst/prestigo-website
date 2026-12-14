'use client'

import React, { useCallback, useEffect, useRef, useState } from 'react'
import { Modal } from '@/components/admin/Modal'
import { errorStyle } from '@/components/admin/adminFieldStyles'

// Phase 95-10 (MAP-01, D-07, T-95-30): destructive confirmation for removing a GNet type mapping.
// A Modal rather than the inline 3-second confirm of DriversTable, because this action changes what the webhook accepts:
// the body states the consequence and the default focus is on "Keep mapping".
// Mount it with key={gnet_type} so every opening starts without a stale pending state or error.

const TYPES_API = '/api/admin/gnet/vehicle-types'
const REMOVE_ERROR = 'Could not remove mapping. Try again.'
const BODY =
  'New reservations with this type will be refused until you add it again. Existing bookings keep the Requested and Dispatched values they already show.'

interface GnetRemoveMappingDialogProps {
  /** The GNet type to remove; null keeps the dialog closed. */
  gnetType: string | null
  /** Called once the row is gone (200, or 404 because it was already removed). */
  onRemoved: (gnetType: string) => void
  onClose: () => void
}

export default function GnetRemoveMappingDialog({ gnetType, onRemoved, onClose }: GnetRemoveMappingDialogProps) {
  const [pending, setPending] = useState(false)
  const [error, setError] = useState(false)
  const pendingRef = useRef(false)
  const keepRef = useRef<HTMLButtonElement>(null)
  const open = gnetType !== null

  useEffect(() => {
    // Default focus on the safe choice.
    if (open) keepRef.current?.focus()
  }, [open])

  // Esc, scrim click and the corner X all arrive here: they do nothing while the DELETE runs.
  const guardedClose = useCallback(() => {
    if (pendingRef.current) return
    onClose()
  }, [onClose])

  async function confirm() {
    if (!gnetType || pendingRef.current) return
    pendingRef.current = true
    setPending(true)
    setError(false)
    try {
      const res = await fetch(`${TYPES_API}/${encodeURIComponent(gnetType)}`, { method: 'DELETE' })
      if (!res.ok && res.status !== 404) {
        setError(true)
        return
      }
      onRemoved(gnetType)
    } catch {
      setError(true)
    } finally {
      pendingRef.current = false
      setPending(false)
    }
  }

  return (
    <Modal isOpen={open} onClose={guardedClose} title={gnetType ? `Remove mapping for ${gnetType}?` : ''}>
      <p style={bodyStyle}>{BODY}</p>
      {error && (
        <div role="alert" style={{ ...errorStyle, marginTop: '16px' }}>
          {REMOVE_ERROR}
        </div>
      )}
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', paddingTop: '16px' }}>
        <button
          ref={keepRef}
          type="button"
          onClick={guardedClose}
          disabled={pending}
          style={{ ...secondaryButton, opacity: pending ? 0.6 : 1, cursor: pending ? 'default' : 'pointer' }}
        >
          Keep mapping
        </button>
        <button
          type="button"
          onClick={() => void confirm()}
          disabled={pending}
          style={{ ...dangerButton, opacity: pending ? 0.6 : 1, cursor: pending ? 'default' : 'pointer' }}
        >
          {pending ? 'Removing...' : 'Remove mapping'}
        </button>
      </div>
    </Modal>
  )
}

const bodyStyle: React.CSSProperties = {
  fontFamily: 'var(--font-montserrat)',
  fontSize: 'var(--admin-fs-body)',
  fontWeight: 400,
  lineHeight: 1.5,
  color: 'var(--admin-text)',
  margin: 0,
}

const buttonBase: React.CSSProperties = {
  minHeight: '44px',
  padding: '0 24px',
  borderRadius: 'var(--admin-radius-md)',
  fontFamily: 'var(--font-montserrat)',
  fontSize: 'var(--admin-fs-body)',
  lineHeight: 1.5,
}

const secondaryButton: React.CSSProperties = {
  ...buttonBase,
  background: 'transparent',
  color: 'var(--admin-text)',
  border: '1px solid var(--admin-border)',
  fontWeight: 400,
}

const dangerButton: React.CSSProperties = {
  ...buttonBase,
  background: 'var(--admin-danger-solid)',
  color: 'var(--admin-on-danger)',
  border: 'none',
  fontWeight: 'var(--admin-fw-strong)',
}
