'use client'

import React, { useCallback, useEffect, useRef, useState } from 'react'
import { useDraggable } from '@dnd-kit/core'
import { useBookingPanel } from '../BookingPanelProvider'
import { NO_VEHICLE_HELPER, STATUS_LABELS, VEHICLE_UNREAD_TEXT, gnetDisplay, lacksVehicle, showsPaymentBadge, tourDisplay, vehicleClassMap, vehicleUnread, type AdminBooking } from '../bookingTypes'
import { GnetPriceMarker, gnetHasNoPrice } from '../gnet/GnetBookingBits'
import { GnetPushMarker } from '../gnet/GnetPushMarker'
import { GnetPartnerChangeMarker } from '../gnet/GnetPartnerChangeMarker'
import { GnetPositionMarker, positionNeedsMarker } from '../gnet/GnetPositionLine'
import { GnetTestBadge } from '../gnet/GnetTestBadge'
import { STATUS_CONFLICT_STYLE } from '../statusConflict'
import { BadgeShell } from '../StatusBadge'
import { PaymentStateBadge } from '../PaymentStateBadge'
import { FeeCaseBadge, CashChip, hasPendingFeeCase } from '../FeeCaseBadge'
import { NoShowChip, hasOpenNoShowRequest } from '../NoShowBanner'
import { UI_TRANSITIONS } from '@/lib/booking-transitions'
import { vehicleShortLabel } from '@/lib/fleet'
import { GNET_PUSH_MARKER_LABELS, gnetPushMarkers } from '@/lib/gnet-push-state'
import { PARTNER_CHANGE_MARKER_LABELS, partnerChangeMarkers } from '@/lib/gnet-partner-change'
import { collapseFlags, pickupLabel } from './boardModel'
import {
  OVER_CAPACITY_LABEL,
  clientNameDisplay,
  effectivePassengerCount,
  isOverCapacity,
  leadPassengerLabel,
  overCapacityHelper,
  passengerDisplayName,
} from '@/lib/reservation-display'
import { isTestBooking } from '@/lib/gnet-test-flag'

// Phase 90 plan 07 (D-06, D-09): one booking on the board. The card opens the shared side panel on a click, and its
// "..." menu is the keyboard and touch path to every move the drag gesture offers. Moves are never applied here:
// requestMove(booking, to, 'board') asks the shared hook, which waits for the server.

export interface BoardCardProps {
  booking: AdminBooking
  /** The assigned driver's name when known; the card says "Not assigned" or "Assigned driver" otherwise. */
  driverName: string | null
  /** Whether a pointer or touch gesture may drag the card (off on a phone: the menu moves cards there). */
  draggable: boolean
  /** Show the Prague day before the time (a multi-day range). */
  showDate?: boolean
}

const monoFont = 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace'

