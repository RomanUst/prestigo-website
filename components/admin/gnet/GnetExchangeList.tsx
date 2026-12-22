'use client'
import React, { useCallback, useEffect, useRef, useState } from 'react'
import { Check, Copy } from 'lucide-react'
import { BadgeShell, type BadgeFamily } from '../StatusBadge'
import { formatExchangeDate, formatExchangeTime, pragueDay } from './pushTime'
import {
  exchangeKindLabel,
  exchangeResult,
  NOT_STORED_MARKER,
  REDACTED_MARKER,
  type BodyView,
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
export const NO_HTTP_ANSWER = 'No HTTP answer'
const LOG_UNREADABLE = 'Could not read the exchange log.'
const LOG_EMPTY = 'No exchange has been recorded yet. The log starts with the first request after this release.'
const BOOKING_EMPTY = 'No exchange recorded for this booking.'
const BEST_EFFORT = 'Recording is best effort. What was delivered is in GNet status delivery above.'

const SHOW = 'Show JSON'
const HIDE = 'Hide JSON'
const LOADING = 'Loading JSON...'
const LOAD_ERROR = 'Could not load this JSON.'
const TRY_AGAIN = 'Try again'
const NO_BODY = 'No body recorded.'
const COPY_LABELS = { idle: 'Copy JSON', copied: 'Copied', failed: 'Copy failed' } as const
const LEGENDS = [
  [REDACTED_MARKER, `${REDACTED_MARKER} is a value that looked like a credential. It was not stored.`],
  [
    NOT_STORED_MARKER,
    `${NOT_STORED_MARKER} is a passenger or contact value. It is not kept for a request that did not become a booking.`,
  ],
] as const

type Side = 'request' | 'answer'

/** What the one-exchange route answers once a JSON was asked for. */
type Bodies =
  | { status: 'idle' | 'loading' | 'error' }
  | { status: 'loaded'; request: BodyView; answer: BodyView }

const LINE_LABELS: Record<ExchangeDirection, Record<Side, string>> = {
  in: { request: 'Received', answer: 'We answered' },
  out: { request: 'We sent', answer: 'GNet answered' },
}

// A refusal is a correct answer, not a fault, so it is amber.
export const RESULT_FAMILY: Record<ExchangeResult, BadgeFamily> = {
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

const buttonStyle: React.CSSProperties = {
  minHeight: '44px',
  minWidth: '44px',
  padding: '0 16px',
  display: 'inline-flex',
  alignItems: 'center',
  gap: '8px',
  background: 'transparent',
  border: '1px solid var(--admin-border)',
  borderRadius: 'var(--admin-radius-md)',
  color: 'var(--admin-text)',
  fontFamily: 'var(--font-montserrat)',
  fontSize: 'var(--admin-fs-body)',
  cursor: 'pointer',
}
const jsonStyle: React.CSSProperties = {
  alignSelf: 'stretch',
  margin: 0,
  padding: '16px',
  maxHeight: '320px',
  overflow: 'auto',
  whiteSpace: 'pre-wrap',
  overflowWrap: 'anywhere',
  fontFamily: 'monospace',
  fontSize: 'var(--admin-fs-label)',
  lineHeight: 1.5,
  color: 'var(--admin-text)',
  background: 'var(--admin-input-bg)',
  border: '1px solid var(--admin-border)',
  borderRadius: 'var(--admin-radius-md)',
}
const boxStyle: React.CSSProperties = { display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: '8px' }

const BODY_STATES: readonly string[] = ['json', 'none', 'too_large', 'erased'] satisfies BodyView['state'][]

function isBodyView(value: unknown): value is BodyView {
  return !!value && typeof value === 'object' && BODY_STATES.includes((value as { state?: unknown }).state as string)
}

function CopyButton({ text, subject }: { text: string; subject: string }) {
  const [state, setState] = useState<keyof typeof COPY_LABELS>('idle')
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])

  async function copy() {
    let next: 'copied' | 'failed' = 'copied'
    try {
      await navigator.clipboard.writeText(text)
    } catch {
      next = 'failed'
    }
    setState(next)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => setState('idle'), 2000)
  }

  const Icon = state === 'copied' ? Check : Copy
  return (
    <button
      type="button"
      onClick={() => void copy()}
      aria-label={`${COPY_LABELS[state]}: ${subject}`}
      style={buttonStyle}
    >
      <Icon size={16} aria-hidden="true" />
      {COPY_LABELS[state]}
    </button>
  )
}

