'use client'
import React, { useEffect, useRef, useState } from 'react'
import { BadgeShell, type BadgeFamily } from '../StatusBadge'
import { VEHICLE_UNREAD_TEXT, type AdminBooking } from '../bookingTypes'
import { GnetCloseTripDialog } from './GnetCloseTripDialog'
import { GnetPositionLine } from './GnetPositionLine'
import { formatPushTime } from './pushTime'
import { formatCloseAmount } from '@/lib/gnet-close-lines'
import type { CloseChip, CloseVersionView } from '@/lib/gnet-close-data'
import {
  DECLINE_REASON_LABELS,
  REFUSED_CANCEL_TEXT,
  exchangeClosedLine,
  partnerVersusOursLine,
  type GnetPushSummary,
} from '@/lib/gnet-push-state'

// Phase 97 plan 09 (STAT-10, D-09, D-12): the "GNet exchange" field of a partner booking. It tells the office which status
// code did not reach the partner, why and when the next attempt is, how many codes wait behind it, and offers Send again.
// Presentational over the push summary the list API attaches (booking.gnet.push). Every string that came from outside (the
// GNet error text) renders as React text, never as markup (T-97-31).

const wrapText: React.CSSProperties = { overflowWrap: 'anywhere' }
const mutedLabel: React.CSSProperties = { fontSize: 'var(--admin-fs-label)', color: 'var(--admin-text-muted)' }
const dangerText: React.CSSProperties = { color: 'var(--status-danger-fg)', ...wrapText }

const RESEND_ERROR = 'Could not send again. Try again in a moment.'

// Kept as a named export of this module for its importers; the implementation is shared with the close dialog.
export { formatPushTime }

function plural(n: number, one: string, many: string): string {
  return n === 1 ? one : many
}

function failureLine(failed: NonNullable<GnetPushSummary['failed']>): string {
  const parts: string[] = [`${failed.code} did not reach GNet.`]
  if (failed.at && failed.error) parts.push(`Failed at ${formatPushTime(failed.at)}: ${failed.error}.`)
  else if (failed.at) parts.push(`Failed at ${formatPushTime(failed.at)}.`)
  else if (failed.error) parts.push(`${failed.error}.`)
  if (failed.exhausted) {
    parts.push('Automatic retries stopped. Use Send again.')
  } else if (failed.nextAttemptAt) {
    parts.push(
      `Next attempt at ${formatPushTime(failed.nextAttemptAt)} (${failed.retriesLeft} ${plural(failed.retriesLeft, 'retry', 'retries')} left).`,
    )
  }
  return parts.join(' ')
}

// Phase 98 (D-21, D-22): the GNet block also lists every CLOSE version that was sent, offers a corrected CLOSE while the
// 30-day window is open, and says when the partner trip has a driver but no vehicle (the partner gets no vehicle details).
const CHIPS: Record<CloseChip, { label: string; family: BadgeFamily }> = {
  in_force: { label: 'In force', family: 'ok' },
  replaced: { label: 'Replaced', family: 'neutral' },
  not_delivered: { label: 'Not delivered yet', family: 'amber' },
  replaced_before_sending: { label: 'Replaced before sending', family: 'neutral' },
}

const money = (eur: number) => formatCloseAmount(Math.round(eur * 100))

const versionRowStyle: React.CSSProperties = {
  display: 'flex',
  justifyContent: 'space-between',
  gap: '16px',
  ...wrapText,
}

