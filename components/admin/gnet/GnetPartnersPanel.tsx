'use client'

import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { RefreshCw } from 'lucide-react'
import { BadgeShell } from '@/components/admin/StatusBadge'
import type { GnetPartnerRow } from '@/lib/gnet-admin-schemas'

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

  const rows = useMemo(() => sortPartners(partners), [partners])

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
        <button type="button" style={primaryButton}>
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
                />
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  )
}

function PartnerRow({
  partner,
  hovered,
  onHover,
}: {
  partner: GnetPartnerRow
  hovered: boolean
  onHover: (on: boolean) => void
}) {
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
      <td style={cellStyle} />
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
