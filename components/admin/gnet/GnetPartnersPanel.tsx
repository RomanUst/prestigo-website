'use client'

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Pencil, RefreshCw } from 'lucide-react'
import { Modal } from '@/components/admin/Modal'
import { BadgeShell } from '@/components/admin/StatusBadge'
import GnetPartnerForm, {
  restoreAnnouncement,
  testSenderAnnouncement,
} from '@/components/admin/gnet/GnetPartnerForm'
import type { GnetPartnerRow } from '@/lib/gnet-admin-schemas'
import { TEST_SENDER_LABEL } from '@/lib/gnet-test-flag'

// Phase 95-09 (MAP-02, D-02, D-03, D-04, D-05): the Partners tab of the admin "GNet" section.
// Admin copy is English literals (the admin is not localised). Colours come from --admin-* / --status-* tokens only.
// Partner-supplied text (name, account number, contact fields) is rendered as React text, never as markup (T-95-28).

const PARTNERS_API = '/api/admin/gnet/partners'
const DASH = '-'

const COLUMNS = ['Partner', 'Account number', 'Status', 'Contact', 'Added', 'Actions'] as const

const HELPER =
  'A new partner account is accepted automatically and flagged here. The flag blocks nothing: bookings from it can be confirmed, assigned and driven as usual.'
const EMPTY_HEADING = 'No partners yet'
const EMPTY_BODY =
  'A partner appears here when its first reservation arrives. You can also add one ahead of time with Add partner.'
const LOAD_ERROR = 'Could not load partners. Refresh to retry.'
const REVIEWED_ANNOUNCEMENT = 'Partner marked as reviewed.'
const REVIEW_ERROR = 'Could not mark as reviewed. Try again.'

/** Which modal is open: adding a new partner, or editing one row. */
type FormState = { mode: 'add' } | { mode: 'edit'; partner: GnetPartnerRow } | null

/** In-review partners first, then newest first (the API already does this; local inserts and edits re-sort here). */
export function sortPartners(rows: GnetPartnerRow[]): GnetPartnerRow[] {
  const rank = (p: GnetPartnerRow) => (p.review_state === 'to_review' ? 0 : 1)
  return [...rows].sort(
    (a, b) => rank(a) - rank(b) || new Date(b.created_at).getTime() - new Date(a.created_at).getTime(),
  )
}

function formatDate(iso: string): string {
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? DASH : d.toLocaleDateString('en-GB')
}

function formatDateTime(iso: string): string | undefined {
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? undefined : d.toLocaleString('en-GB')
}