function CardMenu({ booking }: { booking: AdminBooking }) {
  const { openBooking, moves } = useBookingPanel()
  const [open, setOpen] = useState(false)
  const [pos, setPos] = useState<{ top?: number; bottom?: number; right: number }>({ right: 0 })
  const triggerRef = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)

  // Only the targets UI_TRANSITIONS offers for this status, in its order; terminal statuses get "Open" only.
  const targets = UI_TRANSITIONS[booking.status] ?? []

  const close = useCallback((returnFocus: boolean) => {
    setOpen(false)
    if (returnFocus) triggerRef.current?.focus()
  }, [])

  const toggle = (e: React.MouseEvent) => {
    e.stopPropagation()
    if (open) {
      close(false)
      return
    }
    const rect = triggerRef.current?.getBoundingClientRect()
    if (rect) {
      // The menu is position: fixed so a column's own scrolling cannot clip it; flip up near the bottom edge.
      const flip = rect.bottom + 220 > window.innerHeight
      setPos(
        flip
          ? { bottom: window.innerHeight - rect.top + 4, right: Math.max(8, window.innerWidth - rect.right) }
          : { top: rect.bottom + 4, right: Math.max(8, window.innerWidth - rect.right) },
      )
    }
    setOpen(true)
  }

  useEffect(() => {
    if (!open) return
    menuRef.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus()
    const onPointerDown = (e: MouseEvent) => {
      const t = e.target as Node
      if (menuRef.current?.contains(t) || triggerRef.current?.contains(t)) return
      close(false)
    }
    // A scrolled column would leave a fixed menu hanging in the wrong place.
    const onScroll = () => close(false)
    document.addEventListener('mousedown', onPointerDown)
    window.addEventListener('scroll', onScroll, true)
    return () => {
      document.removeEventListener('mousedown', onPointerDown)
      window.removeEventListener('scroll', onScroll, true)
    }
  }, [open, close])

  const onMenuKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.stopPropagation()
      e.preventDefault()
      close(true)
      return
    }
    if (e.key === 'Tab') {
      close(false)
      return
    }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      const items = Array.from(menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])
      const at = items.indexOf(document.activeElement as HTMLElement)
      const next = e.key === 'ArrowDown' ? (at + 1) % items.length : (at - 1 + items.length) % items.length
      items[next]?.focus()
    }
  }

  const choose = (e: React.MouseEvent, action: () => void) => {
    e.stopPropagation()
    setOpen(false)
    action()
  }

  const itemStyle: React.CSSProperties = {
    display: 'block',
    width: '100%',
    textAlign: 'left',
    background: 'transparent',
    border: 'none',
    color: 'var(--admin-text)',
    fontFamily: 'var(--font-montserrat)',
    fontSize: 'var(--admin-fs-body)',
    padding: '10px 14px',
    minHeight: '44px',
    cursor: 'pointer',
    whiteSpace: 'nowrap',
  }

  return (
    // Stop pointer events here so a press on the menu never starts a drag of the card underneath.
    <span
      onPointerDown={e => e.stopPropagation()}
      onTouchStart={e => e.stopPropagation()}
      onClick={e => e.stopPropagation()}
      onKeyDown={e => e.stopPropagation()}
      style={{ flexShrink: 0 }}
    >
      <button
        ref={triggerRef}
        type="button"
        aria-label={`Actions for ${booking.booking_reference}`}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={toggle}
        style={{
          background: 'transparent',
          border: '1px solid var(--admin-border)',
          borderRadius: 'var(--admin-radius-sm)',
          color: 'var(--admin-text-muted)',
          cursor: 'pointer',
          minWidth: '44px',
          minHeight: '44px',
          fontSize: '18px',
          lineHeight: 1,
        }}
      >
        …
      </button>
      {open && (
        <div
          ref={menuRef}
          role="menu"
          aria-label={`Actions for ${booking.booking_reference}`}
          onKeyDown={onMenuKeyDown}
          style={{
            position: 'fixed',
            ...pos,
            zIndex: 90,
            minWidth: '200px',
            background: 'var(--admin-surface)',
            border: '1px solid var(--admin-border-strong)',
            borderRadius: 'var(--admin-radius-md)',
            boxShadow: 'var(--admin-shadow-sheet)',
            padding: '4px 0',
          }}
        >
          <button type="button" role="menuitem" style={itemStyle} onClick={e => choose(e, () => openBooking(booking, triggerRef.current))}>
            Open
          </button>
          {targets.map(to => (
            <button
              key={to}
              type="button"
              role="menuitem"
              style={itemStyle}
              onClick={e => choose(e, () => moves.requestMove(booking, to, 'board'))}
            >
              Move to {STATUS_LABELS[to] ?? to}
            </button>
          ))}
        </div>
      )}
    </span>
  )
}

function cardStyle(opts: { selected: boolean; busy: boolean; dimmed: boolean }): React.CSSProperties {
  return {
    background: opts.selected ? 'var(--admin-accent-tint)' : 'var(--admin-surface)',
    border: `1px solid ${opts.selected ? 'var(--admin-accent-border)' : 'var(--admin-border)'}`,
    borderRadius: 'var(--admin-radius-md)',
    padding: '10px',
    display: 'flex',
    flexDirection: 'column',
    gap: '6px',
    cursor: 'pointer',
    opacity: opts.dimmed ? 0.4 : opts.busy ? 0.6 : 1,
    minWidth: 0,
    fontFamily: 'var(--font-montserrat)',
    fontSize: 'var(--admin-fs-body)',
    color: 'var(--admin-text)',
  }
}

