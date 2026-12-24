'use client'

import React, { useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { RefreshCw } from 'lucide-react'
import { inputBaseStyle } from '@/components/admin/adminFieldStyles'
import { BadgeShell } from '@/components/admin/StatusBadge'
import { GnetExchangeEntry, NO_HTTP_ANSWER, RESULT_FAMILY } from '@/components/admin/gnet/GnetExchangeList'
import { formatExchangeTime } from '@/components/admin/gnet/pushTime'
import {
  exchangeKindLabel,
  exchangeResult,
  isExchangeLogRow,
  type ExchangeDirection,
  type ExchangeLogRow,
} from '@/lib/gnet-exchange-log'

// Phase 100 plan 24 (D-30, A-04, S12): the Exchange log tab of the admin "GNet" section, newest first, with or without
// a booking. Read only. The transaction id and the message are partner text: React text only, never markup. The one
// link is built from our own booking reference (T-100-99).

const LOG_API = '/api/admin/gnet/exchange-log'
/** The page size of the route: a log that filled one page and has no cursor left has been read to its end. */
const PAGE_SIZE = 50
/** The column limit of the transaction id; the route refuses a longer one. */
const TRANSACTION_ID_MAX = 200
const SEARCH_HELP_ID = 'gnet-log-search-help'
const DASH = '-'

const COLUMNS = ['Time', 'Exchange', 'Transaction ID', 'Booking', 'Answer', 'Details'] as const

const HELPER =
  'Every request GNet sent us and every status we sent to GNet, newest first. A request that did not become a booking is kept without passenger details, addresses and notes.'
const CAPTION = 'Times are Prague time.'
const LOAD_ERROR = 'Could not load the exchange log. Refresh to retry.'
const REFRESH = 'Refresh log'
const NO_BOOKING = 'No booking'
const SEARCH_LABEL = 'Transaction ID'
const SEARCH_PLACEHOLDER = 'Paste a transaction ID'
const SEARCH_HELP = 'Exact match only.'
const UNLINKED_LABEL = 'Only requests without a booking'
const OLDER = 'Show 50 older'
const OLDER_ERROR = 'Could not load older exchanges. Try again.'
const END = 'End of the log.'

const EMPTY = {
  all: {
    heading: 'No exchanges recorded yet',
    body: 'Every request from GNet and every status we send appears here from now on.',
  },
  search: {
    heading: 'No exchange with this transaction ID',
    body: 'The match is exact. Check the ID or clear the search.',
  },
  unlinked: {
    heading: 'No requests without a booking',
    body: 'Refused reservations, quotes and invalid requests appear here.',
  },
  // Both filters on: the exchange may exist as a booking, which the checkbox hides.
  searchUnlinked: {
    heading: 'No request without a booking has this transaction ID',
    body: `The match is exact. Untick "${UNLINKED_LABEL}" to see an exchange that became a booking.`,
  },
} as const

const DIRECTION_WORDS: Record<ExchangeDirection, string> = { in: 'From GNet', out: 'To GNet' }

type Page = { rows: ExchangeLogRow[]; nextCursor: string | null }
type Filters = { tx: string | null; unlinked: boolean }

const NO_FILTERS: Filters = { tx: null, unlinked: false }

function logUrl({ tx, unlinked }: Filters, cursor: string | null): string {
  const params = new URLSearchParams()
  if (tx) params.set('tx', tx)
  if (unlinked) params.set('unlinked', '1')
  if (cursor) params.set('cursor', cursor)
  const query = params.toString()
  return query ? `${LOG_API}?${query}` : LOG_API
}

async function readPage(url: string): Promise<Page> {
  const res = await fetch(url, { cache: 'no-store' })
  if (!res.ok) throw new Error(`status ${res.status}`)
  const json = (await res.json()) as Partial<Page>
  // One bad row makes the whole page unreadable: it would otherwise throw while the table renders.
  if (!Array.isArray(json?.rows) || !json.rows.every(isExchangeLogRow)) throw new Error('log_shape')
  return { rows: json.rows, nextCursor: typeof json.nextCursor === 'string' ? json.nextCursor : null }
}

export default function GnetExchangeLogPanel() {
  const [filters, setFilters] = useState<Filters>(NO_FILTERS)
  const [draft, setDraft] = useState('')
  const [rows, setRows] = useState<ExchangeLogRow[]>([])
  const [nextCursor, setNextCursor] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState(false)
  const [older, setOlder] = useState<'idle' | 'loading' | 'error'>('idle')
  // A row's detail: absent = never opened, false = hidden. It stays mounted, so its bodies are asked for once.
  const [opened, setOpened] = useState<Record<string, boolean>>({})
  const [hovered, setHovered] = useState<string | null>(null)
  const searchInput = useRef<HTMLInputElement>(null)
  // The address of the running list request: the same one is not sent twice.
  const pending = useRef<string | null>(null)
  // The number of the latest list request: the answer of an earlier one is dropped.
  const latest = useRef(0)
  // The first-page address the rows on screen belong to.
  const shownFor = useRef(LOG_API)

  /** From the newest row. A refresh keeps the rows when it fails; rows of another filter are dropped at once. */
  const load = useCallback(async (next: Filters) => {
    const url = logUrl(next, null)
    if (pending.current === url) return
    pending.current = url
    const mine = ++latest.current
    setFilters(next)
    setLoading(true)
    setLoadError(false)
    setOlder('idle')
    setOpened({})
    if (shownFor.current !== url) {
      shownFor.current = url
      setRows([])
      setNextCursor(null)
    }
    try {
      const page = await readPage(url)
      if (mine !== latest.current) return
      setRows(page.rows)
      setNextCursor(page.nextCursor)
    } catch {
      if (mine === latest.current) setLoadError(true)
    } finally {
      if (mine === latest.current) {
        pending.current = null
        setLoading(false)
      }
    }
  }, [])

  useEffect(() => {
    void load(NO_FILTERS)
  }, [load])

  async function loadOlder() {
    if (!nextCursor) return
    const url = logUrl(filters, nextCursor)
    if (pending.current === url) return
    pending.current = url
    const mine = ++latest.current
    setOlder('loading')
    try {
      const page = await readPage(url)
      if (mine !== latest.current) return
      setRows((shown) => {
        const ids = new Set(shown.map((row) => row.id))
        return [...shown, ...page.rows.filter((row) => !ids.has(row.id))]
      })
      setNextCursor(page.nextCursor)
      setOlder('idle')
    } catch {
      if (mine === latest.current) setOlder('error')
    } finally {
      if (mine === latest.current) pending.current = null
    }
  }

  // The match is exact, so nothing is searched while typing.
  function search(event: React.FormEvent) {
    event.preventDefault()
    const value = draft.trim()
    setDraft(value)
    if (!value && !filters.tx) return
    void load({ ...filters, tx: value || null })
  }

  function clearSearch() {
    setDraft('')
    // The button leaves with the search; the focus moves to the field.
    searchInput.current?.focus()
    void load({ ...filters, tx: null })
  }

  const empty =
    filters.tx && filters.unlinked
      ? EMPTY.searchUnlinked
      : filters.tx
        ? EMPTY.search
        : filters.unlinked
          ? EMPTY.unlinked
          : EMPTY.all

  return (
    <div>
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'flex-start',
          flexWrap: 'wrap',
          gap: '16px',
          marginBottom: '8px',
        }}
      >
        <p style={{ ...bodyText, color: 'var(--admin-text-muted)', maxWidth: '640px', margin: 0 }}>{HELPER}</p>
        <div style={controlRow}>
          <form onSubmit={search} style={controlRow}>
            <div style={{ width: '320px', maxWidth: '100%' }}>
              <input
                ref={searchInput}
                type="text"
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                maxLength={TRANSACTION_ID_MAX}
                placeholder={SEARCH_PLACEHOLDER}
                aria-label={SEARCH_LABEL}
                aria-describedby={SEARCH_HELP_ID}
                autoComplete="off"
                spellCheck={false}
                // inputBaseStyle removes the outline; the global focus ring is kept here.
                style={{
                  ...inputBaseStyle,
                  outline: undefined,
                  fontFamily: 'monospace',
                  fontWeight: 400,
                  letterSpacing: 'normal',
                }}
              />
              <div id={SEARCH_HELP_ID} style={captionText}>
                {SEARCH_HELP}
              </div>
            </div>
            <button type="submit" style={secondaryButton}>
              Search
            </button>
            {filters.tx && (
              <button type="button" onClick={clearSearch} style={secondaryButton}>
                Clear search
              </button>
            )}
          </form>
          <label style={checkboxRow}>
            <input
              type="checkbox"
              checked={filters.unlinked}
              onChange={(e) => void load({ ...filters, unlinked: e.target.checked })}
              style={{ width: '16px', height: '16px', accentColor: 'var(--admin-accent)' }}
            />
            {UNLINKED_LABEL}
          </label>
          <button type="button" onClick={() => void load(filters)} style={secondaryButton}>
            <RefreshCw size={16} aria-hidden="true" />
            {REFRESH}
          </button>
        </div>
      </div>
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
          <button type="button" onClick={() => void load(filters)} style={secondaryButton}>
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
                    {empty.heading}
                  </div>
                  <div style={{ margin: '8px 0 0' }}>{empty.body}</div>
                </td>
              </tr>
            ) : (
              rows.map((row) => (
                <LogRow
                  key={row.id}
                  row={row}
                  hovered={hovered === row.id}
                  onHover={(on) => setHovered(on ? row.id : null)}
                  detail={opened[row.id]}
                  onToggle={() => setOpened((o) => ({ ...o, [row.id]: !o[row.id] }))}
                />
              ))
            )}
          </tbody>
        </table>
      </div>

      {!loading && rows.length > 0 && (
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '8px', marginTop: '16px' }}>
          {older === 'error' && (
            <p role="alert" style={{ ...bodyText, color: 'var(--status-danger-fg)', margin: 0 }}>
              {OLDER_ERROR}
            </p>
          )}
          {nextCursor ? (
            <button
              type="button"
              onClick={() => void loadOlder()}
              disabled={older === 'loading'}
              style={secondaryButton}
            >
              {older === 'loading' ? 'Loading...' : OLDER}
            </button>
          ) : (
            rows.length >= PAGE_SIZE && (
              <p style={{ ...bodyText, color: 'var(--admin-text-muted)', margin: 0 }}>{END}</p>
            )
          )}
        </div>
      )}
    </div>
  )
}