function CloseVersionRow({ bookingId, version }: { bookingId: string; version: CloseVersionView }) {
  const chip = CHIPS[version.chip] ?? CHIPS.not_delivered
  // A legacy close (one stored total, no lines) shows its total only.
  const legacy = version.createdBy === 'legacy'
  const actor = version.createdBy && !legacy ? `, by ${version.createdBy}` : ''
  return (
    <div
      data-testid={`gnet-close-version-${bookingId}-${version.version}`}
      style={{
        borderTop: '1px solid var(--admin-border)',
        padding: '16px 0',
        display: 'flex',
        flexDirection: 'column',
        gap: '8px',
      }}
    >
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px' }}>
        <span style={{ fontWeight: 'var(--admin-fw-strong)' }}>{`Version ${version.version}`}</span>
        <BadgeShell family={chip.family} label={chip.label} />
        {version.createdAt && <span style={mutedLabel}>{`${formatPushTime(version.createdAt)}${actor}`}</span>}
      </div>
      <dl style={{ margin: 0, display: 'flex', flexDirection: 'column', gap: '4px' }}>
        {!legacy && (
          <div style={versionRowStyle}>
            <dt>Base fare</dt>
            <dd style={amountStyle}>{money(version.baseEur)}</dd>
          </div>
        )}
        {!legacy &&
          version.lines
            .filter((line) => line.amountEur > 0)
            .map((line) => (
              <div key={line.kind === 'pickup' ? 'pickup' : `stop-${line.position}`} style={versionRowStyle}>
                <dt>
                  {line.kind === 'pickup'
                    ? `Waiting at pickup, ${line.chargedMinutes} min`
                    : `Waiting at stop ${line.position}, ${line.chargedMinutes} min`}
                </dt>
                <dd style={amountStyle}>{money(line.amountEur)}</dd>
              </div>
            ))}
        <div style={{ ...versionRowStyle, fontWeight: 'var(--admin-fw-strong)' }}>
          <dt>Total</dt>
          <dd style={amountStyle}>{money(version.totalEur)}</dd>
        </div>
      </dl>
    </div>
  )
}

export interface GnetPushBlockProps {
  booking: Pick<
    AdminBooking,
    // booking_source is read by the position line, which shows nothing for any booking but a partner one.
    'id' | 'status' | 'booking_source' | 'gnet' | 'driver_id' | 'trip_vehicle' | 'trip_vehicle_unread'
  >
  onPatched: (id: string, patch: Partial<AdminBooking>) => void
}

