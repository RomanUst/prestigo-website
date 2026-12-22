'use client'
import { useState, useCallback, useEffect, useRef } from 'react'
import { StatusBadge } from './StatusBadge'
import { DISPLAY_NOTE_SCOPES, noteCaption, type DisplayNoteScope } from '@/lib/reservation-display'
import { officeFieldLabel } from '@/lib/gnet-partner-change'

// Local type — deliberately NOT imported from types/database.types.ts (stale, Pitfall 1).
interface AuditRow {
  id: string
  field: string
  old_value: string | null
  new_value: string | null
  operator_id: string | null
  changed_at: string
  notified: boolean
  /** Migration 116: 'gnet_partner' for a row a partner request wrote, NULL for an office row. */
  source?: string | null
}

// Phase 99 (D-15): the partner shares the feed with the office and is named as the author. No "Notified" badge on these
// rows: they carry notified = false although the driver is told by push and email (Pitfall 8).
const PARTNER_SOURCE = 'gnet_partner'
const PARTNER_AUTHOR = 'Partner (GNet)'
// The office's "Reviewed" press (D-15, D-16). It is an office row, but it records a press and not a change: there is
// nobody to notify, so it carries no badge either.
const REVIEWED_FIELD = 'partner_reviewed'

interface BookingChangeHistoryProps {
  bookingId: string
  /** Bumped by the parent after something changed the rows (e.g. a resent confirmation marked them notified). */
  refreshKey?: number
}

type FetchState = 'idle' | 'loading' | 'loaded' | 'error'

const FIELD_LABELS: Record<string, string> = {
  pickup_date: 'Pickup date',
  pickup_time: 'Pickup time',
  client_first_name: 'First name',
  client_last_name: 'Last name',
  client_email: 'Email',
  client_phone: 'Phone',
  flight_number: 'Flight number',
  vehicle_class: 'Vehicle',
  origin_address: 'From',
  destination_address: 'To',
  distance_km: 'Distance (km)',
  amount_czk: 'Total price',
  // Phase 91: airport pickups store the landing and the minutes between landing and pickup (IN-01).
  landing_date: 'Landing date',
  landing_time: 'Landing time',
  pickup_offset_min: 'Minutes after landing',
  // Phase 98: the assigned vehicle changed, the vehicle switch-off took the driver and vehicle off the trip, and the
  // office sent a corrected CLOSE to GNet.
  vehicle: 'Vehicle',
  fleet_release: 'Driver and vehicle removed',
  gnet_close_correct: 'Corrected close',
}

const NOTE_VISIBILITY_PREFIX = 'note_visibility:'

// Phase 96 (NOTE-02): 'note_visibility:driver' -> 'Driver visibility of driver note'; stop notes carry the position
// ('note_visibility:stop:2' -> 'Driver visibility of stop 2 note'). Values stay 'on' / 'off'.
function humanizeField(field: string): string {
  if (field.startsWith(NOTE_VISIBILITY_PREFIX)) {
    const [scope, position] = field.slice(NOTE_VISIBILITY_PREFIX.length).split(':')
    if ((DISPLAY_NOTE_SCOPES as ReadonlyArray<string>).includes(scope)) {
      const stop = scope === 'stop' && position !== undefined ? Number(position) : null
      const caption = noteCaption(scope as DisplayNoteScope, Number.isInteger(stop) ? stop : null, 'office', null)
      return `Driver visibility of ${caption.toLowerCase()}`
    }
  }
  // Phase 99 (D-15): the names a partner request writes come from the shared vocabulary; an unknown one prints as is.
  return FIELD_LABELS[field] ?? officeFieldLabel(field)
}