const czkFormat = new Intl.NumberFormat('cs-CZ')

export interface CardFlag {
  key: string
  label: string
  node: React.ReactNode
}

/**
 * Phase 96 (RECV-04, D-04): the lead passenger of the card, ' +{N}' when several people travel. A GNet booking names the
 * first passenger row (else the client columns through clientNameDisplay, so GNet / Partner never show); a site booking
 * keeps its client name unchanged. The result is a plain string rendered as React text (T-96-42).
 */
function leadLabelOf(b: AdminBooking): string {
  const fallback = clientNameDisplay({
    firstName: b.client_first_name,
    lastName: b.client_last_name,
    bookingSource: b.booking_source,
  }).text
  if (b.booking_source !== 'gnet') return fallback
  return leadPassengerLabel({
    passengers: (b.reservation?.passengers ?? []).map(p => ({
      name: passengerDisplayName({ firstName: p.firstName, middleName: p.middleName, lastName: p.lastName }),
    })),
    passengerCount: b.passengers,
    fallbackName: fallback,
  })
}

// Phase 99: the partner-change marks that are also board flags, with their flag keys, in marker order.
const PARTNER_BOARD_FLAGS = [
  ['partner_cancel_refused', 'gnet-partner-cancel-refused'],
  ['partner_update_refused', 'gnet-partner-update-refused'],
  ['partner_changed', 'gnet-partner-changed'],
  ['driver_not_seen', 'gnet-driver-not-seen'],
] as const

/** D-06 attention flags in their fixed order; the Fee decision badge is never shown for a GNet (partner) booking. */
export function flagsOf(b: AdminBooking): CardFlag[] {
  const flags: CardFlag[] = []
  if (hasOpenNoShowRequest(b)) flags.push({ key: 'no-show', label: 'No-show requested', node: <NoShowChip /> })
  if (hasPendingFeeCase(b)) flags.push({ key: 'fee', label: 'Fee decision', node: <FeeCaseBadge /> })
  if (b.payment_mode === 'cash_guarantee' && b.payment_state !== 'cash_settled') {
    flags.push({ key: 'cash', label: 'Cash', node: <CashChip /> })
  }
  if (b.booking_source === 'gnet') {
    flags.push({
      key: 'gnet',
      label: 'GNet',
      node: (
        <span data-testid={`board-gnet-${b.id}`}>
          <BadgeShell family="info" label="GNet" />
        </span>
      ),
    })
    // Phase 97 (D-09, D-19): a failed push or a refused cancel is red on the board. Awaiting close and declined (D-15, D-03)
    // show in the bookings list and the booking view only.
    const pushMarkers = gnetPushMarkers(b.gnet?.push)
    for (const marker of ['push_failed', 'cancel_refused'] as const) {
      if (!pushMarkers.includes(marker)) continue
      flags.push({
        key: marker === 'push_failed' ? 'gnet-push-failed' : 'gnet-cancel-refused',
        label: GNET_PUSH_MARKER_LABELS[marker],
        node: <GnetPushMarker booking={b} only={[marker]} />,
      })
    }
    // Phase 101 (D-31): no driver position at GNet for two minutes, or the phone does not share it. It sits with the
    // other delivery problems, after the push chips.
    if (positionNeedsMarker(b.gnet?.position)) {
      flags.push({ key: 'gnet-no-position', label: 'No position', node: <GnetPositionMarker booking={b} /> })
    }
    // Phase 99 (D-05, D-07, D-13, D-16): a refused partner cancel or change, a change not reviewed yet and a change the
    // driver has not seen. Check the price and Cancelled by partner stay on the list and the booking view.
    const partnerMarkers = partnerChangeMarkers(b.gnet?.partner_changes)
    for (const [marker, key] of PARTNER_BOARD_FLAGS) {
      if (!partnerMarkers.includes(marker)) continue
      flags.push({
        key,
        label: PARTNER_CHANGE_MARKER_LABELS[marker],
        node: <GnetPartnerChangeMarker booking={b} only={[marker]} />,
      })
    }
    // Phase 95 (MAP-01, D-08): a dispatched class that differs from what the partner asked for.
    if (gnetDisplay(b).substitution) {
      flags.push({
        key: 'gnet-substitution',
        label: 'Substitution',
        node: (
          <span data-testid={`board-gnet-substitution-${b.id}`}>
            <BadgeShell family="amber" label="Substitution" />
          </span>
        ),
      })
    }
    // Phase 96 (D-03): more passengers than the live class seats. Derived at render, never stored, so a class change
    // sets or clears it at once. The helper sentence is the chip title.
    // WR-05: the count is the larger of the stated figure and the listed passenger rows, as the driver loader reads it.
    const seated = effectivePassengerCount(b.passengers, b.reservation?.passengers.length ?? 0)
    if (isOverCapacity({ bookingSource: b.booking_source, vehicleClass: b.vehicle_class, passengerCount: seated })) {
      flags.push({
        key: 'gnet-over-capacity',
        label: OVER_CAPACITY_LABEL,
        node: (
          <span data-testid={`board-gnet-over-capacity-${b.id}`} title={overCapacityHelper(seated, b.vehicle_class)}>
            <BadgeShell family="amber" label={OVER_CAPACITY_LABEL} />
          </span>
        ),
      })
    }
  }
  // Phase 98 (D-06): appended last, after the GNet chips, so the 3-shown + "+N" collapse keeps the older flags in front.
  if (lacksVehicle(b)) {
    flags.push({
      key: 'no-vehicle',
      label: 'No vehicle',
      node: (
        <span data-testid={`board-no-vehicle-${b.id}`} title={NO_VEHICLE_HELPER}>
          <BadgeShell family="amber" label="No vehicle" />
        </span>
      ),
    })
  }
  // Phase 100: the same place when the car could not be read, so the card does not claim there is none.
  if (vehicleUnread(b)) {
    flags.push({
      key: 'vehicle-unread',
      label: 'Vehicle not read',
      node: (
        <span data-testid={`board-vehicle-unread-${b.id}`} title={VEHICLE_UNREAD_TEXT}>
          <BadgeShell family="neutral" label="Vehicle not read" />
        </span>
      ),
    })
  }
  return flags
}