export default function GnetPartnersPanel() {
  const [partners, setPartners] = useState<GnetPartnerRow[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState(false)
  const [hovered, setHovered] = useState<string | null>(null)
  const [form, setForm] = useState<FormState>(null)
  const [reviewing, setReviewing] = useState<Set<string>>(() => new Set())
  const [reviewErrors, setReviewErrors] = useState<Record<string, string>>({})
  const [announcement, setAnnouncement] = useState('')
  const [focusEditId, setFocusEditId] = useState<string | null>(null)
  // Title of the partner form's confirm step (Test sender), which lives inside the same modal.
  const [stepTitle, setStepTitle] = useState<string | null>(null)
  const testPendingRef = useRef(false)
  // Set when a Test sender change could not be confirmed: the rows are read again when the window closes.
  const rowsStaleRef = useRef(false)
  const editButtons = useRef(new Map<string, HTMLButtonElement>())
  const reviewingRef = useRef(new Set<string>())

  const load = useCallback(async () => {
    setLoading(true)
    setLoadError(false)
    try {
      const res = await fetch(PARTNERS_API)
      if (!res.ok) throw new Error(`status ${res.status}`)
      const json = (await res.json()) as { partners?: GnetPartnerRow[] }
      setPartners(Array.isArray(json.partners) ? json.partners : [])
    } catch {
      setLoadError(true)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  // Reads the rows again without the loading row, so the buttons stay mounted and keep the focus.
  const refreshRows = useCallback(async () => {
    try {
      const res = await fetch(PARTNERS_API)
      if (!res.ok) throw new Error(`status ${res.status}`)
      const json = (await res.json()) as { partners?: GnetPartnerRow[] }
      if (!Array.isArray(json.partners)) throw new Error('no partners in response')
      setPartners(json.partners)
      setLoadError(false)
    } catch {
      setLoadError(true)
    }
  }, [])

  const rows = useMemo(() => sortPartners(partners), [partners])

  // After Mark reviewed the pressed button unmounts: hand focus to the same row's Edit button.
  useEffect(() => {
    if (!focusEditId) return
    editButtons.current.get(focusEditId)?.focus()
    setFocusEditId(null)
  }, [focusEditId])

  // Insert or replace a row locally after a save: no refetch.
  const handleSaved = useCallback((saved: GnetPartnerRow) => {
    setPartners((prev) =>
      prev.some((p) => p.id === saved.id) ? prev.map((p) => (p.id === saved.id ? saved : p)) : [saved, ...prev],
    )
  }, [])

  // Esc, scrim click and the corner X all arrive here: they do nothing while the Test sender request runs.
  const closeForm = useCallback(() => {
    if (testPendingRef.current) return
    setStepTitle(null)
    setForm(null)
    // "Check the partner" must lead to the stored state, not to the rows loaded before the change (UWR-04).
    if (!rowsStaleRef.current) return
    rowsStaleRef.current = false
    void refreshRows()
  }, [refreshRows])

  const handleTestUnconfirmed = useCallback(() => {
    rowsStaleRef.current = true
  }, [])

  const handleStepTitle = useCallback((title: string | null) => {
    // A new step clears the region, so the same result sentence is announced again.
    if (title !== null) setAnnouncement('')
    setStepTitle(title)
  }, [])

  const handleTestPending = useCallback((pending: boolean) => {
    testPendingRef.current = pending
    // A request that writes is starting: clear the region, so the same result sentence is announced again.
    if (pending) setAnnouncement('')
  }, [])

  // The server has set the flag: the row gains or loses its chip and the result is announced. No refetch.
  const handleTestChanged = useCallback(
    (partner: GnetPartnerRow, isTest: boolean, marked: number, testTotal: number) => {
      setPartners((prev) => prev.map((p) => (p.id === partner.id ? { ...p, is_test: isTest } : p)))
      setAnnouncement(testSenderAnnouncement(partner.name, isTest, marked, testTotal))
    },
    [],
  )

  // A restore changes no row: the chip follows the sender's flag, which the restore does not touch.
  const handleTestRestored = useCallback((partner: GnetPartnerRow, restored: number) => {
    setAnnouncement(restoreAnnouncement(partner.name, restored))
  }, [])

  const markReviewed = useCallback(async (id: string) => {
    if (reviewingRef.current.has(id)) return
    reviewingRef.current.add(id)
    setReviewing(new Set(reviewingRef.current))
    setAnnouncement('')
    setReviewErrors((prev) => {
      const next = { ...prev }
      delete next[id]
      return next
    })
    try {
      const res = await fetch(`${PARTNERS_API}/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ review_state: 'reviewed' }),
      })
      if (!res.ok) throw new Error(`status ${res.status}`)
      const json = (await res.json()) as { partner?: GnetPartnerRow }
      if (!json.partner) throw new Error('no partner in response')
      const updated = json.partner
      setPartners((prev) => prev.map((p) => (p.id === updated.id ? updated : p)))
      setAnnouncement(REVIEWED_ANNOUNCEMENT)
      setFocusEditId(id)
    } catch {
      setReviewErrors((prev) => ({ ...prev, [id]: REVIEW_ERROR }))
    } finally {
      reviewingRef.current.delete(id)
      setReviewing(new Set(reviewingRef.current))
    }
  }, [])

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
        <button type="button" style={primaryButton} onClick={() => setForm({ mode: 'add' })}>
          Add partner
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
            Refresh partners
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
              rows.map((p) => (
                <PartnerRow
                  key={p.id}
                  partner={p}
                  hovered={hovered === p.id}
                  onHover={(on) => setHovered(on ? p.id : null)}
                  onEdit={() => setForm({ mode: 'edit', partner: p })}
                  onMarkReviewed={() => void markReviewed(p.id)}
                  reviewing={reviewing.has(p.id)}
                  reviewError={reviewErrors[p.id]}
                  registerEditButton={(el) => {
                    if (el) editButtons.current.set(p.id, el)
                    else editButtons.current.delete(p.id)
                  }}
                />
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* Polite announcement for Mark reviewed and the Test sender switch; the chip is the visual signal. */}
      <div aria-live="polite" style={hiddenStyle}>
        {announcement}
      </div>

      <Modal
        isOpen={form !== null}
        onClose={closeForm}
        title={stepTitle ?? (form?.mode === 'edit' ? 'Edit partner' : 'Add partner')}
      >
        {form && (
          <GnetPartnerForm
            key={form.mode === 'edit' ? form.partner.id : 'add'}
            partner={form.mode === 'edit' ? form.partner : null}
            onSaved={handleSaved}
            onClose={closeForm}
            onStepTitle={handleStepTitle}
            onTestPending={handleTestPending}
            onTestChanged={handleTestChanged}
            onTestUnconfirmed={handleTestUnconfirmed}
            onTestRestored={handleTestRestored}
          />
        )}
      </Modal>
    </div>
  )
}

function PartnerRow({
  partner,
  hovered,
  onHover,
  onEdit,
  onMarkReviewed,
  reviewing,
  reviewError,
  registerEditButton,
}: {
  partner: GnetPartnerRow
  hovered: boolean
  onHover: (on: boolean) => void
  onEdit: () => void
  onMarkReviewed: () => void
  reviewing: boolean
  reviewError?: string
  registerEditButton: (el: HTMLButtonElement | null) => void
}) {
  const [editHover, setEditHover] = useState(false)
  const isServiceRecord = partner.account_number === null
  const inReview = partner.review_state === 'to_review'
  const contact = [partner.contact_name, partner.contact_email, partner.contact_phone].filter(
    (v): v is string => typeof v === 'string' && v.trim() !== '',
  )

  return (
    <tr
      data-testid={`gnet-partner-row-${partner.id}`}
      onMouseEnter={() => onHover(true)}
      onMouseLeave={() => onHover(false)}
      style={{
        background: hovered ? 'var(--admin-hover)' : 'var(--admin-surface)',
        borderBottom: '1px solid var(--admin-border)',
      }}
    >
      <td style={cellStyle}>
        <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '8px', minWidth: 0 }}>
          <span style={{ ...truncate, fontWeight: 'var(--admin-fw-strong)' }} title={partner.name}>
            {partner.name}
          </span>
          {isServiceRecord && <BadgeShell family="neutral" label="Service record" />}
          {partner.is_test === true && (
            <span data-testid={`gnet-partner-test-${partner.id}`}>
              <BadgeShell family="neutral" label={TEST_SENDER_LABEL} />
            </span>
          )}
        </div>
      </td>
      <td
        data-testid={`gnet-partner-account-${partner.id}`}
        style={{
          ...cellStyle,
          ...truncate,
          fontFamily: 'monospace',
          color: isServiceRecord ? 'var(--admin-text-muted)' : 'var(--admin-text)',
        }}
        title={partner.account_number ?? undefined}
      >
        {partner.account_number ?? DASH}
      </td>
      <td style={cellStyle}>
        {inReview ? (
          <BadgeShell family="amber" label="New partner" />
        ) : (
          <BadgeShell family="neutral" label="Reviewed" />
        )}
      </td>
      <td style={{ ...cellStyle, height: 'auto', minHeight: '48px' }}>
        <div
          data-testid={`gnet-partner-contact-${partner.id}`}
          style={{ ...truncate, color: contact.length === 0 ? 'var(--admin-text-muted)' : 'var(--admin-text)' }}
          title={contact.length > 0 ? contact.join(', ') : undefined}
        >
          {contact.length === 0
            ? DASH
            : contact.map((line, i) => (
                <React.Fragment key={i}>
                  {i > 0 && <br />}
                  {line}
                </React.Fragment>
              ))}
        </div>
      </td>
      <td style={{ ...cellStyle, color: 'var(--admin-text-muted)' }} title={formatDateTime(partner.created_at)}>
        {formatDate(partner.created_at)}
      </td>
      <td style={{ ...cellStyle, height: 'auto', minHeight: '48px' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: '8px' }}>
          {inReview && (
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end' }}>
              <button
                type="button"
                onClick={onMarkReviewed}
                disabled={reviewing}
                style={{
                  ...textButton,
                  opacity: reviewing ? 0.6 : 1,
                  cursor: reviewing ? 'default' : 'pointer',
                }}
              >
                Mark reviewed
              </button>
              {reviewError && (
                <div role="alert" style={{ ...errorText, maxWidth: '200px', textAlign: 'right' }}>
                  {reviewError}
                </div>
              )}
            </div>
          )}
          <button
            type="button"
            ref={registerEditButton}
            onClick={onEdit}
            onMouseEnter={() => setEditHover(true)}
            onMouseLeave={() => setEditHover(false)}
            aria-label={`Edit partner ${partner.name}`}
            style={{
              ...iconButton,
              color: editHover ? 'var(--admin-text)' : 'var(--admin-text-muted)',
            }}
          >
            <Pencil size={16} aria-hidden="true" />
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

// Visually hidden but still announced by assistive technology.
const hiddenStyle: React.CSSProperties = {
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

const errorText: React.CSSProperties = {
  fontFamily: 'var(--font-montserrat)',
  fontSize: 'var(--admin-fs-label)',
  fontWeight: 400,
  lineHeight: 1.5,
  color: 'var(--status-danger-fg)',
}

const textButton: React.CSSProperties = {
  minHeight: '44px',
  padding: '0 8px',
  background: 'transparent',
  border: 'none',
  color: 'var(--admin-accent-text)',
  ...bodyText,
  fontWeight: 'var(--admin-fw-strong)',
  whiteSpace: 'nowrap',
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