function formatTimestamp(iso: string): string {
  const parsed = new Date(iso)
  if (Number.isNaN(parsed.getTime())) return iso
  // Prague time, like the Partner changes block and the partner chips on the same screen.
  return parsed.toLocaleString('en-GB', {
    timeZone: 'Europe/Prague',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}

interface HistoryGroup {
  changedAt: string
  operatorId: string | null
  source: string | null
  rows: AuditRow[]
}

// Group rows sharing one changed_at (one PATCH -> N field-change rows -> 1 header),
// ordered newest-first (D-10).
function groupRows(rows: AuditRow[]): HistoryGroup[] {
  const byTimestamp = new Map<string, AuditRow[]>()
  for (const row of rows) {
    const bucket = byTimestamp.get(row.changed_at)
    if (bucket) bucket.push(row)
    else byTimestamp.set(row.changed_at, [row])
  }
  const groups: HistoryGroup[] = Array.from(byTimestamp.entries()).map(([changedAt, groupRows]) => ({
    changedAt,
    operatorId: groupRows[0]?.operator_id ?? null,
    source: groupRows[0]?.source ?? null,
    rows: groupRows,
  }))
  groups.sort((a, b) => new Date(b.changedAt).getTime() - new Date(a.changedAt).getTime())
  return groups
}

export function BookingChangeHistory({ bookingId, refreshKey = 0 }: BookingChangeHistoryProps) {
  const [status, setStatus] = useState<FetchState>('idle')
  const [rows, setRows] = useState<AuditRow[]>([])
  const hasFetchedRef = useRef(false)

  const fetchHistory = useCallback(async () => {
    setStatus('loading')
    try {
      const res = await fetch(`/api/admin/bookings/${bookingId}/audit-log`)
      if (!res.ok) throw new Error('audit_log_fetch_failed')
      const data = await res.json()
      setRows(Array.isArray(data.rows) ? data.rows : [])
      setStatus('loaded')
    } catch {
      setStatus('error')
    }
  }, [bookingId])

  // Lazy fetch: this component is only mounted when the admin expands the
  // booking row (Plan 05 owns that mount gate). On its own mount, fetch once
  // — guarded so it never refetches on a parent re-render (D-11 / Pitfall 4).
  useEffect(() => {
    if (hasFetchedRef.current) return
    hasFetchedRef.current = true
    fetchHistory()
  }, [fetchHistory])

  // Refetch when the parent signals a change (never on the initial mount: the effect above covers that).
  const lastRefreshKeyRef = useRef(refreshKey)
  useEffect(() => {
    if (lastRefreshKeyRef.current === refreshKey) return
    lastRefreshKeyRef.current = refreshKey
    fetchHistory()
  }, [refreshKey, fetchHistory])

  const handleRetry = useCallback(() => {
    fetchHistory()
  }, [fetchHistory])

  const groups = groupRows(rows)

  return (
    <div
      style={{
        background: 'var(--anthracite-mid)',
        padding: 16,
        maxHeight: 240,
        overflowY: 'auto',
        fontFamily: 'var(--font-montserrat)',
      }}
    >
      {status === 'loading' && (
        <span style={{ fontSize: 11, color: 'var(--warmgrey)' }}>Loading history…</span>
      )}

      {status === 'error' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, alignItems: 'flex-start' }}>
          <span style={{ fontSize: 11, color: 'var(--status-danger-fg)' }}>
            Couldn't load change history — try again.
          </span>
          <button
            type="button"
            onClick={handleRetry}
            style={{
              border: '1px solid var(--copper)',
              color: 'var(--copper)',
              background: 'transparent',
              borderRadius: 2,
              padding: '4px 8px',
              fontFamily: 'var(--font-montserrat)',
              fontSize: 11,
              fontWeight: 600,
              letterSpacing: '0.12em',
              textTransform: 'uppercase',
              cursor: 'pointer',
            }}
          >
            Retry
          </button>
        </div>
      )}

      {status === 'loaded' && rows.length === 0 && (
        <div>
          <div style={{ fontSize: 13, color: 'var(--offwhite)', lineHeight: 1.5 }}>
            No changes recorded yet.
          </div>
          <div style={{ fontSize: 11, color: 'var(--warmgrey)', marginTop: 4 }}>
            Edits to this booking will appear here.
          </div>
        </div>
      )}

      {status === 'loaded' && rows.length > 0 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          {groups.map(group => (
            <div key={group.changedAt}>
              <div
                style={{
                  fontSize: 11,
                  textTransform: 'uppercase',
                  letterSpacing: '0.25em',
                  color: 'var(--copper-light)',
                  marginBottom: 8,
                }}
              >
                {formatTimestamp(group.changedAt)} ·{' '}
                {group.source === PARTNER_SOURCE ? PARTNER_AUTHOR : (group.operatorId ?? 'Unknown operator')}
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {group.rows.map(row => (
                  <div
                    key={row.id}
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'flex-start',
                      gap: 8,
                      flexWrap: 'wrap',
                    }}
                  >
                    <span
                      style={{
                        fontSize: 13,
                        color: 'var(--offwhite)',
                        lineHeight: 1.5,
                        wordBreak: 'break-word',
                        flex: '1 1 auto',
                      }}
                    >
                      {humanizeField(row.field)}: {row.old_value || '—'} → {row.new_value || '—'}
                    </span>
                    {row.source !== PARTNER_SOURCE && row.field !== REVIEWED_FIELD && (
                      <StatusBadge
                        variant={row.notified ? 'active' : 'inactive'}
                        label={row.notified ? 'Notified' : 'Not notified'}
                      />
                    )}
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