/** The flags in a wrapping row; more than three collapse into a "+N" chip whose title names the hidden ones. */
export function FlagRow({ flags }: { flags: CardFlag[] }) {
  if (flags.length === 0) return null
  const { shown, hidden } = collapseFlags(flags, 3)
  return (
    <div data-testid="board-flags" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '4px' }}>
      {shown.map(f => (
        <React.Fragment key={f.key}>{f.node}</React.Fragment>
      ))}
      {hidden.length > 0 && (
        <span
          data-testid="board-flag-more"
          title={hidden.map(f => f.label).join(', ')}
          style={{
            padding: '4px 8px',
            borderRadius: 'var(--admin-radius-sm)',
            border: '1px solid var(--status-neutral-border)',
            background: 'var(--status-neutral-bg)',
            color: 'var(--status-neutral-fg)',
            fontSize: 'var(--admin-fs-label)',
            fontWeight: 'var(--admin-fw-strong)',
          }}
        >
          +{hidden.length}
        </span>
      )}
    </div>
  )
}

function CardContent({
  booking,
  driverName,
  showDate,
  menu,
}: {
  booking: AdminBooking
  driverName: string | null
  showDate: boolean
  menu: boolean
}) {
  const muted: React.CSSProperties = { color: 'var(--admin-text-muted)', fontSize: 'var(--admin-fs-label)' }
  const flags = flagsOf(booking)
  const tour = tourDisplay(booking)
  return (
    <>
      <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: '8px' }}>
        <div style={{ minWidth: 0 }}>
          <div style={{ fontWeight: 'var(--admin-fw-strong)' }}>{pickupLabel(booking, showDate)}</div>
          <div style={{ fontFamily: monoFont, fontSize: 'var(--admin-fs-label)', color: 'var(--admin-text-muted)', overflowWrap: 'anywhere' }}>
            {booking.booking_reference}
          </div>
        </div>
        {menu && <CardMenu booking={booking} />}
      </div>
      {/* Phase 100 (D-12, A-12): its own row, not a flag, so it uses none of the three places and never hides in +N. */}
      {isTestBooking(booking) && (
        <div data-testid={`board-test-${booking.id}`}>
          <GnetTestBadge booking={booking} testId={`board-test-badge-${booking.id}`} style={{ marginLeft: 0 }} />
        </div>
      )}
      <div style={{ overflowWrap: 'anywhere' }}>
        {booking.origin_address} to {booking.destination_address}
      </div>
      {tour && (
        <div data-testid="board-tour-line" style={{ ...muted, overflowWrap: 'anywhere' }}>
          {tour.title}
          {tour.hoursText ? ` · ${tour.hoursText}` : ''}
        </div>
      )}
      <div data-testid="board-driver-line" style={{ ...muted, overflowWrap: 'anywhere' }}>
        {/* Pitfall 8: the name comes from driver_id; a driver id the list does not know still reads as assigned. */}
        {booking.driver_id ? (driverName ?? 'Assigned driver') : 'Not assigned'}
        {' · '}
        {/* Phase 98 (D-02): the assigned car when there is one, else the booked class. */}
        {booking.trip_vehicle ? vehicleShortLabel(booking.trip_vehicle) : (vehicleClassMap[booking.vehicle_class] ?? booking.vehicle_class)}
      </div>
      {showsPaymentBadge(booking) && (
        <div>
          <PaymentStateBadge state={booking.payment_state ?? 'none'} />
        </div>
      )}
      <FlagRow flags={flags} />
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: '8px', ...muted }}>
        <span style={{ overflowWrap: 'anywhere', minWidth: 0 }}>
          {leadLabelOf(booking)}
        </span>
        <span data-testid="board-amount" style={{ whiteSpace: 'nowrap', color: 'var(--admin-text)' }}>
          {/* D-15: an unpriced GNet booking shows the marker, never "0 CZK". */}
          {gnetHasNoPrice(booking) ? <GnetPriceMarker booking={booking} /> : <>{czkFormat.format(booking.amount_czk)} CZK</>}
        </span>
      </div>
    </>
  )
}

