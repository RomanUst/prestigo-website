'use client'

import React, { useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { RefreshCw } from 'lucide-react'
import { BadgeShell } from '@/components/admin/StatusBadge'
import { NO_HTTP_ANSWER, RESULT_FAMILY } from '@/components/admin/gnet/GnetExchangeList'
import { formatExchangeTime } from '@/components/admin/gnet/pushTime'
import {
  exchangeKindLabel,
  exchangeResult,
  type ExchangeDirection,
  type ExchangeLogRow,
} from '@/lib/gnet-exchange-log'

// Phase 100 plan 24 (D-30, A-04, S12): the Exchange log tab of the admin "GNet" section, newest first, with or without
// a booking. Read only. The transaction id and the message are partner text: React text only, never markup. The one
// link is built from our own booking reference (T-100-99).

const LOG_API = '/api/admin/gnet/exchange-log'
const DASH = '-'

const COLUMNS = ['Time', 'Exchange', 'Transaction ID', 'Booking', 'Answer', 'Details'] as const

const HELPER =
  'Every request GNet sent us and every status we sent to GNet, newest first. A request that did not become a booking is kept without passenger details.'
const CAPTION = 'Times are Prague time.'
const LOAD_ERROR = 'Could not load the exchange log. Refresh to retry.'
const REFRESH = 'Refresh log'
const NO_BOOKING = 'No booking'
const EMPTY_HEADING = 'No exchanges recorded yet'
const EMPTY_BODY = 'Every request from GNet and every status we send appears here from now on.'

const DIRECTION_WORDS: Record<ExchangeDirection, string> = { in: 'From GNet', out: 'To GNet' }

type Page = { rows: ExchangeLogRow[]; nextCursor: string | null }

async function readPage(url: string): Promise<Page> {
  const res = await fetch(url, { cache: 'no-store' })
  if (!res.ok) throw new Error(`status ${res.status}`)
  const json = (await res.json()) as Partial<Page>
  if (!Array.isArray(json?.rows)) throw new Error('log_shape')
  return { rows: json.rows, nextCursor: typeof json.nextCursor === 'string' ? json.nextCursor : null }
}

export default function GnetExchangeLogPanel() {
  const [rows, setRows] = useState<ExchangeLogRow[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState(false)
  const [hovered, setHovered] = useState<string | null>(null)
  // The address of the running list request: the same one is not sent twice.
  const pending = useRef<string | null>(null)

  const load = useCallback(async () => {
    if (pending.current === LOG_API) return
    pending.current = LOG_API
    setLoading(true)
    setLoadError(false)
    try {
      setRows((await readPage(LOG_API)).rows)
    } catch {
      setLoadError(true)
    } finally {
      pending.current = null
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  return (
    <div>
      <p style={{ ...bodyText, color: 'var(--admin-text-muted)', maxWidth: '640px', margin: '0 0 8px' }}>{HELPER}</p>
      <p style={{ ...captionText, margin: '0 0 16px' }}>{CAPTION}</p>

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
            {REFRESH}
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
        <table style={{ width: '100%', minWidth: '880px', borderCollapse: 'collapse' }}>
          <thead>
            <tr style={{ borderBottom: '1px solid var(--admin-border)', height: '48px' }}>
              {COLUMNS.map((c) => (
                <th key={c} scope="col" style={headStyle}>
                  {c === 'Details' ? <span style={visuallyHidden}>{c}</span> : c}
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
              rows.map((row) => (
                <LogRow
                  key={row.id}
                  row={row}
                  hovered={hovered === row.id}
                  onHover={(on) => setHovered(on ? row.id : null)}
                />
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  )
}

function LogRow({
  row,
  hovered,
  onHover,
}: {
  row: ExchangeLogRow
  hovered: boolean
  onHover: (on: boolean) => void
}) {
  const result = exchangeResult(row)
  const reference = row.bookingReference
  return (
    <tr
      data-testid={`gnet-log-row-${row.id}`}
      onMouseEnter={() => onHover(true)}
      onMouseLeave={() => onHover(false)}
      style={{
        background: hovered ? 'var(--admin-hover)' : 'var(--admin-surface)',
        borderBottom: '1px solid var(--admin-border)',
      }}
    >
      <td style={{ ...cellStyle, whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>
        <time dateTime={row.at}>{formatExchangeTime(row.at)}</time>
      </td>
      <td style={cellStyle}>{`${DIRECTION_WORDS[row.direction]} · ${exchangeKindLabel(row.kind)}`}</td>
      <td style={cellStyle}>
        {row.transactionId ? (
          <span
            style={{ ...oneLine, fontFamily: 'monospace', fontSize: 'var(--admin-fs-label)' }}
            title={row.transactionId}
          >
            {row.transactionId}
          </span>
        ) : (
          <span style={{ color: 'var(--admin-text-muted)' }}>{DASH}</span>
        )}
      </td>
      <td style={{ ...cellStyle, whiteSpace: 'nowrap' }}>
        {reference ? (
          <Link
            href={`/admin/bookings?search=${encodeURIComponent(reference)}`}
            aria-label={`Open booking ${reference} in the bookings list`}
            style={bookingLink}
          >
            {reference}
          </Link>
        ) : (
          <span style={{ color: 'var(--admin-text-muted)' }}>{NO_BOOKING}</span>
        )}
      </td>
      <td style={cellStyle}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', whiteSpace: 'nowrap' }}>
          <span style={{ fontVariantNumeric: 'tabular-nums' }}>
            {row.httpStatus === null ? NO_HTTP_ANSWER : `HTTP ${row.httpStatus}`}
          </span>
          <BadgeShell family={RESULT_FAMILY[result]} label={result} />
        </div>
        {row.message && (
          <span style={{ ...oneLine, color: 'var(--admin-text-muted)' }} title={row.message}>
            {row.message}
          </span>
        )}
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

const captionText: React.CSSProperties = {
  ...bodyText,
  fontSize: 'var(--admin-fs-label)',
  color: 'var(--admin-text-muted)',
}

const headStyle: React.CSSProperties = {
  padding: '0 16px',
  textAlign: 'left',
  fontFamily: 'var(--font-montserrat)',
  fontSize: 'var(--admin-fs-label)',
  fontWeight: 'var(--admin-fw-strong)',
  lineHeight: 1.5,
  textTransform: 'uppercase',
  letterSpacing: '0.3em',
  color: 'var(--admin-text-muted)',
}

// Still read by assistive technology.
const visuallyHidden: React.CSSProperties = {
  position: 'absolute',
  width: '1px',
  height: '1px',
  margin: '-1px',
  overflow: 'hidden',
  clip: 'rect(0, 0, 0, 0)',
  whiteSpace: 'nowrap',
}

const cellStyle: React.CSSProperties = {
  padding: '0 16px',
  height: '48px',
  textAlign: 'left',
  verticalAlign: 'middle',
  ...bodyText,
  color: 'var(--admin-text)',
}

const oneLine: React.CSSProperties = {
  display: 'block',
  maxWidth: '280px',
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
}

const bookingLink: React.CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  minHeight: '44px',
  color: 'var(--admin-text)',
  textDecoration: 'underline',
}

const emptyCellStyle: React.CSSProperties = {
  padding: '48px 32px',
  textAlign: 'center',
  ...bodyText,
  color: 'var(--admin-text-muted)',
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