function LogRow({
  row,
  hovered,
  onHover,
  detail,
  onToggle,
}: {
  row: ExchangeLogRow
  hovered: boolean
  onHover: (on: boolean) => void
  /** true = shown, false = opened once and hidden, undefined = never opened. */
  detail: boolean | undefined
  onToggle: () => void
}) {
  const result = exchangeResult(row)
  const reference = row.bookingReference
  const shown = detail === true
  const mounted = detail !== undefined
  const detailId = `gnet-log-detail-${row.id}`
  const action = shown ? 'Hide JSON' : 'Show JSON'
  return (
    <>
      <tr
        data-testid={`gnet-log-row-${row.id}`}
        onMouseEnter={() => onHover(true)}
        onMouseLeave={() => onHover(false)}
        style={{
          background: hovered ? 'var(--admin-hover)' : 'var(--admin-surface)',
          // The entry under an opened row draws its own top rule.
          borderBottom: shown ? 'none' : '1px solid var(--admin-border)',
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
        <td style={{ ...cellStyle, whiteSpace: 'nowrap' }}>
          <button
            type="button"
            onClick={onToggle}
            aria-expanded={shown}
            aria-controls={mounted ? detailId : undefined}
            aria-label={`${action}: ${exchangeKindLabel(row.kind)}, ${formatExchangeTime(row.at)}`}
            style={textButton}
          >
            {action}
          </button>
        </td>
      </tr>
      {mounted && (
        <tr id={detailId} hidden={!shown} style={{ borderBottom: '1px solid var(--admin-border)' }}>
          <td colSpan={COLUMNS.length} style={{ padding: '0 16px', background: 'var(--admin-surface)' }}>
            <ol style={{ listStyle: 'none', margin: 0, padding: 0 }}>
              <GnetExchangeEntry row={row} defaultOpen />
            </ol>
          </td>
        </tr>
      )}
    </>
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

const controlRow: React.CSSProperties = {
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'flex-start',
  gap: '8px',
}

const checkboxRow: React.CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  gap: '8px',
  minHeight: '44px',
  cursor: 'pointer',
  ...bodyText,
  color: 'var(--admin-text)',
}

const textButton: React.CSSProperties = {
  minHeight: '44px',
  minWidth: '44px',
  padding: '0 8px',
  background: 'transparent',
  border: 'none',
  cursor: 'pointer',
  ...bodyText,
  color: 'var(--admin-text)',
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