/**
 * The copy that follows the pointer inside the DragOverlay. It is presentational on purpose: a second useDraggable
 * with the same id would overwrite the original card's entry in the DnD registry.
 */
export function BoardCardOverlay({
  booking,
  driverName,
  showDate = false,
}: {
  booking: AdminBooking
  driverName: string | null
  showDate?: boolean
}) {
  return (
    <div
      data-testid="board-card-overlay"
      style={{ ...cardStyle({ selected: false, busy: false, dimmed: false }), cursor: 'grabbing', boxShadow: 'var(--admin-shadow-sheet)' }}
    >
      <CardContent booking={booking} driverName={driverName} showDate={showDate} menu={false} />
    </div>
  )
}

export function BoardCard({ booking, driverName, draggable, showDate = false }: BoardCardProps) {
  const { openBooking, selected, moves } = useBookingPanel()
  // D-09: the listeners sit on the card body; PointerSensor distance 6 means a plain click still reaches onClick.
  // No keyboard sensor on purpose: the "..." menu is the keyboard path.
  const { setNodeRef, listeners, isDragging } = useDraggable({ id: booking.id, disabled: !draggable })
  const isSelected = selected?.id === booking.id
  const conflict = moves.conflictFor(booking.id)

  return (
    <div
      ref={setNodeRef}
      {...listeners}
      data-testid="board-card"
      data-reference={booking.booking_reference}
      tabIndex={0}
      aria-current={isSelected ? 'true' : undefined}
      aria-busy={moves.isUpdating(booking.id) || undefined}
      onClick={e => openBooking(booking, e.currentTarget)}
      onKeyDown={e => {
        // Enter or Space on the card itself, not on the menu button inside it.
        if (e.target !== e.currentTarget) return
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          openBooking(booking, e.currentTarget)
        }
      }}
      style={cardStyle({ selected: isSelected, busy: moves.isUpdating(booking.id), dimmed: isDragging })}
    >
      <CardContent booking={booking} driverName={driverName} showDate={showDate} menu />
      {conflict && !isSelected && (
        <p role="alert" style={{ ...STATUS_CONFLICT_STYLE, margin: 0 }}>
          {conflict}
        </p>
      )}
    </div>
  )
}
