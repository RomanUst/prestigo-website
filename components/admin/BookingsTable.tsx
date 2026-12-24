'use client'
import React from 'react'
import {
  useReactTable,
  getCoreRowModel,
  flexRender,
  type ColumnDef,
} from '@tanstack/react-table'
import { useState, useEffect, useCallback, useRef } from 'react'
import { ChevronRight, Search } from 'lucide-react'
import { StatusBadge, BadgeShell } from './StatusBadge'
import { GnetPriceMarker, gnetHasNoPrice } from './gnet/GnetBookingBits'
import { GnetPushMarker } from './gnet/GnetPushMarker'
import { GnetPartnerChangeMarker } from './gnet/GnetPartnerChangeMarker'
import { GnetTestBadge } from './gnet/GnetTestBadge'
import { PaymentStateBadge } from './PaymentStateBadge'
import { FeeCaseBadge, CashChip, hasPendingFeeCase } from './FeeCaseBadge'
import { NoShowChip, hasOpenNoShowRequest } from './NoShowBanner'
import { STATUS_CONFLICT_STYLE } from './statusConflict'
import { useBookingPanel, useBookingEvents } from './BookingPanelProvider'
import { useVisiblePoll } from './useVisiblePoll'
import { uiTransitionsFor } from '@/lib/booking-transitions'
import type { BookingStatus } from '@/lib/booking-status'
import {
  showsPaymentBadge,
  vehicleClassMap,
  STATUS_LABELS,
  gnetDisplay,
  lacksVehicle,
  NO_VEHICLE_HELPER,
  VEHICLE_UNREAD_TEXT,
  vehicleUnread,
  type AdminBooking,
} from './bookingTypes'
import { vehicleShortLabel } from '@/lib/fleet'
import { clientNameDisplay, leadPassengerLabel, passengerDisplayName } from '@/lib/reservation-display'
import {
  TEST_FILTER_CHIPS,
  TEST_FILTER_EMPTY,
  TEST_FILTER_GROUP_LABEL,
  TEST_FILTER_UNAVAILABLE,
  type TestFilter,
} from '@/lib/gnet-test-flag'

type Booking = AdminBooking

