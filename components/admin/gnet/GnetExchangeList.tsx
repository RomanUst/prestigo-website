'use client'
import React from 'react'
import { BadgeShell, type BadgeFamily } from '../StatusBadge'
import { formatExchangeDate, formatExchangeTime } from './pushTime'
import {
  exchangeKindLabel,
  exchangeResult,
  type ExchangeDirection,
  type ExchangeResult,
  type ExchangeRow,
} from '@/lib/gnet-exchange-log'

// Phase 100 plan 23 (D-28, D-29, D-31, D-24): the exchange with GNet in time order, one entry per stored exchange.
// Shared by the booking view's evidence section and the Exchange log tab. Read only. Everything that came from outside
// (message, transaction id, kind, body) renders as React text, never as markup and never as a link (T-100-94).

const CAPTION = 'Times are Prague time.'
const FOOTER = 'Statuses that are waiting or were never sent are not listed here. See GNet status delivery above.'
const ERASED_TEXT = 'Removed by a data erasure request.'
const NO_HTTP_ANSWER = 'No HTTP answer'
const LOG_UNREADABLE = 'Could not read the exchange log.'
const LOG_EMPTY = 'No exchange has been recorded yet. The log starts with the first request after this release.'
const BOOKING_EMPTY = 'No exchange recorded for this booking.'
const BEST_EFFORT = 'Recording is best effort. What was delivered is in GNet status delivery above.'

type Side = 'request' | 'answer'

const LINE_LABELS: Record<ExchangeDirection, Record<Side, string>> = {
  in: { request: 'Received', answer: 'We answered' },
  out: { request: 'We sent', answer: 'GNet answered' },
}

// A refusal is a correct answer, not a fault, so it is amber.
const RESULT_FAMILY: Record<ExchangeResult, BadgeFamily> = {
  OK: 'ok',
  Refused: 'amber',
  Error: 'danger',
  Failed: 'danger',
  'No answer': 'danger',
}

const textStyle: React.CSSProperties = {
  fontFamily: 'var(--font-montserrat)',
  fontSize: 'var(--admin-fs-body)',
  color: 'var(--admin-text)',
  lineHeight: 1.5,
  overflowWrap: 'anywhere',
}
const mutedText: React.CSSProperties = { ...textStyle, color: 'var(--admin-text-muted)', margin: 0 }
const mutedLabel: React.CSSProperties = { ...mutedText, fontSize: 'var(--admin-fs-label)' }
const lineStyle: React.CSSProperties = { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px' }

function byTimeThenId(a: ExchangeRow, b: ExchangeRow): number {
  const byTime = Date.parse(a.at) - Date.parse(b.at)
  if (byTime) return byTime
  // Stored times carry microseconds, which Date.parse drops.
  if (a.at !== b.at) return a.at < b.at ? -1 : 1
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
}

export interface GnetExchangeEntryProps {
  row: ExchangeRow
}

/** One stored exchange. An `li`: the caller provides the list around it. */
export function GnetExchangeEntry({ row }: GnetExchangeEntryProps) {
  const labels = LINE_LABELS[row.direction]
  const result = exchangeResult(row)

  function line(side: Side) {
    return (
      <div style={lineStyle}>
        <span>{labels[side]}</span>
        {side === 'answer' && (
          <>
            <span style={{ fontVariantNumeric: 'tabular-nums' }}>
              {row.httpStatus === null ? NO_HTTP_ANSWER : `HTTP ${row.httpStatus}`}
            </span>
            <BadgeShell family={RESULT_FAMILY[result]} label={result} />
          </>
        )}
        {row.erased && <span style={mutedText}>{ERASED_TEXT}</span>}
      </div>
    )
  }

  return (
    <li
      data-testid={`gnet-exchange-${row.id}`}
      style={{
        ...textStyle,
        borderTop: '1px solid var(--admin-border)',
        padding: '16px 0',
        display: 'flex',
        flexDirection: 'column',
        gap: '8px',
      }}
    >
      <div style={{ ...lineStyle, alignItems: 'baseline' }}>
        <time dateTime={row.at} style={{ ...mutedLabel, fontVariantNumeric: 'tabular-nums' }}>
          {formatExchangeTime(row.at)}
        </time>
        <span style={{ fontWeight: 'var(--admin-fw-strong)' }}>{exchangeKindLabel(row.kind)}</span>
      </div>
      {line('request')}
      {line('answer')}
      {!row.erased && row.message && <p style={mutedText}>{row.message}</p>}
    </li>
  )
}

export interface GnetExchangeListProps {
  /** null when the log could not be read, which is not the same as no exchange. */
  rows: ExchangeRow[] | null
  /** The day of the oldest row of the log, 'YYYY-MM-DD'; null when the log has no row. */
  logStartsOn: string | null
  /** Ends the list's test id; the booking id on the booking view. */
  idSuffix: string
  /** When the booking was made. Without it an empty list says the booking is older than the log. */
  bookingCreatedAt?: string | null
}

function emptyText(logStartsOn: string | null, bookingCreatedAt: string | null | undefined) {
  if (logStartsOn === null) return <p style={mutedText}>{LOG_EMPTY}</p>
  // A booking made on the first day of the log or later is not called older than the log.
  const madeSince =
    !!bookingCreatedAt && Date.parse(formatExchangeDate(bookingCreatedAt)) >= Date.parse(formatExchangeDate(logStartsOn))
  if (!madeSince) {
    return (
      <p style={mutedText}>
        {`No exchange recorded. The log starts on ${formatExchangeDate(logStartsOn)}; this booking is older.`}
      </p>
    )
  }
  return (
    <>
      <p style={{ ...mutedText, color: 'var(--admin-text)' }}>{BOOKING_EMPTY}</p>
      <p style={mutedText}>{BEST_EFFORT}</p>
    </>
  )
}

export function GnetExchangeList({ rows, logStartsOn, idSuffix, bookingCreatedAt }: GnetExchangeListProps) {
  const sorted = rows ? [...rows].sort(byTimeThenId) : null

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
      {sorted === null ? (
        <p style={{ ...mutedText, color: 'var(--status-danger-fg)' }}>{LOG_UNREADABLE}</p>
      ) : sorted.length === 0 ? (
        emptyText(logStartsOn, bookingCreatedAt)
      ) : (
        <>
          <p style={mutedLabel}>{CAPTION}</p>
          <p style={mutedLabel}>
            {sorted.length === 1 ? '1 exchange.' : `${sorted.length} exchanges, oldest first.`}
          </p>
          <ol data-testid={`gnet-exchange-list-${idSuffix}`} style={{ listStyle: 'none', margin: 0, padding: 0 }}>
            {sorted.map((row) => (
              <GnetExchangeEntry key={row.id} row={row} />
            ))}
          </ol>
        </>
      )}
      <p style={mutedLabel}>{FOOTER}</p>
    </div>
  )
}