export function GnetPushBlock({ booking, onPatched }: GnetPushBlockProps) {
  const id = booking.id
  const push = booking.gnet?.push ?? null
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [dialogOpen, setDialogOpen] = useState(false)
  const [dialogMode, setDialogMode] = useState<'close' | 'correct'>('close')
  // The CLOSE versions, loaded lazily once the exchange is closed (or a CLOSE is queued). reloadKey forces a fresh read
  // after a close or a correction was sent from this block.
  const [versions, setVersions] = useState<CloseVersionView[] | null>(null)
  const [reloadKey, setReloadKey] = useState(0)
  // A second click before React re-renders must not send a second request.
  const inFlight = useRef(false)

  function patchPush(next: GnetPushSummary | null) {
    // The row of a partner booking always carries its gnet snapshot; without one there is nothing to attach a summary to.
    if (!booking.gnet) return
    onPatched(id, { gnet: { ...booking.gnet, push: next } })
  }

  async function resend() {
    if (inFlight.current) return
    inFlight.current = true
    setSending(true)
    setError(null)
    try {
      const res = await fetch(`/api/admin/bookings/${id}/gnet-resend`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      })
      const data = await res.json().catch(() => ({}))
      if (res.ok) {
        patchPush((data?.push ?? null) as GnetPushSummary | null)
        return
      }
      setError(typeof data?.error === 'string' && data.error ? data.error : RESEND_ERROR)
    } catch {
      setError(RESEND_ERROR)
    } finally {
      inFlight.current = false
      setSending(false)
    }
  }

  const closed = push?.exchangeClosed ?? null
  const closedByClose = closed?.code === 'CLOSE'
  const wantsVersions = closedByClose || !!push?.closeRequested
  const versionsSignature = `${closed?.at ?? ''}|${push?.lastDelivered?.at ?? ''}|${push?.waiting ?? 0}|${push?.failed?.at ?? ''}`

  useEffect(() => {
    if (!wantsVersions) return
    let cancelled = false
    void (async () => {
      try {
        const res = await fetch(`/api/admin/bookings/${id}/gnet-close`, { cache: 'no-store' })
        if (!res.ok) return
        const data = await res.json()
        if (!cancelled && Array.isArray(data?.versions)) setVersions(data.versions as CloseVersionView[])
      } catch {
        // The list is an extra: the closed line above already says what matters.
      }
    })()
    return () => {
      cancelled = true
    }
  }, [id, wantsVersions, versionsSignature, reloadKey])

  const shownVersions = wantsVersions && versions && versions.length > 0 ? [...versions].sort((x, y) => y.version - x.version) : []
  const partnerLine = push ? partnerVersusOursLine(push.furthestDelivered, booking.status) : null
  // A closed exchange offers Send again only for a failed correction (D-21).
  const canResend = !!push && push.canResend && (!closed || push.failed !== null)
  const canCorrect = !!push && closedByClose && push.correctionOpen
  const canClose = !!push && push.awaitingClose && !push.closeRequested && !closed
  const awaitingClose = !!push && push.awaitingClose && !closed

  function failureBlock(failed: NonNullable<GnetPushSummary['failed']>, waiting: number) {
    return (
      <div data-testid={`gnet-push-failure-${id}`} style={dangerText}>
        {failureLine(failed)}
        {waiting > 1 && (
          <>
            {' '}
            {waiting - 1} more {plural(waiting - 1, 'code', 'codes')} waiting behind it.
          </>
        )}
      </div>
    )
  }

  return (
    <div
      data-testid={`gnet-push-block-${id}`}
      style={{ display: 'flex', flexDirection: 'column', gap: '8px', ...wrapText }}
    >
      {push === null ? (
        <span style={mutedLabel}>GNet exchange status unavailable.</span>
      ) : (
        <>
          {closed ? (
            <span data-testid={`gnet-push-closed-${id}`}>{exchangeClosedLine(closed, formatPushTime)}</span>
          ) : push.failed ? (
            failureBlock(push.failed, push.waiting)
          ) : push.lastDelivered ? (
            <span>
              Last code sent: {push.lastDelivered.code}, {formatPushTime(push.lastDelivered.at)}.
            </span>
          ) : (
            <span style={mutedLabel}>Nothing sent to GNet yet.</span>
          )}
          {closed && push.failed && failureBlock(push.failed, push.waiting)}
          {push.refusedCancel && (
            <div data-testid={`gnet-push-refused-cancel-${id}`} style={dangerText}>
              {REFUSED_CANCEL_TEXT}
            </div>
          )}
          {partnerLine && <span data-testid={`gnet-push-partner-${id}`}>{partnerLine}</span>}
          {/* Phase 100: a failed read also leaves trip_vehicle null, and it must not read as "not chosen". */}
          {booking.driver_id &&
            booking.trip_vehicle === null &&
            (booking.trip_vehicle_unread ? (
              <span data-testid={`gnet-push-vehicle-unread-${id}`} style={mutedLabel}>
                {VEHICLE_UNREAD_TEXT}
              </span>
            ) : (
              <span data-testid={`gnet-push-no-vehicle-${id}`} style={mutedLabel}>
                Vehicle: not chosen. GNet has no vehicle details.
              </span>
            ))}
          {(push.declined || awaitingClose) && (
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px' }}>
              {push.declined && (
                <div data-testid={`gnet-push-declined-${id}`} style={{ display: 'flex', flexDirection: 'column', gap: '4px', ...wrapText }}>
                  <span>
                    <BadgeShell family="danger" label="Declined by us" />
                  </span>
                  <span>{DECLINE_REASON_LABELS[push.declined.reasonCode] ?? push.declined.reasonCode}</span>
                  {push.declined.comment && <span style={{ ...mutedLabel, ...wrapText }}>{push.declined.comment}</span>}
                </div>
              )}
              {awaitingClose && (
                <span data-testid={`gnet-push-awaiting-close-${id}`}>
                  <BadgeShell family="amber" label="Awaiting close" />
                </span>
              )}
            </div>
          )}
          {(canResend || canClose) && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
              {canResend && (
                <button
                  type="button"
                  data-testid={`gnet-push-resend-${id}`}
                  onClick={(e) => {
                    e.stopPropagation()
                    void resend()
                  }}
                  disabled={sending}
                  style={{ ...actionButton, cursor: sending ? 'not-allowed' : 'pointer', opacity: sending ? 0.6 : 1 }}
                >
                  {sending ? 'Sending...' : 'Send again'}
                </button>
              )}
              {canClose && (
                <button
                  type="button"
                  data-testid={`gnet-push-close-${id}`}
                  onClick={(e) => {
                    e.stopPropagation()
                    setDialogMode('close')
                    setDialogOpen(true)
                  }}
                  style={{ ...actionButton, cursor: 'pointer' }}
                >
                  Close trip
                </button>
              )}
            </div>
          )}
          {error && (
            <div role="alert" data-testid={`gnet-push-error-${id}`} style={dangerText}>
              {error}
            </div>
          )}
          {shownVersions.length > 0 && (
            <div data-testid={`gnet-close-versions-${id}`} style={{ display: 'flex', flexDirection: 'column' }}>
              <span style={{ fontSize: 'var(--admin-fs-label)', fontWeight: 'var(--admin-fw-strong)', color: 'var(--admin-text-muted)' }}>
                Close versions
              </span>
              <CloseVersionRow bookingId={id} version={shownVersions[0]} />
              {shownVersions.length > 1 && (
                <details style={{ borderTop: '1px solid var(--admin-border)' }}>
                  <summary style={{ cursor: 'pointer', minHeight: '44px', display: 'flex', alignItems: 'center' }}>
                    {`Earlier versions (${shownVersions.length - 1})`}
                  </summary>
                  {shownVersions.slice(1).map((version) => (
                    <CloseVersionRow key={version.version} bookingId={id} version={version} />
                  ))}
                </details>
              )}
            </div>
          )}
          {canCorrect && push.correctableUntil && (
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: '4px' }}>
              <button
                type="button"
                data-testid={`gnet-push-correct-${id}`}
                onClick={(e) => {
                  e.stopPropagation()
                  setDialogMode('correct')
                  setDialogOpen(true)
                }}
                style={{ ...actionButton, cursor: 'pointer' }}
              >
                Correct close
              </button>
              <span data-testid={`gnet-push-correct-until-${id}`} style={mutedLabel}>
                {`You can correct this until ${formatPushTime(push.correctableUntil)}.`}
              </span>
            </div>
          )}
          {closedByClose && !push.correctionOpen && push.correctableUntil && (
            <span data-testid={`gnet-push-corrections-ended-${id}`} style={mutedLabel}>
              {`Corrections ended ${formatPushTime(push.correctableUntil)}. The exchange is closed.`}
            </span>
          )}
          {(canClose || canCorrect) && (
            <GnetCloseTripDialog
              booking={{ id }}
              mode={dialogMode}
              open={dialogOpen}
              onClose={() => setDialogOpen(false)}
              onDone={(next) => {
                setDialogOpen(false)
                patchPush(next)
                setReloadKey((k) => k + 1)
              }}
            />
          )}
        </>
      )}
      {/* Phase 101 (D-30): outside the branch above, so a failed read of the push ledger does not hide it. */}
      <GnetPositionLine booking={booking} />
    </div>
  )
}

const actionButton: React.CSSProperties = {
  minHeight: '44px',
  padding: '0 24px',
  background: 'transparent',
  border: '1px solid var(--admin-accent)',
  color: 'var(--admin-accent)',
  borderRadius: 'var(--admin-radius-md)',
  fontFamily: 'var(--font-montserrat)',
  fontSize: 'var(--admin-fs-body)',
  fontWeight: 'var(--admin-fw-strong)',
}

const amountStyle: React.CSSProperties = { margin: 0, fontVariantNumeric: 'tabular-nums', textAlign: 'right' }