// Phase 96 (RECV-04, D-04): the lead passenger of a row, ' +{N}' when several people travel. Same computation as the
// dispatch board card. A GNet booking names its first passenger row, else the client columns through clientNameDisplay
// (so GNet / Partner never show); a site booking keeps its client name. Plain string, rendered as React text (T-96-42).
// The list carries no seat-limit chip: the chip lives in the panel and on the board (Phase 95 rule, UI-SPEC B).
function leadNameOf(b: Booking): string {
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

// Phase 98 (D-02, D-06): muted second line under the class label. The short label of the assigned car when there is
// one; muted "No vehicle" when a driver is set on a trip that is not over and no car was chosen; nothing otherwise.
// Phase 100: when that car could not be read, the line says so instead of "No vehicle".
// Text only, no chip (the Phase 95 rule against chip stacks in the class cell).
function TripVehicleLine({ booking }: { booking: Booking }) {
  const text = booking.trip_vehicle
    ? vehicleShortLabel(booking.trip_vehicle)
    : lacksVehicle(booking)
      ? 'No vehicle'
      : vehicleUnread(booking)
        ? VEHICLE_UNREAD_TEXT
        : null
  if (!text) return null
  return (
    <div
      data-testid={`trip-vehicle-line-${booking.id}`}
      title={lacksVehicle(booking) ? NO_VEHICLE_HELPER : undefined}
      style={{ fontSize: 'var(--admin-fs-label)', color: 'var(--admin-text-muted)', overflowWrap: 'anywhere' }}
    >
      {text}
    </div>
  )
}

// Phase 95 plan 11 (MAP-01, D-08): second line of the Vehicle cell for a GNet booking, `Requested: {TYPE}` plus the
// Substitution chip when it applies. Site bookings and GNet bookings with no recorded type render nothing. The partner
// text is React text only (T-95-33). The line wraps so a 375px card never clips; the type truncates with an ellipsis.
function GnetRequestedLine({ booking }: { booking: Booking }) {
  if (booking.booking_source !== 'gnet') return null
  const g = gnetDisplay(booking)
  if (!g.requestedType) return null
  return (
    <div
      data-testid={`gnet-vehicle-line-${booking.id}`}
      style={{
        display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '4px 8px', marginTop: '4px', minWidth: 0,
        fontSize: 'var(--admin-fs-label)', color: 'var(--admin-text-muted)',
      }}
    >
      <span
        title={`Requested: ${g.requestedType}`}
        style={{ maxWidth: '100%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
      >
        Requested: {g.requestedType}
      </span>
      {g.substitution && (
        <span data-testid={`gnet-substitution-${booking.id}`}>
          <BadgeShell family="amber" label="Substitution" />
        </span>
      )}
    </div>
  )
}

// D-02, D-03: the New partner chip sits next to the GNet chip while the partner is in review.
function GnetNewPartnerChip({ booking, marginLeft }: { booking: Booking; marginLeft: string }) {
  if (booking.booking_source !== 'gnet' || !gnetDisplay(booking).partnerInReview) return null
  return (
    <span data-testid={`gnet-new-partner-${booking.id}`} style={{ marginLeft, display: 'inline-block' }}>
      <BadgeShell family="amber" label="New partner" />
    </span>
  )
}

/** The one look of the 32px chips of the filter bar (the Unpaid chip keeps its own warning colours). */
function filterChipStyle(isActive: boolean): React.CSSProperties {
  return {
    height: '32px',
    padding: '0 12px',
    fontFamily: 'var(--font-montserrat)',
    fontSize: '11px',
    letterSpacing: '0.06em',
    borderRadius: '2px',
    cursor: 'pointer',
    background: isActive ? 'var(--admin-accent-tint)' : 'transparent',
    border: isActive ? '1px solid var(--copper)' : '1px solid var(--anthracite-light)',
    color: isActive ? 'var(--offwhite)' : 'var(--warmgrey)',
    transition: 'border-color 150ms ease, color 150ms ease',
  }
}

interface BookingsTableProps {
  // DISP-02: the persisted default, read from /api/admin/settings by the
  // parent page. Treated as read-only here — this component NEVER writes
  // back to it. Falls back to the shipped defaults ('future'/7) so the
  // component still renders correctly if the parent hasn't hydrated yet.
  defaultHorizon?: string
  horizonDays?: number
  // Phase 90 plan 09: the workspace shares the search and trip-type filters across List, Board and Calendar.
  // Both are read once on mount (a ?search= deep link still wins over initialSearch); onFiltersChange reports the
  // debounced search and the trip type after every change and once after mount.
  initialSearch?: string
  initialTripType?: string
  onFiltersChange?: (filters: { search: string; tripType: string }) => void
}

// The bookings table opens pre-filtered from a link: /admin/bookings?search={ref|email}.
// Sources: the CRM Booking "Admin link" (Phase 80 D-18, a booking reference),
// the stats Customers tab top-customer links and the Chatwoot panel
// admin_bookings_url (Phase 85 D-11, an email).
// Read once on mount; only a well-formed booking reference (letters, digits,
// hyphens, max 40) or a strict email (<= 254 characters, one @, local part of
// 1-64 characters, a dotted domain, none of whitespace, angle brackets, quotes
// or backtick) is accepted — anything else is ignored. The accepted value is
// only placed in the search box and sent as a bound query parameter. The
// parameter is stripped from the address bar right after it is applied (see
// clearBookingDeepLink) so a later remount of the table — e.g. after a manual
// booking is created — starts from the operator's defaults, not the old link.
const DEEP_LINK_REFERENCE = /^[A-Za-z0-9-]{1,40}$/
const DEEP_LINK_EMAIL = /^[^\s@<>"'`]{1,64}@[^\s@<>"'`]+\.[^\s@<>"'`]+$/

function readBookingDeepLink(): string {
  if (typeof window === 'undefined') return ''
  const raw = new URLSearchParams(window.location.search).get('search')
  if (!raw) return ''
  const value = raw.trim()
  if (DEEP_LINK_REFERENCE.test(value)) return value
  if (value.length <= 254 && DEEP_LINK_EMAIL.test(value)) return value
  return ''
}

function clearBookingDeepLink(): void {
  if (typeof window === 'undefined') return
  const url = new URL(window.location.href)
  if (!url.searchParams.has('search')) return
  url.searchParams.delete('search')
  // Keep history.state: the Next.js router stores its own bookkeeping in it.
  window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`)
}

export default function BookingsTable({
  defaultHorizon = 'future',
  horizonDays: horizonDaysProp = 7,
  initialSearch = '',
  initialTripType = 'all',
  onFiltersChange,
}: BookingsTableProps) {
  const [deepLinkSearch] = useState(readBookingDeepLink)
  // Apply the deep link once: drop it from the URL after the first render has
  // consumed it. Impure work stays out of the useState initializer (StrictMode
  // calls initializers twice).
  useEffect(() => {
    if (deepLinkSearch) clearBookingDeepLink()
  }, [deepLinkSearch])
  const [bookings, setBookings] = useState<Booking[]>([])
  const [total, setTotal] = useState(0)
  const [page, setPage] = useState(0)
  const [tripType, setTripType] = useState<string>(initialTripType)
  // D-08: a SEPARATE status dimension from tripType — the 'Unpaid' chip
  // coexists with the trip-type chips rather than replacing them.
  const [statusFilter, setStatusFilter] = useState<string>('all')
  // Phase 100 (D-13): test reservations are listed unless hidden or isolated. The list's own state, like 'Unpaid': not
  // in the URL and not shared with the Board and the Calendar. null is 'With test' and sends nothing.
  const [testFilter, setTestFilter] = useState<TestFilter | null>(null)
  // SWR-04: the last answer said the database could not apply the filter (its page count includes every booking).
  const [testFilterUnavailable, setTestFilterUnavailable] = useState(false)
  const [search, setSearch] = useState(deepLinkSearch || initialSearch)
  const [startDate, setStartDate] = useState('')
  const [endDate, setEndDate] = useState('')
  const [showDateFilter, setShowDateFilter] = useState(false)
  // DISP-01/DISP-03/DISP-04 (Plan 65-04): TWO distinct state slots.
  // 1) The persisted default is the `defaultHorizon`/`horizonDaysProp` props
  //    themselves — never re-stored, never mutated by this component.
  // 2) `horizon`/`horizonDays` is the EPHEMERAL in-session override, seeded
  //    from the persisted default on mount. The Future/Past/All segmented
  //    control only ever calls setHorizon — it NEVER PATCHes
  //    /api/admin/settings. A remount (fresh props) re-seeds from the
  //    persisted default, not from whatever was last clicked (D-04).
  //    A Phase 80 D-18 deep link (?search={ref}) starts the session on 'all'
  //    so past bookings are found; still never written back.
  const [horizon, setHorizon] = useState<string>(deepLinkSearch ? 'all' : defaultHorizon)
  const [horizonDays] = useState<number>(horizonDaysProp)
  // D-05 refetch-error state (E2 backstop): distinct from "zero rows" so a
  // legitimately-empty Future view is never confused with a silent failure.
  const [fetchFailed, setFetchFailed] = useState(false)
  const [loading, setLoading] = useState(true)
  const [hoveredRow, setHoveredRow] = useState<string | null>(null)
  const searchDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [debouncedSearch, setDebouncedSearch] = useState(deepLinkSearch || initialSearch)
  const limit = 20

  // Report the filters to the workspace (through a ref so a new callback identity never re-reports).
  const onFiltersChangeRef = useRef(onFiltersChange)
  useEffect(() => {
    onFiltersChangeRef.current = onFiltersChange
  }, [onFiltersChange])
  useEffect(() => {
    onFiltersChangeRef.current?.({ search: debouncedSearch, tripType })
  }, [debouncedSearch, tripType])

  const [isMobile, setIsMobile] = useState(false)

  // Mobile detection
  useEffect(() => {
    const check = () => setIsMobile(window.innerWidth < 768)
    check()
    window.addEventListener('resize', check)
    return () => window.removeEventListener('resize', check)
  }, [])

  // Phase 90 plan 05: bookings open in the shared side panel (D-02/D-03). The provider owns the moves, their
  // dialogs and the panel; every row change (a move, a panel save) reaches this list as a 'patched' event.
  const { openBooking, selected, syncRows, moves, setReferenceSearchHandler, pausePolling } = useBookingPanel()

  // Only the newest list request may write state: a background refresh must never overwrite a newer filter or page.
  const fetchSeqRef = useRef(0)
  const fetchInFlightRef = useRef(false)
  const fetchSilentRef = useRef(false)
  // Set by a 401 on a background refresh (the session ended): the list stops asking until it remounts.
  const pollStoppedRef = useRef(false)
  const silentRefreshRef = useRef<() => void>(() => {})

  useBookingEvents(useCallback((e) => {
    // 'stale' is ignored on purpose: a 409 keeps the row as it is and the list does not reload by itself.
    if (e.type === 'patched') {
      setBookings(prev => prev.map(b => b.id === e.id ? { ...b, ...e.patch } : b))
      // A request that left before this change was saved may carry the old row. Replace it with one that starts
      // now, so it cannot undo the patch.
      if (fetchInFlightRef.current) silentRefreshRef.current()
    }
  }, []))

  // The paired-outbound chip inside the detail panel filters the list by that reference.
  const handleSearchReference = useCallback((ref: string) => {
    setSearch(ref)
    setDebouncedSearch(ref)
    setPage(0)
  }, [])

  // The panel's "Paired outbound" chip filters this list by that reference.
  useEffect(() => {
    setReferenceSearchHandler(handleSearchReference)
    return () => setReferenceSearchHandler(null)
  }, [handleSearchReference, setReferenceSearchHandler])

  useEffect(() => {
    if (searchDebounceRef.current) clearTimeout(searchDebounceRef.current)
    searchDebounceRef.current = setTimeout(() => {
      setDebouncedSearch(search)
      setPage(0)
    }, 300)
    return () => {
      if (searchDebounceRef.current) clearTimeout(searchDebounceRef.current)
    }
  }, [search])

  // Fresher rows (a refetch, a filter change) refresh the open panel's snapshot without touching its local input.
  useEffect(() => {
    syncRows(bookings)
  }, [bookings, syncRows])

  // `silent` is the background refresh: the rows stay on screen while it runs (no loading state, no scroll jump) and
  // a failure keeps them as they are; the next tick tries again.
  const fetchBookings = useCallback(async (background = false) => {
    // A background refresh that replaces a visible load still in flight takes over its loading and error state.
    const silent = background && !(fetchInFlightRef.current && !fetchSilentRef.current)
    const seq = ++fetchSeqRef.current
    fetchInFlightRef.current = true
    fetchSilentRef.current = silent
    if (!silent) setLoading(true)
    try {
      const params = new URLSearchParams()
      params.set('page', String(page))
      params.set('limit', String(limit))
      if (startDate) params.set('startDate', startDate)
      if (endDate) params.set('endDate', endDate)
      if (tripType !== 'all') params.set('tripType', tripType)
      if (statusFilter !== 'all') params.set('status', statusFilter)
      if (testFilter) params.set('test', testFilter)
      if (debouncedSearch) params.set('search', debouncedSearch)
      // Cancelled bookings are not part of the working list; the server keeps them in the history views
      // (Past, All, a past date range, a search).
      params.set('hideCancelled', '1')
      // D-07: an explicit manual Date Range takes session precedence over the
      // segmented-control horizon — omit horizon entirely so the manual bound
      // (already set above) drives the query untouched.
      if (!startDate && !endDate) {
        params.set('horizon', horizon)
        if (horizon === 'last_n_days') params.set('horizonDays', String(horizonDays))
      }

      const res = await fetch(`/api/admin/bookings?${params.toString()}`)
      if (seq !== fetchSeqRef.current) return
      if (!res.ok) {
        if (res.status === 401) pollStoppedRef.current = true
        if (silent) return
        console.error('Failed to load bookings', res.status)
        setFetchFailed(true)
        return
      }
      const data = await res.json()
      if (seq !== fetchSeqRef.current) return
      setFetchFailed(false)
      setBookings(data.bookings ?? [])
      setTotal(data.total ?? 0)
      setTestFilterUnavailable(data.testFilterFallback === true)
    } catch (err) {
      if (seq !== fetchSeqRef.current || silent) return
      console.error('fetchBookings error', err)
      setFetchFailed(true)
    } finally {
      if (seq === fetchSeqRef.current) {
        fetchInFlightRef.current = false
        setLoading(false)
      }
    }
  }, [page, tripType, statusFilter, testFilter, debouncedSearch, startDate, endDate, horizon, horizonDays])

  useEffect(() => {
    fetchBookings()
  }, [fetchBookings])

  const silentRefresh = useCallback(() => {
    if (pollStoppedRef.current) return
    void fetchBookings(true)
  }, [fetchBookings])
  useEffect(() => {
    silentRefreshRef.current = silentRefresh
  }, [silentRefresh])

  // Statuses change outside this page (the driver accepts or moves the trip on, a partner update, another operator),
  // so the list refreshes itself every 30 s while the tab is visible. It waits while a dialog is open or the panel
  // holds unsaved input, and catches up as soon as that ends.
  useVisiblePoll(silentRefresh, { paused: pausePolling })

  const handleFilterChange = useCallback((setter: (v: string) => void) => (v: string) => {
    setter(v)
    setPage(0)
  }, [])

  const columns: ColumnDef<Booking>[] = [
    {
      accessorKey: 'booking_reference',
      header: 'Ref',
      size: 160,
      cell: ({ row }) => (
        // Phase 100 (D-12): the cell wraps, so the chips drop under the reference in a tight column.
        <span style={{ display: 'inline-flex', flexWrap: 'wrap', alignItems: 'center', rowGap: '4px' }}>
          <span style={{
            fontFamily: 'monospace',
            fontSize: '13px',
            color: 'var(--copper)',
          }}>
            {row.original.booking_reference}
          </span>
          {row.original.booking_source === 'manual' && (
            <span style={{
              marginLeft: '8px',
              background: 'var(--admin-accent-tint-strong)',
              color: 'var(--admin-accent-text)',
              border: '1px solid var(--admin-accent-border)',
              fontSize: '11px',
              textTransform: 'uppercase',
              letterSpacing: '0.08em',
              padding: '4px 8px',
              borderRadius: '2px',
              display: 'inline-block',
            }}>Manual</span>
          )}
          {(row.original.leg === 'return' || (row.original.leg === 'outbound' && row.original.linked_booking_id !== null)) && (
            <span
              data-testid={`leg-badge-${row.original.id}`}
              style={{
                marginLeft: '8px',
                background: 'transparent',
                color: 'var(--copper)',
                border: '1px solid var(--copper)',
                fontFamily: 'var(--font-montserrat)',
                fontSize: '11px',
                fontWeight: 500,
                textTransform: 'uppercase',
                letterSpacing: '0.08em',
                padding: '4px 8px',
                borderRadius: '2px',
                display: 'inline-block',
              }}
            >
              {row.original.leg === 'return' ? 'Return' : 'Outbound'}
            </span>
          )}
          {row.original.booking_source === 'gnet' && (
            <span
              data-testid={`gnet-badge-${row.original.id}`}
              style={{
                marginLeft: '8px',
                background: 'var(--status-info-bg)',
                color: 'var(--status-info-fg)',
                border: '1px solid var(--status-info-border)',
                fontSize: '11px',
                fontWeight: 500,
                textTransform: 'uppercase',
                letterSpacing: '0.08em',
                padding: '4px 8px',
                borderRadius: '2px',
                display: 'inline-block',
                fontFamily: 'var(--font-montserrat)',
                lineHeight: 1,
              }}
            >
              GNet
            </span>
          )}
          <GnetTestBadge booking={row.original} testId={`test-badge-${row.original.id}`} />
          <GnetNewPartnerChip booking={row.original} marginLeft="8px" />
        </span>
      ),
    },
    {
      id: 'pickup',
      header: 'Pickup',
      size: 140,
      cell: ({ row }) => (
        <span>{row.original.pickup_date} · {row.original.pickup_time}</span>
      ),
    },
    {
      id: 'client',
      header: 'Client',
      size: 180,
      cell: ({ row }) => (
        <span>{leadNameOf(row.original)}</span>
      ),
    },
    {
      accessorKey: 'trip_type',
      header: 'Type',
      size: 100,
      cell: ({ getValue }) => {
        const v = getValue<string>()
        return <span>{v.charAt(0).toUpperCase() + v.slice(1)}</span>
      },
    },
    {
      accessorKey: 'vehicle_class',
      header: 'Vehicle',
      size: 120,
      cell: ({ row, getValue }) => {
        const v = getValue<string>()
        if (row.original.booking_source !== 'gnet') {
          return (
            <span style={{ display: 'block', minWidth: 0 }}>
              <span style={{ display: 'block' }}>{vehicleClassMap[v] ?? v}</span>
              <TripVehicleLine booking={row.original} />
            </span>
          )
        }
        return (
          <span style={{ display: 'block', minWidth: 0 }}>
            <span style={{ display: 'block' }}>{vehicleClassMap[v] ?? v}</span>
            <TripVehicleLine booking={row.original} />
            <GnetRequestedLine booking={row.original} />
          </span>
        )
      },
    },
    {
      accessorKey: 'amount_czk',
      header: 'Amount',
      // 160, not 100: "Price not calculated" does not fit 100px at 1280px (D-15). Site rows keep their text as before.
      size: 160,
      cell: ({ row, getValue }) => {
        // D-15: an unpriced GNet booking shows the marker, never "0 CZK".
        if (gnetHasNoPrice(row.original)) {
          return (
            <span style={{ display: 'flex', justifyContent: 'flex-end', maxWidth: '100%' }}>
              <GnetPriceMarker booking={row.original} />
            </span>
          )
        }
        return (
          <span style={{ textAlign: 'right', display: 'block' }}>
            {getValue<number>()} CZK
          </span>
        )
      },
    },
    {
      id: 'status',
      header: 'Status',
      size: 120,
      cell: ({ row }) => (
        <span style={{ display: 'inline-flex', flexDirection: 'column', alignItems: 'flex-start', gap: '4px', maxWidth: '100%' }}>
          <span style={{ display: 'inline-flex', flexWrap: 'wrap', alignItems: 'center', gap: '4px' }}>
            <StatusBadge
              variant={row.original.status as BookingStatus}
              label={STATUS_LABELS[row.original.status] ?? row.original.status}
            />
            {hasOpenNoShowRequest(row.original) && <NoShowChip />}
            <GnetPushMarker booking={row.original} />
            <GnetPartnerChangeMarker booking={row.original} />
          </span>
          {hasPendingFeeCase(row.original) && <FeeCaseBadge />}
          {showsPaymentBadge(row.original) && (
            <span style={{ display: 'inline-flex', flexWrap: 'wrap', alignItems: 'center', gap: '4px' }}>
              {row.original.payment_mode === 'cash_guarantee' && <CashChip />}
              <PaymentStateBadge state={row.original.payment_state ?? 'none'} />
            </span>
          )}
        </span>
      ),
    },
    {
      id: 'expand',
      header: '',
      size: 48,
      // Static hint that the row opens in the side panel (D-02); there is no expansion state.
      cell: () => (
        <span aria-hidden="true" style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          color: 'var(--warmgrey)',
        }}>
          <ChevronRight size={16} />
        </span>
      ),
    },
  ]

  const table = useReactTable({
    data: bookings,
    columns,
    getCoreRowModel: getCoreRowModel(),
    manualPagination: true,
    rowCount: total,
  })

  const totalPages = Math.ceil(total / limit)
  const start = total === 0 ? 0 : page * limit + 1
  const end = Math.min(page * limit + limit, total)

  const filterChips = [
    { label: 'All', value: 'all' },
    { label: 'Transfer', value: 'transfer' },
    { label: 'Hourly', value: 'hourly' },
    { label: 'Daily', value: 'daily' },
    { label: 'Tour', value: 'tour' },
  ]

  // DISP-03/D-07: an explicit manual Date Range takes session precedence over
  // the segmented control — gray every segment to the inactive-chip style so
  // the admin sees the Date Range is driving the query (not disabled, just
  // visually deferred).
  const dateRangeActive = Boolean(startDate || endDate)
  // 'last_n_days' (persisted-default-only, not a segment) displays as its
  // nearest visible peer, Future, per UI-SPEC.
  const displayHorizon = horizon === 'last_n_days' ? 'future' : horizon
  const horizonSegments = [
    { label: 'Future', value: 'future' },
    { label: 'Past', value: 'past' },
    { label: 'All', value: 'all' },
  ]
  // E2 empty: the Future-segment "nothing upcoming" copy only applies when
  // the segmented control (not a manual Date Range) is actually driving a
  // future-only query.
  const isFutureEmpty = displayHorizon === 'future' && !dateRangeActive

  // Shown when no row is loaded, in the table and in the cards. 'Only test' has its own words, which win.
  const [emptyHeading, emptyBody] =
    testFilter === 'only'
      ? [TEST_FILTER_EMPTY.heading, TEST_FILTER_EMPTY.body]
      : isFutureEmpty
        ? ['No upcoming trips', 'Every confirmed booking has passed. Switch to Past or All to see historical trips.']
        : ['No bookings found.', 'Adjust your filters or check back later.']

  return (
    <div>
      {/* Filter bar */}
      <div style={{
        display: 'flex',
        alignItems: 'center',
        gap: '12px',
        marginBottom: '16px',
        flexWrap: 'wrap',
      }}>
        {/* Future/Past/All segmented control (DISP-03) — ephemeral in-session
            override, never PATCHes /api/admin/settings. Sits at the top of
            the filter bar per UI-SPEC. */}
        {horizonSegments.map(seg => {
          const isActive = !dateRangeActive && displayHorizon === seg.value
          return (
            <button
              key={seg.value}
              onClick={() => handleFilterChange(setHorizon)(seg.value)}
              style={filterChipStyle(isActive)}
            >
              {seg.label}
            </button>
          )
        })}

        {/* Separator */}
        <div style={{ width: '1px', height: '20px', background: 'var(--anthracite-light)' }} />

        {/* Search input */}
        <div style={{ position: 'relative' }}>
          <span style={{
            position: 'absolute',
            left: '12px',
            top: '50%',
            transform: 'translateY(-50%)',
            color: 'var(--warmgrey)',
            display: 'flex',
            alignItems: 'center',
          }}>
            <Search size={13} />
          </span>
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search client or reference..."
            style={{
              width: '240px',
              height: '32px',
              background: 'var(--anthracite)',
              border: '1px solid var(--anthracite-light)',
              borderRadius: '2px',
              padding: '0 12px 0 36px',
              fontFamily: 'var(--font-montserrat)',
              fontSize: '13px',
              color: 'var(--offwhite)',
              outline: 'none',
              boxSizing: 'border-box',
            }}
            onFocus={(e) => { e.target.style.borderColor = 'var(--copper)' }}
            onBlur={(e) => { e.target.style.borderColor = 'var(--anthracite-light)' }}
          />
        </div>

        {/* Date range button */}
        <button
          onClick={() => setShowDateFilter(v => !v)}
          style={filterChipStyle(showDateFilter)}
        >
          Date Range
        </button>

        {/* Date inputs */}
        {showDateFilter && (
          <>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <span style={{
                fontFamily: 'var(--font-montserrat)',
                fontSize: '11px',
                color: 'var(--warmgrey)',
                letterSpacing: '0.06em',
              }}>
                From
              </span>
              <input
                type="date"
                value={startDate}
                onChange={(e) => { setStartDate(e.target.value); setPage(0) }}
                style={{
                  width: '140px',
                  height: '32px',
                  background: 'var(--anthracite)',
                  border: '1px solid var(--anthracite-light)',
                  borderRadius: '2px',
                  padding: '0 12px',
                  fontFamily: 'var(--font-montserrat)',
                  fontSize: '13px',
                  color: 'var(--offwhite)',
                  outline: 'none',
                  boxSizing: 'border-box',
                  colorScheme: 'dark',
                }}
              />
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <span style={{
                fontFamily: 'var(--font-montserrat)',
                fontSize: '11px',
                color: 'var(--warmgrey)',
                letterSpacing: '0.06em',
              }}>
                To
              </span>
              <input
                type="date"
                value={endDate}
                onChange={(e) => { setEndDate(e.target.value); setPage(0) }}
                style={{
                  width: '140px',
                  height: '32px',
                  background: 'var(--anthracite)',
                  border: '1px solid var(--anthracite-light)',
                  borderRadius: '2px',
                  padding: '0 12px',
                  fontFamily: 'var(--font-montserrat)',
                  fontSize: '13px',
                  color: 'var(--offwhite)',
                  outline: 'none',
                  boxSizing: 'border-box',
                  colorScheme: 'dark',
                }}
              />
            </div>
          </>
        )}

        {/* Separator */}
        <div style={{ width: '1px', height: '20px', background: 'var(--anthracite-light)' }} />

        {/* Filter chips */}
        {filterChips.map(chip => {
          const isActive = tripType === chip.value
          return (
            <button
              key={chip.value}
              onClick={() => handleFilterChange(setTripType)(chip.value)}
              style={filterChipStyle(isActive)}
            >
              {chip.label}
            </button>
          )
        })}

        {/* Unpaid status chip — separate dimension from trip-type chips (D-08) */}
        <button
          onClick={() => handleFilterChange(setStatusFilter)(statusFilter === 'unpaid' ? 'all' : 'unpaid')}
          style={{
            height: '32px',
            padding: '0 12px',
            fontFamily: 'var(--font-montserrat)',
            fontSize: '11px',
            letterSpacing: '0.06em',
            borderRadius: '2px',
            cursor: 'pointer',
            background: statusFilter === 'unpaid' ? 'var(--status-warn-bg)' : 'transparent',
            border: statusFilter === 'unpaid' ? '1px solid var(--status-warn-fg)' : '1px solid var(--anthracite-light)',
            color: statusFilter === 'unpaid' ? 'var(--offwhite)' : 'var(--warmgrey)',
            transition: 'border-color 150ms ease, color 150ms ease',
          }}
        >
          Unpaid
        </button>

        <div style={{ width: '1px', height: '20px', background: 'var(--anthracite-light)' }} />

        {/* The 'Test bookings' group (D-13): 'With test' is the default and sends nothing */}
        <div
          role="group"
          aria-label={TEST_FILTER_GROUP_LABEL}
          style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '12px' }}
        >
          {TEST_FILTER_CHIPS.map(chip => {
            const isActive = testFilter === chip.value
            return (
              <button
                key={chip.label}
                type="button"
                aria-pressed={isActive}
                onClick={() => {
                  setTestFilter(chip.value)
                  setPage(0)
                  if (chip.value === null) setTestFilterUnavailable(false)
                }}
                style={filterChipStyle(isActive)}
              >
                {chip.label}
              </button>
            )
          })}
        </div>
      </div>

      {/* SWR-04: the chip must not claim more than the database did. Once, for both layouts; not a live region. */}
      {testFilterUnavailable && (
        <div
          data-testid="test-filter-unavailable"
          style={{ marginBottom: '16px', fontFamily: 'var(--font-montserrat)', fontSize: '13px', lineHeight: 1.5 }}
        >
          <div style={{ fontWeight: 600, color: 'var(--status-warn-fg)' }}>{TEST_FILTER_UNAVAILABLE.heading}</div>
          <div style={{ color: 'var(--warmgrey)' }}>{TEST_FILTER_UNAVAILABLE.body}</div>
        </div>
      )}

      {/* Mobile card layout */}
      {!isMobile ? null : (
        <div className="md:hidden" data-testid="mobile-cards">
          {loading ? (
            <div style={{
              padding: '32px',
              textAlign: 'center',
              fontFamily: 'var(--font-montserrat)',
              fontSize: '13px',
              color: 'var(--warmgrey)',
            }}>Loading...</div>
          ) : fetchFailed ? (
            <div style={{
              padding: '32px',
              textAlign: 'center',
              fontFamily: 'var(--font-montserrat)',
              fontSize: '13px',
              color: 'var(--status-danger-fg)',
            }}>
              Couldn&apos;t load bookings — check your connection and try again.
            </div>
          ) : bookings.length === 0 ? (
            <div style={{
              padding: '32px',
              textAlign: 'center',
              fontFamily: 'var(--font-montserrat)',
              fontSize: '13px',
              color: 'var(--warmgrey)',
            }}>
              <div>{emptyHeading}</div>
              <div style={{ marginTop: '8px' }}>{emptyBody}</div>
            </div>
          ) : (
            bookings.map((booking) => {
              const isSelected = selected?.id === booking.id
              // F-37: a pending partner reservation offers no 'cancelled' here either; it is declined in the booking card.
              const transitions = uiTransitionsFor(booking)
              return (
                <div
                  key={booking.id}
                  tabIndex={0}
                  aria-current={isSelected ? 'true' : undefined}
                  style={{
                    backgroundColor: isSelected
                      ? 'var(--anthracite-light)'
                      : booking.status === 'unpaid' ? 'var(--status-warn-bg)' : 'var(--admin-surface)',
                    border: '1px solid var(--admin-border)',
                    borderRadius: 8,
                    padding: 16,
                    marginBottom: 12,
                    cursor: 'pointer',
                  }}
                  onClick={(e) => openBooking(booking, e.currentTarget)}
                  onKeyDown={(e) => {
                    // Enter / Space on the focused card itself (not on a button inside it) opens the panel.
                    if (e.target !== e.currentTarget) return
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault()
                      openBooking(booking, e.currentTarget)
                    }
                  }}
                >
                  {/* Top row: ref + status */}
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                    <span style={{
                      fontFamily: 'monospace',
                      fontSize: '13px',
                      color: booking.booking_source === 'manual' ? 'var(--admin-accent-text)' : 'var(--copper)',
                    }}>
                      {booking.booking_reference}
                      {booking.booking_source === 'manual' && (
                        <span style={{
                          marginLeft: '8px',
                          background: 'var(--admin-accent-tint-strong)',
                          color: 'var(--admin-accent-text)',
                          border: '1px solid var(--admin-accent-border)',
                          fontSize: '11px',
                          textTransform: 'uppercase' as const,
                          letterSpacing: '0.08em',
                          padding: '2px 6px',
                          borderRadius: '2px',
                        }}>Manual</span>
                      )}
                      {(booking.leg === 'return' || (booking.leg === 'outbound' && booking.linked_booking_id !== null)) && (
                        <span
                          data-testid={`leg-badge-mobile-${booking.id}`}
                          style={{
                            marginLeft: '8px',
                            background: 'transparent',
                            color: 'var(--copper)',
                            border: '1px solid var(--copper)',
                            fontFamily: 'var(--font-montserrat)',
                            fontSize: '11px',
                            fontWeight: 500,
                            textTransform: 'uppercase' as const,
                            letterSpacing: '0.08em',
                            padding: '2px 6px',
                            borderRadius: '2px',
                          }}
                        >
                          {booking.leg === 'return' ? 'Return' : 'Outbound'}
                        </span>
                      )}
                      {booking.booking_source === 'gnet' && (
                        <span
                          data-testid={`gnet-badge-mobile-${booking.id}`}
                          style={{
                            marginLeft: '8px',
                            background: 'var(--status-info-bg)',
                            color: 'var(--status-info-fg)',
                            border: '1px solid var(--status-info-border)',
                            fontSize: '11px',
                            fontWeight: 500,
                            textTransform: 'uppercase' as const,
                            letterSpacing: '0.08em',
                            padding: '4px 8px',
                            borderRadius: '2px',
                            display: 'inline-block',
                            fontFamily: 'var(--font-montserrat)',
                            lineHeight: 1,
                          }}
                        >
                          GNet
                        </span>
                      )}
                      <GnetTestBadge booking={booking} testId={`test-badge-mobile-${booking.id}`} />
                      <GnetNewPartnerChip booking={booking} marginLeft="8px" />
                    </span>
                    <span style={{ display: 'inline-flex', flexDirection: 'column', alignItems: 'flex-end', gap: '4px', maxWidth: '100%' }}>
                      <span style={{ display: 'inline-flex', flexWrap: 'wrap', justifyContent: 'flex-end', alignItems: 'center', gap: '4px' }}>
                        <StatusBadge
                          variant={booking.status as BookingStatus}
                          label={STATUS_LABELS[booking.status] ?? booking.status}
                        />
                        {hasOpenNoShowRequest(booking) && <NoShowChip />}
                        <GnetPushMarker booking={booking} />
                        <GnetPartnerChangeMarker booking={booking} />
                      </span>
                      {hasPendingFeeCase(booking) && <FeeCaseBadge />}
                      {showsPaymentBadge(booking) && (
                        <span style={{ display: 'inline-flex', flexWrap: 'wrap', justifyContent: 'flex-end', alignItems: 'center', gap: '4px' }}>
                          {booking.payment_mode === 'cash_guarantee' && <CashChip />}
                          <PaymentStateBadge state={booking.payment_state ?? 'none'} />
                        </span>
                      )}
                    </span>
                  </div>

                  {/* Client name */}
                  <div style={{
                    fontFamily: 'var(--font-montserrat)',
                    fontSize: '13px',
                    color: 'var(--offwhite)',
                    marginBottom: 4,
                  }}>
                    {leadNameOf(booking)}
                  </div>

                  {/* Pickup + vehicle */}
                  <div style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    fontFamily: 'var(--font-montserrat)',
                    fontSize: '11px',
                    color: 'var(--warmgrey)',
                    marginBottom: 4,
                  }}>
                    <span>{booking.pickup_date} · {booking.pickup_time}</span>
                    <span>{vehicleClassMap[booking.vehicle_class] ?? booking.vehicle_class}</span>
                  </div>
                  <TripVehicleLine booking={booking} />
                  <GnetRequestedLine booking={booking} />

                  {/* Amount */}
                  <div style={{
                    fontFamily: 'var(--font-montserrat)',
                    fontSize: '13px',
                    color: 'var(--offwhite)',
                    textAlign: 'right' as const,
                    marginBottom: 8,
                  }}>
                    {gnetHasNoPrice(booking)
                      ? <span style={{ display: 'flex', justifyContent: 'flex-end', flexWrap: 'wrap' }}><GnetPriceMarker booking={booking} /></span>
                      : <>{booking.amount_czk} CZK</>}
                  </div>

                  {/* Status transitions */}
                  {transitions.length > 0 && (
                    <>
                    <div style={{ display: 'flex', gap: 8, marginBottom: 8 }} onClick={e => e.stopPropagation()}>
                      {transitions.map(s => (
                        <button
                          key={s}
                          disabled={moves.isUpdating(booking.id)}
                          onClick={() => moves.requestStatusChange(booking, s)}
                          style={{
                            minHeight: 44,
                            minWidth: 44,
                            flex: 1,
                            background: 'transparent',
                            border: '1px solid var(--anthracite-light)',
                            borderRadius: '2px',
                            color: 'var(--offwhite)',
                            fontFamily: 'var(--font-montserrat)',
                            fontSize: '11px',
                            letterSpacing: '0.1em',
                            textTransform: 'uppercase' as const,
                            cursor: moves.isUpdating(booking.id) ? 'not-allowed' : 'pointer',
                            opacity: moves.isUpdating(booking.id) ? 0.5 : 1,
                          }}
                        >
                          {moves.isUpdating(booking.id) ? '...' : STATUS_LABELS[s]}
                        </button>
                      ))}
                    </div>
                    {/* the open panel shows the same line for the selected booking */}
                    {moves.conflictFor(booking.id) && !isSelected && (
                      <div role="alert" style={{ ...STATUS_CONFLICT_STYLE, marginTop: 0, marginBottom: 8 }} onClick={e => e.stopPropagation()}>
                        {moves.conflictFor(booking.id)}
                      </div>
                    )}
                    </>
                  )}
                </div>
              )
            })
          )}
        </div>
      )}

      {/* Table (desktop) */}
      <div className="hidden md:block" data-testid="desktop-table" style={{
        width: '100%',
        border: '1px solid var(--anthracite-light)',
        borderRadius: '4px',
        overflow: 'hidden',
      }}>
        <table style={{ width: '100%', borderCollapse: 'collapse' }}>
          <thead>
            {table.getHeaderGroups().map(headerGroup => (
              <tr key={headerGroup.id} style={{
                background: 'var(--anthracite)',
                borderBottom: '1px solid var(--anthracite-light)',
                height: '40px',
              }}>
                {headerGroup.headers.map(header => (
                  <th
                    key={header.id}
                    style={{
                      padding: '0 12px',
                      textAlign: header.column.id === 'amount_czk' ? 'right' : 'left',
                      fontFamily: 'var(--font-montserrat)',
                      fontSize: '11px',
                      fontWeight: 400,
                      textTransform: 'uppercase',
                      letterSpacing: '0.4em',
                      color: 'var(--warmgrey)',
                      width: header.getSize(),
                    }}
                  >
                    {header.isPlaceholder
                      ? null
                      : flexRender(header.column.columnDef.header, header.getContext())}
                  </th>
                ))}
              </tr>
            ))}
          </thead>
          <tbody>
            {loading ? (
              <tr>
                <td
                  colSpan={columns.length}
                  style={{
                    padding: '32px',
                    textAlign: 'center',
                    fontFamily: 'var(--font-montserrat)',
                    fontSize: '13px',
                    color: 'var(--warmgrey)',
                  }}
                >
                  Loading...
                </td>
              </tr>
            ) : fetchFailed ? (
              <tr>
                <td
                  colSpan={columns.length}
                  style={{
                    padding: '32px',
                    textAlign: 'center',
                    fontFamily: 'var(--font-montserrat)',
                    fontSize: '13px',
                    color: 'var(--status-danger-fg)',
                  }}
                >
                  Couldn&apos;t load bookings — check your connection and try again.
                </td>
              </tr>
            ) : bookings.length === 0 ? (
              <tr>
                <td
                  colSpan={columns.length}
                  style={{
                    padding: '32px',
                    textAlign: 'center',
                    fontFamily: 'var(--font-montserrat)',
                    fontSize: '13px',
                    color: 'var(--warmgrey)',
                  }}
                >
                  <div>{emptyHeading}</div>
                  <div style={{ marginTop: '8px' }}>{emptyBody}</div>
                </td>
              </tr>
            ) : (
              table.getRowModel().rows.map(row => {
                const isSelected = selected?.id === row.original.id
                return (
                  <tr
                    key={row.id}
                    tabIndex={0}
                    aria-selected={isSelected}
                    onClick={(e) => openBooking(row.original, e.currentTarget)}
                    onKeyDown={(e) => {
                      // Enter / Space on the focused row itself (not on a control inside it) opens the panel.
                      if (e.target !== e.currentTarget) return
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault()
                        openBooking(row.original, e.currentTarget)
                      }
                    }}
                    onMouseEnter={() => setHoveredRow(row.id)}
                    onMouseLeave={() => setHoveredRow(null)}
                    style={{
                      background: isSelected || hoveredRow === row.id
                        ? 'var(--anthracite-light)'
                        : row.original.status === 'unpaid'
                          ? 'var(--status-warn-bg)'
                          : 'var(--anthracite-mid)',
                      borderBottom: '1px solid var(--anthracite-light)',
                      minHeight: '44px',
                      cursor: 'pointer',
                    }}
                  >
                    {row.getVisibleCells().map(cell => (
                      <td
                        key={cell.id}
                        style={{
                          padding: '0 12px',
                          height: '44px',
                          fontFamily: 'var(--font-montserrat)',
                          fontSize: '13px',
                          color: 'var(--offwhite)',
                          width: cell.column.getSize(),
                        }}
                      >
                        {flexRender(cell.column.columnDef.cell, cell.getContext())}
                      </td>
                    ))}
                  </tr>
                )
              })
            )}
          </tbody>
        </table>
      </div>

      {/* Pagination */}
      <div style={{
        display: 'flex',
        justifyContent: 'flex-end',
        alignItems: 'center',
        gap: '12px',
        marginTop: '16px',
      }}>
        <span style={{
          fontFamily: 'var(--font-montserrat)',
          fontSize: '11px',
          color: 'var(--warmgrey)',
        }}>
          Showing {start}–{end} of {total}
        </span>
        <button
          onClick={() => setPage(p => Math.max(0, p - 1))}
          disabled={page === 0}
          style={{
            border: '1px solid var(--anthracite-light)',
            padding: '8px 16px',
            fontFamily: 'var(--font-montserrat)',
            fontSize: '11px',
            textTransform: 'uppercase',
            letterSpacing: '0.2em',
            color: 'var(--warmgrey)',
            borderRadius: '2px',
            cursor: page === 0 ? 'not-allowed' : 'pointer',
            background: 'transparent',
            opacity: page === 0 ? 0.4 : 1,
            pointerEvents: page === 0 ? 'none' : 'auto',
          }}
        >
          Previous
        </button>
        <span style={{
          fontFamily: 'var(--font-montserrat)',
          fontSize: '11px',
          color: 'var(--warmgrey)',
        }}>
          Page {totalPages === 0 ? 0 : page + 1} of {totalPages}
        </span>
        <button
          onClick={() => setPage(p => p + 1)}
          disabled={page >= totalPages - 1}
          style={{
            border: '1px solid var(--anthracite-light)',
            padding: '8px 16px',
            fontFamily: 'var(--font-montserrat)',
            fontSize: '11px',
            textTransform: 'uppercase',
            letterSpacing: '0.2em',
            color: 'var(--warmgrey)',
            borderRadius: '2px',
            cursor: page >= totalPages - 1 ? 'not-allowed' : 'pointer',
            background: 'transparent',
            opacity: page >= totalPages - 1 ? 0.4 : 1,
            pointerEvents: page >= totalPages - 1 ? 'none' : 'auto',
          }}
        >
          Next
        </button>
      </div>
    </div>
  )
}