/** One body of an exchange. The only way a stored body reaches the page is as the text child of the pre (T-100-94). */
function BodyBox({ view, testId, subject }: { view: BodyView; testId: string; subject: string }) {
  if (view.state === 'none') return <p style={mutedText}>{NO_BODY}</p>
  if (view.state === 'too_large') {
    return <p style={mutedText}>{`Too large to store (${view.bytes} bytes). Not recorded.`}</p>
  }
  if (view.state === 'erased') return <p style={mutedText}>{ERASED_TEXT}</p>

  // A long answer of GNet is stored as cut text, not as JSON: it is shown as it is.
  const text = typeof view.value === 'string' ? view.value : JSON.stringify(view.value, null, 2)
  return (
    <>
      <pre data-testid={testId} tabIndex={0} aria-label={`JSON: ${subject}`} style={jsonStyle}>
        {text}
      </pre>
      <CopyButton text={text} subject={subject} />
      {LEGENDS.filter(([marker]) => text.includes(marker)).map(([marker, legend]) => (
        <p key={marker} style={mutedLabel}>
          {legend}
        </p>
      ))}
    </>
  )
}

function byTimeThenId(a: ExchangeRow, b: ExchangeRow): number {
  const byTime = Date.parse(a.at) - Date.parse(b.at)
  if (byTime) return byTime
  // Stored times carry microseconds, which Date.parse drops.
  if (a.at !== b.at) return a.at < b.at ? -1 : 1
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
}

export interface GnetExchangeEntryProps {
  row: ExchangeRow
  /** Both boxes open on mount and the bodies are asked for at once (the row detail of the log tab). */
  defaultOpen?: boolean
}

/** One stored exchange. An `li`: the caller provides the list around it. */
export function GnetExchangeEntry({ row, defaultOpen = false }: GnetExchangeEntryProps) {
  const labels = LINE_LABELS[row.direction]
  const result = exchangeResult(row)
  const kind = exchangeKindLabel(row.kind)
  const time = formatExchangeTime(row.at)
  const [open, setOpen] = useState<Record<Side, boolean>>({ request: defaultOpen, answer: defaultOpen })
  const [bodies, setBodies] = useState<Bodies>({ status: 'idle' })
  // One request at a time; a second press before React re-renders must not send another.
  const inFlight = useRef(false)

  // One request brings both bodies of the row, so a run of exchanges stays light until a JSON is asked for.
  const load = useCallback(async () => {
    if (inFlight.current) return
    inFlight.current = true
    setBodies({ status: 'loading' })
    try {
      const res = await fetch(`/api/admin/gnet/exchange-log/${encodeURIComponent(row.id)}`, { cache: 'no-store' })
      if (!res.ok) throw new Error('exchange_fetch_failed')
      const data = await res.json()
      if (!isBodyView(data?.request) || !isBodyView(data?.answer)) throw new Error('exchange_shape')
      setBodies({ status: 'loaded', request: data.request, answer: data.answer })
    } catch {
      setBodies({ status: 'error' })
    } finally {
      inFlight.current = false
    }
  }, [row.id])

  useEffect(() => {
    if (defaultOpen && !row.erased) void load()
  }, [defaultOpen, row.erased, load])

  function toggle(side: Side) {
    const next = !open[side]
    setOpen((o) => ({ ...o, [side]: next }))
    if (next && bodies.status === 'idle') void load()
  }

  function subject(side: Side) {
    return `${labels[side]}, ${kind}, ${time}`
  }

  const boxId = (side: Side) => `gnet-exchange-box-${row.id}-${side}`

  function content(side: Side) {
    if (bodies.status === 'loaded') {
      return (
        <BodyBox view={bodies[side]} testId={`gnet-exchange-json-${row.id}-${side}`} subject={subject(side)} />
      )
    }
    if (bodies.status === 'error') {
      return (
        <>
          <p role="alert" style={{ ...mutedText, color: 'var(--status-danger-fg)' }}>
            {LOAD_ERROR}
          </p>
          <button type="button" onClick={() => void load()} style={buttonStyle}>
            {TRY_AGAIN}
          </button>
        </>
      )
    }
    return <p style={mutedText}>{LOADING}</p>
  }

  function line(side: Side) {
    const action = open[side] ? HIDE : SHOW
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
        {row.erased ? (
          <span style={mutedText}>{ERASED_TEXT}</span>
        ) : (
          <button
            type="button"
            onClick={() => toggle(side)}
            aria-expanded={open[side]}
            aria-controls={boxId(side)}
            aria-label={`${action}: ${subject(side)}`}
            style={buttonStyle}
          >
            {action}
          </button>
        )}
      </div>
    )
  }

  function box(side: Side) {
    if (row.erased) return null
    return (
      <div id={boxId(side)} hidden={!open[side]}>
        {open[side] && <div style={boxStyle}>{content(side)}</div>}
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
          {time}
        </time>
        <span style={{ fontWeight: 'var(--admin-fw-strong)' }}>{kind}</span>
      </div>
      {line('request')}
      {box('request')}
      {line('answer')}
      {!row.erased && row.message && <p style={mutedText}>{row.message}</p>}
      {box('answer')}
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
  if (!bookingCreatedAt || pragueDay(bookingCreatedAt) < logStartsOn) {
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
