'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import type { CSSProperties, ReactNode, TouchEvent } from 'react'
import { useRouter } from 'next/navigation'
import { CircleHelp, Clock, Info, MessageSquare, Navigation, Phone, TriangleAlert } from 'lucide-react'
import { BadgeShell, StatusBadge } from '@/components/admin/StatusBadge'
import type { StatusBadgeVariant } from '@/components/admin/StatusBadge'
import { DRIVER_STEP_LABEL, TERMINAL_BOOKING_STATUSES } from '@/lib/booking-status'
import type { NavigationTarget } from '@/lib/driver-nav-url'
import type { DriverStep } from '@/lib/booking-status'
import { DRIVER_SCREEN_TEXT } from '@/lib/gnet-test-flag'
import {
  DRIVER_STATUS_LABEL,
  formatPickupDate,
  formatPickupTime,
  formatPragueTime,
  formatPragueUnlock,
} from '@/lib/driver-trip-format'
import { driverHelpConfigPath, openDriverHelpPage, saveDriverHelpConfig } from '@/lib/driver-help-contract'
import SlideToAdvance from './SlideToAdvance'
import type { SlideState } from './SlideToAdvance'
import type { DriverTripCash } from '@/lib/driver-trip-step'
import ConfirmStepDialog from './ConfirmStepDialog'
import NavigateChooser from './NavigateChooser'
import TripCompleted from './TripCompleted'
import TripMap from './TripMap'
import NoShowBlock from './NoShowBlock'
import StopMarks from './StopMarks'
import PositionStatusLine from './PositionStatusLine'
import { useDriverPosition } from './useDriverPosition'
import type { DriverStopMarkView } from '@/lib/stop-marks'
import TripDetails, { AirportLine, vehicleCollapsedLine } from './TripDetails'
import type { DriverVehicle } from './TripDetails'
import DriverBackLink from '@/components/driver/DriverBackLink'
import type { DriverReservationView } from '@/lib/reservation-content'
import { LOAD_FAILED_TEXT, NAME_NOT_GIVEN, NO_PHONE_TEXT, PHONE_NOT_GIVEN, passengerCountLabel, phoneHintText } from '@/lib/reservation-display'

export interface TripScreenProps {
  token: string
  view: {
    status: string
    nextStep: DriverStep | null
    lockReason: 'too_early' | 'waiting' | null
    unlocksAt: string | null
  }
  trip: {
    bookingReference: string
    /** Phase 100 (D-10): a test trip is marked TEST on the sheet. Absent = false. */
    isTest?: boolean
    pickupDate: string
    pickupTime: string
    originAddress: string
    destinationAddress: string
    origin: { lat: number; lng: number } | null
    destination: { lat: number; lng: number } | null
    /** The card label computed on the server: the lead passenger and ' +N', or 'Name not given'. Never a phone number. */
    passengerName: string
    /** Backlog 999.15: the read-only link token of the name sign; absent = no button. */
    signToken?: string | null
    /** Phase 96 (D-05): the one gated driver view; the `phones` key of a passenger does not exist before pickup - 60 min. */
    reservation: DriverReservationView
    vehicleLabel: string
    /** Phase 98 (D-02, D-11): the trip's fleet vehicle; null when the office has not chosen one. Display only. */
    vehicle: DriverVehicle | null
    driverName: string | null
    flight: string | null
    distanceKm: number | null
    /** Phase 91 (STOP-05): the flight's landing; null for a booking without one. */
    landing: { date: string; time: string; offsetMin: number } | null
    /** Phase 91 (STOP-05): 'HH:MM' Prague, pickup + the live no-show wait; null when the pickup is unknown. */
    freeWaitUntil: string | null
    /** Phase 91 (STOP-04): the stops in order, with the wait at each; never a fee. */
    stops: Array<{
      position: number
      address: string
      waitMinutes: number
      lat: number | null
      lng: number | null
      /** Phase 96 (D-15): the airport line of an airport stop ('VIE'); absent or null for any other stop. */
      airport?: string | null
    }>
    /** Phase 96 (D-13): a partner (GNet) booking; its stops never show waiting text. Absent = false. */
    isPartner?: boolean
    /** Phase 96 (D-14, RECV-07): an hourly booking; duration is the formatted booked time, null when unknown. */
    hourly?: { duration: string | null } | null
    /** Phase 93 (TRIP-04): a day trip (trip_type 'tour'); absent for every other booking. The drop-off is the destination, the return is the pickup. */
    tour?: { title: string; hoursText: string | null; description?: string } | null
  }
  initialNote: string | null
  /** Phase 99 (D-13): a partner change not yet confirmed; driver labels only, never values. Absent when none. */
  partnerChange?: { labels: string[]; at: string }
  /** Phase 101 (D-02, D-05): set only for a partner trip while position sharing is switched on. */
  positionSharing?: boolean
  /** Phase 98 (D-15, D-16): the marks already saved for this booking (times and has-position flags only); [] when none. */
  initialStopMarks?: DriverStopMarkView[]
  /** D-15: server-computed unlock instant and the open request (both null outside on_location). */
  noShow: { availableAt: string | null; requestedAt: string | null }
  /** Phase 89 (D-11): present only for a cash_guarantee booking; a formatted label, never a number. */
  cash?: DriverTripCash
  /** Phase 94 (D-01): set only by the driver cabinet; the header then gets Back, a centered wordmark and Help. */
  backHref?: string
  /** Phase 94 (D-11): the driver's own fee as a formatted label, cabinet only; never a number, never on the token page. */
  driverFee?: string | null
}

type BannerKind = 'info' | 'amber' | 'danger'
interface Banner {
  kind: BannerKind
  text: string
}

const INFO_BANNER_MS = 8000
// UI-SPEC "Freshness": the server view is re-rendered every 30 s while the page is visible.
const REFRESH_MS = 30_000

const SAVE_ERROR =
  'Could not save this step. Your trip was not changed. Check your connection and try again.'
const NO_SHOW_ERROR =
  'Could not send the request. Your trip was not changed. Check your connection and try again.'

// The server may take a moment to re-render after router.refresh(); never stay "Saving…" forever.
const SETTLE_TIMEOUT_MS = 8000
// 87-UAT gap 3: the help config request gives up after 10 s (the call link stays available).
const HELP_CHAT_TIMEOUT_MS = 10_000
// setTimeout cannot take a delay above 2^31-1 ms.
const MAX_TIMEOUT_MS = 2_147_483_647

const visuallyHidden: CSSProperties = {
  position: 'absolute',
  width: 1,
  height: 1,
  margin: -1,
  padding: 0,
  overflow: 'hidden',
  clip: 'rect(0 0 0 0)',
  whiteSpace: 'nowrap',
  border: 0,
}

const BANNER_ICON: Record<BannerKind, ReactNode> = {
  info: <Info size={20} aria-hidden="true" />,
  amber: <Clock size={20} aria-hidden="true" />,
  danger: <TriangleAlert size={20} aria-hidden="true" />,
}

function statusLabel(status: string): string {
  return DRIVER_STATUS_LABEL[status] ?? status
}

interface StepResponseBody {
  ok?: boolean
  status?: string
  nextStep?: DriverStep | null
  error?: string
  unlocksAt?: string
  completedAt?: string
  noShowRequestedAt?: string
  noShowAvailableAt?: string
}

const SWIPE_MIN_PX = 24

/** True when the airport line ends in a flight number ('PRG · LH 1234', 'PRG · 1234'); 'PRG' or 'PRG · FBO' do not. */
function airportLineHasFlight(line: string | null): boolean {
  if (!line) return false
  const last = line.trim().split(/\s+/).pop() ?? ''
  return /^\d{1,5}$/.test(last)
}

export default function TripScreen({
  token,
  view,
  trip,
  initialNote,
  initialStopMarks = [],
  partnerChange,
  positionSharing,
  noShow,
  cash,
  backHref,
  driverFee,
}: TripScreenProps) {
  const router = useRouter()
  const [dialogOpen, setDialogOpen] = useState(false)
  const [helpOpen, setHelpOpen] = useState(false)
  const [helpChat, setHelpChat] = useState<'idle' | 'opening' | 'error'>('idle')
  const [navTarget, setNavTarget] = useState<{
    title: 'Navigate to pickup' | 'Navigate to drop-off'
    address: string
    target: NavigationTarget
  } | null>(null)
  const [completedAt, setCompletedAt] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [dialogError, setDialogError] = useState<string | null>(null)
  const [banner, setBanner] = useState<Banner | null>(null)
  const [announcement, setAnnouncement] = useState('')
  // Status the server confirmed; the control keeps "Saving…" until the refreshed view reaches it.
  const [settlingTo, setSettlingTo] = useState<string | null>(null)
  const [nowMs, setNowMs] = useState(() => Date.now())
  const [noShowDialogOpen, setNoShowDialogOpen] = useState(false)
  const [expanded, setExpanded] = useState(false)
  // A short vertical swipe opens (up) or closes (down) the details; the tap on the handle still toggles.
  // Collapsed: the whole sheet takes the swipe. Expanded: only the sheet head, the rest scrolls.
  // Those areas carry touch-action: none, so the browser never turns the gesture into a scroll and
  // cancels it. The swipe is decided while the finger moves, not only when it lifts. The click that
  // follows a swipe is swallowed so it does not undo it.
  const swipeStart = useRef<{ x: number; y: number } | null>(null)
  const swipedRef = useRef(false)
  const scrollRef = useRef<HTMLDivElement>(null)
  const sheetRef = useRef<HTMLElement>(null)
  const trySwipe = (point: { clientX: number; clientY: number } | undefined) => {
    const start = swipeStart.current
    if (!start || !point) return
    const dx = point.clientX - start.x
    const dy = point.clientY - start.y
    // Vertical only, past the threshold.
    if (Math.abs(dy) < SWIPE_MIN_PX || Math.abs(dx) > Math.abs(dy)) return
    swipeStart.current = null
    swipedRef.current = true
    // The synthetic click follows touchend at once; never let a stale flag eat a later click.
    window.setTimeout(() => {
      swipedRef.current = false
    }, 400)
    setExpanded(dy < 0)
  }
  const sheetSwipe = {
    onTouchStart: (e: TouchEvent) => {
      const t = e.touches[0]
      swipeStart.current = t ? { x: t.clientX, y: t.clientY } : null
      swipedRef.current = false
    },
    onTouchMove: (e: TouchEvent) => trySwipe(e.touches[0]),
    onTouchCancel: () => {
      swipeStart.current = null
    },
    onTouchEnd: (e: TouchEvent) => {
      trySwipe(e.changedTouches[0])
      swipeStart.current = null
    },
  }
  const sheetSwipeProps = expanded ? {} : sheetSwipe
  const headSwipeProps = expanded ? sheetSwipe : {}

  // Opening the details brings the sheet to the top of the scroll area, so they are in view at once;
  // closing returns to the map. The first render never scrolls.
  const expandedOnce = useRef(false)
  useEffect(() => {
    if (!expanded && !expandedOnce.current) return
    expandedOnce.current = true
    const area = scrollRef.current
    if (!area || typeof area.scrollTo !== 'function') return
    const calm = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
    area.scrollTo({ top: expanded ? (sheetRef.current?.offsetTop ?? 0) : 0, behavior: calm ? 'auto' : 'smooth' })
  }, [expanded])
  // The note draft lives here: it survives collapsing the sheet and router.refresh() re-renders.
  const [noteDraft, setNoteDraft] = useState(initialNote ?? '')
  // Request time from this session's 200 answer; the refreshed server props take over afterwards.
  const [noShowSentAt, setNoShowSentAt] = useState<string | null>(null)
  const sendingRef = useRef(false)
  const helpChatBusyRef = useRef(false)
  // Phase 99 (D-13): the change confirmed in this session, by its time, so a later change shows the block again.
  const [seenChangeAt, setSeenChangeAt] = useState<string | null>(null)
  const [seenState, setSeenState] = useState<'idle' | 'saving' | 'error'>('idle')
  const seenBusyRef = useRef(false)
  // Phase 101 (D-02..D-08): the position of a partner trip. It has its own requests and shares nothing with the steps.
  // Sharing follows the server's answer to a step (D-05, D-06) until the view moves off the status it was answered
  // over: `settlingTo` is dropped after 8 s to free the step control, and a late refresh must not read the phone again
  // after "Passenger on board".
  const [stepAnswer, setStepAnswer] = useState<{ status: string; over: string } | null>(null)
  const [settlingSeen, setSettlingSeen] = useState<string | null>(null)
  if (settlingSeen !== settlingTo) {
    setSettlingSeen(settlingTo)
    if (settlingTo !== null) setStepAnswer({ status: settlingTo, over: view.status })
  } else if (stepAnswer !== null && stepAnswer.over !== view.status) {
    setStepAnswer(null)
  }
  const position = useDriverPosition({
    token,
    enabled: positionSharing === true && completedAt === null,
    status: stepAnswer?.over === view.status ? stepAnswer.status : view.status,
  })

  const noShowActive = view.status === 'on_location'
  // Phase 96 (D-15): the airport lines of the two legs come from the one gated loader; nothing when it failed.
  const airport = trip.reservation.ok ? trip.reservation.airport : { pickup: null, dropoff: null }
  // When an airport line already carries the flight number the separate Flight row would only repeat it.
  const airportCarriesFlight = airportLineHasFlight(airport.pickup) || airportLineHasFlight(airport.dropoff)
  const noShowRequestedAt = noShowActive ? (noShow.requestedAt ?? noShowSentAt) : null
  const noShowAvailableMs = noShow.availableAt ? Date.parse(noShow.availableAt) : Number.NaN

  // Server props are the truth: whenever they report a different request state (a refresh brought
  // the stored request, or the office dismissed it), the local copy of the answer is dropped.
  useEffect(() => {
    setNoShowSentAt(null)
  }, [noShow.requestedAt])

  // The caption flips to the button at availableAt with one timer (the server still rejects an early ask).
  useEffect(() => {
    if (!noShowActive || noShow.requestedAt || !Number.isFinite(noShowAvailableMs)) return
    const delay = noShowAvailableMs - Date.now()
    if (delay <= 0) {
      setNowMs(Date.now())
      return
    }
    const id = setTimeout(() => setNowMs(Date.now()), Math.min(delay, MAX_TIMEOUT_MS))
    return () => clearTimeout(id)
  }, [noShowActive, noShow.requestedAt, noShowAvailableMs])

  const unlocksAtMs = view.unlocksAt ? Date.parse(view.unlocksAt) : Number.NaN
  const stillEarly =
    view.lockReason === 'too_early' && Number.isFinite(unlocksAtMs) ? nowMs < unlocksAtMs : view.lockReason === 'too_early'

  // The knob flips from locked-early to ready at the unlock instant (one timer, no polling).
  useEffect(() => {
    if (view.lockReason !== 'too_early' || !Number.isFinite(unlocksAtMs)) return
    const delay = unlocksAtMs - Date.now()
    if (delay <= 0) {
      setNowMs(Date.now())
      return
    }
    const id = setTimeout(() => {
      setNowMs(Date.now())
      setAnnouncement('Start step unlocked.')
    }, Math.min(delay, MAX_TIMEOUT_MS))
    return () => clearTimeout(id)
  }, [view.lockReason, unlocksAtMs])

  // Freshness (no polling endpoint): re-render the server view every 30 s while visible, when the page
  // becomes visible again and when the connection returns. Stops on a terminal status and once the
  // in-session completed screen is showing (the link is closed, a refresh would drop that summary).
  const refreshable = completedAt === null && !(TERMINAL_BOOKING_STATUSES as ReadonlySet<string>).has(view.status)
  useEffect(() => {
    if (!refreshable) return
    const visible = () => document.visibilityState === 'visible'
    const timer = setInterval(() => {
      if (visible()) router.refresh()
    }, REFRESH_MS)
    const onVisibility = () => {
      if (!visible()) return
      // Timers are throttled while hidden: re-check the unlock / no-show instants against the clock.
      setNowMs(Date.now())
      router.refresh()
    }
    const onOnline = () => router.refresh()
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('online', onOnline)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('online', onOnline)
    }
  }, [refreshable, router])

  // Info banners clear on their own after 8 s (UI-SPEC: banners clear on the next success or after 8 s).
  useEffect(() => {
    if (banner?.kind !== 'info') return
    const id = setTimeout(() => setBanner(null), INFO_BANNER_MS)
    return () => clearTimeout(id)
  }, [banner])

  // The refreshed server view reached the status we are waiting for: leave the settling state.
  useEffect(() => {
    if (settlingTo !== null && view.status === settlingTo) setSettlingTo(null)
  }, [view.status, settlingTo])

  useEffect(() => {
    if (settlingTo === null) return
    const id = setTimeout(() => setSettlingTo(null), SETTLE_TIMEOUT_MS)
    return () => clearTimeout(id)
  }, [settlingTo])

  const nextStep = view.nextStep
  const stepLabel = nextStep ? DRIVER_STEP_LABEL[nextStep] : ''

  let slideState: SlideState
  let slideLabel = stepLabel
  let secondaryLine: string | undefined
  if (view.lockReason === 'waiting' || nextStep === null) {
    slideState = 'locked-waiting'
    slideLabel = 'Waiting for the office'
    secondaryLine = 'The office has not released this trip yet.'
  } else if (stillEarly) {
    slideState = 'locked-early'
    slideLabel = 'Too early to start'
    secondaryLine = view.unlocksAt ? formatPragueUnlock(view.unlocksAt, nowMs) : 'Not unlocked yet'
  } else if (submitting || settlingTo !== null) {
    slideState = 'submitting'
  } else if (dialogOpen) {
    slideState = 'awaiting-confirm'
  } else {
    slideState = 'ready'
  }

  const cancelDialog = useCallback(() => {
    if (sendingRef.current) return
    setDialogOpen(false)
    setDialogError(null)
  }, [])

  const activate = useCallback(() => {
    if (sendingRef.current) return
    setDialogError(null)
    setDialogOpen(true)
  }, [])

  // 400 invalid_token, 429 and 409 step_conflict mean the same for a step and for a no-show request.
  // Returns true when the answer was one of those and has been handled.
  const handleSharedFailure = useCallback(
    (status: number, body: StepResponseBody | null, closeDialog: () => void): boolean => {
      if (status === 400 && body?.error === 'invalid_token') {
        // The link died while the screen was open: the refreshed page renders the ended view.
        closeDialog()
        router.refresh()
        return true
      }
      if (status === 429) {
        closeDialog()
        setBanner({ kind: 'amber', text: 'Too many taps. Wait a moment and try again.' })
        return true
      }
      if (status === 409 && body?.error === 'step_conflict') {
        closeDialog()
        setBanner({
          kind: 'info',
          text: `The office has updated this trip (${statusLabel(body.status ?? view.status)}). Showing the latest step.`,
        })
        router.refresh()
        return true
      }
      return false
    },
    [router, view.status],
  )

  const postProgress = useCallback(
    async (payload: Record<string, unknown>): Promise<{ status: number; body: StepResponseBody | null }> => {
      const res = await fetch(`/api/driver/trip/${token}/progress`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      let body: StepResponseBody | null = null
      try {
        body = (await res.json()) as StepResponseBody
      } catch {
        body = null
      }
      return { status: res.status, body }
    },
    [token],
  )

  const openHelp = useCallback(() => {
    setHelpChat('idle')
    setHelpOpen(true)
  }, [])

  const closeHelp = useCallback(() => {
    if (helpChatBusyRef.current) return
    setHelpOpen(false)
    setHelpChat('idle')
  }, [])

  // 87-UAT gap 3: fetch the driver identity, hand it to the tokenless help page through sessionStorage
  // and leave with a FULL page load (never the Next router), so the Chatwoot SDK never runs in a
  // document whose address carries the trip token.
  const openHelpChat = useCallback(async () => {
    if (helpChatBusyRef.current) return
    helpChatBusyRef.current = true
    setHelpChat('opening')
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), HELP_CHAT_TIMEOUT_MS)
    try {
      const res = await fetch(driverHelpConfigPath(token), { method: 'POST', signal: controller.signal })
      let body: unknown = null
      try {
        body = await res.json()
      } catch {
        body = null
      }
      if (res.status === 200 && saveDriverHelpConfig(body)) {
        // Stay "opening" while the browser leaves the page.
        openDriverHelpPage()
        return
      }
      if (res.status === 400 && (body as StepResponseBody | null)?.error === 'invalid_token') {
        // The link died while the screen was open: the refreshed page renders the ended view.
        helpChatBusyRef.current = false
        setHelpOpen(false)
        setHelpChat('idle')
        router.refresh()
        return
      }
      helpChatBusyRef.current = false
      setHelpChat('error')
    } catch {
      helpChatBusyRef.current = false
      setHelpChat('error')
    } finally {
      clearTimeout(timer)
    }
  }, [token, router])

  // "Back to trip" can restore this page from the back/forward cache with the chat button still
  // "Opening chat…": reset it so the driver can try again.
  useEffect(() => {
    const onPageShow = (e: PageTransitionEvent) => {
      if (!e.persisted) return
      helpChatBusyRef.current = false
      setHelpChat('idle')
    }
    window.addEventListener('pageshow', onPageShow)
    return () => window.removeEventListener('pageshow', onPageShow)
  }, [])

  const closeStepDialog = useCallback(() => setDialogOpen(false), [])
  const closeNoShowDialog = useCallback(() => setNoShowDialogOpen(false), [])

  const submit = useCallback(async () => {
    if (!nextStep || sendingRef.current) return
    sendingRef.current = true
    setSubmitting(true)
    setDialogError(null)
    try {
      const { status, body } = await postProgress({ step: nextStep })

      if (status === 200 && body?.ok && typeof body.status === 'string') {
        // Server truth only: the screen re-renders from router.refresh(), never from local state.
        setDialogOpen(false)
        setBanner(null)
        setAnnouncement(`Status updated: ${DRIVER_STEP_LABEL[nextStep]}.`)
        if (body.status === 'completed') {
          // The link is closed now: a refresh would render the details-free re-opened view, so the
          // in-session summary is built from the server's 200 answer and no refresh is requested.
          setCompletedAt(body.completedAt ?? new Date().toISOString())
        } else {
          setSettlingTo(body.status)
          router.refresh()
        }
      } else if (handleSharedFailure(status, body, closeStepDialog)) {
        // handled
      } else if (status === 409 && body?.error === 'too_early') {
        setDialogOpen(false)
        setBanner({
          kind: 'amber',
          text: body.unlocksAt
            ? `Too early to start. This step unlocks at ${formatPragueTime(body.unlocksAt)}.`
            : 'Too early to start.',
        })
        router.refresh()
      } else {
        setDialogError(SAVE_ERROR)
      }
    } catch {
      setDialogError(SAVE_ERROR)
    } finally {
      sendingRef.current = false
      setSubmitting(false)
    }
  }, [nextStep, router, postProgress, handleSharedFailure, closeStepDialog])

  const cancelNoShowDialog = useCallback(() => {
    if (sendingRef.current) return
    setNoShowDialogOpen(false)
    setDialogError(null)
  }, [])

  const openNoShowDialog = useCallback(() => {
    if (sendingRef.current) return
    setDialogError(null)
    setNoShowDialogOpen(true)
  }, [])

  // D-15: the driver only asks. Nothing is posted until the dialog's primary button; the status never changes.
  const submitNoShow = useCallback(async () => {
    if (sendingRef.current) return
    sendingRef.current = true
    setSubmitting(true)
    setDialogError(null)
    try {
      const { status, body } = await postProgress({ action: 'request_no_show' })

      if (status === 200 && body?.ok) {
        setNoShowDialogOpen(false)
        setBanner(null)
        setNoShowSentAt(body.noShowRequestedAt ?? new Date().toISOString())
        setAnnouncement('No-show requested.')
        router.refresh()
      } else if (handleSharedFailure(status, body, closeNoShowDialog)) {
        // handled
      } else if (status === 409 && body?.error === 'too_early') {
        setNoShowDialogOpen(false)
        setBanner({
          kind: 'amber',
          text: body.noShowAvailableAt
            ? `Too early to request a no-show. You can request it after ${formatPragueTime(body.noShowAvailableAt)}.`
            : 'Too early to request a no-show.',
        })
        router.refresh()
      } else {
        setDialogError(NO_SHOW_ERROR)
      }
    } catch {
      setDialogError(NO_SHOW_ERROR)
    } finally {
      sendingRef.current = false
      setSubmitting(false)
    }
  }, [router, postProgress, handleSharedFailure, closeNoShowDialog])

  // Phase 99 (D-13): "Seen" sends the time of the block on screen, so nothing newer is confirmed; the server takes the
  // assignment from the token. It has its own busy flag, so confirming a change never blocks a step, a stop mark or a
  // no-show request.
  const confirmPartnerChange = useCallback(async () => {
    if (!partnerChange || seenBusyRef.current) return
    seenBusyRef.current = true
    setSeenState('saving')
    try {
      const { status, body } = await postProgress({ action: 'ack_partner_change', at: partnerChange.at })
      if (status === 200 && body?.ok) {
        setSeenChangeAt(partnerChange.at)
        setSeenState('idle')
        setAnnouncement('Change confirmed.')
      } else if (status === 400 && handleSharedFailure(status, body, () => {})) {
        // A dead link: the refreshed page renders the ended view. There is no dialog to close.
        setSeenState('idle')
      } else {
        setSeenState('error')
      }
    } catch {
      setSeenState('error')
    } finally {
      seenBusyRef.current = false
    }
  }, [partnerChange, postProgress, handleSharedFailure])

  const badgeVariant = view.status as StatusBadgeVariant
  const statusBadge = <StatusBadge variant={badgeVariant} label={statusLabel(view.status)} />

  if (completedAt !== null) {
    return (
      <TripCompleted
        variant="in-session"
        summary={{
          bookingReference: trip.bookingReference,
          isTest: trip.isTest,
          pickupDate: trip.pickupDate,
          completedAt,
        }}
        {...(cash ? { token, cash } : {})}
        {...(backHref ? { backHref } : {})}
      />
    )
  }

  return (
    <main
      style={{
        boxSizing: 'border-box',
        width: '100%',
        maxWidth: 480,
        margin: '0 auto',
        // The screen is exactly one viewport tall and never scrolls as a document: the content scrolls
        // inside, the step control below it is a plain row at the bottom and cannot move.
        height: '100dvh',
        overflow: 'hidden',
        display: 'flex',
        flexDirection: 'column',
        fontFamily: 'var(--font-montserrat)',
        color: 'var(--admin-text)',
      }}
    >
      <div
        ref={scrollRef}
        data-testid="driver-trip-scroll"
        style={{
          position: 'relative',
          flex: 1,
          minHeight: 0,
          overflowY: 'auto',
          overscrollBehavior: 'contain',
          WebkitOverflowScrolling: 'touch',
        }}
      >
      <div style={{ minHeight: '100%', display: 'flex', flexDirection: 'column' }}>
      <header
        style={{
          boxSizing: 'border-box',
          height: 56,
          padding: '0 24px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          background: 'var(--admin-bg)',
          flexShrink: 0,
          // Cabinet (D-01): three fixed slots, so the wordmark stays centered and Help stays right when it is hidden.
          ...(backHref ? { display: 'grid', gridTemplateColumns: '1fr auto 1fr' } : {}),
        }}
      >
        {/* D-18: Help only on the token page. The cabinet (Phase 94, D-01) sets backHref: Back left, wordmark centered. */}
        {backHref ? (
          <span style={{ gridColumn: 1, justifySelf: 'start' }}>
            <DriverBackLink href={backHref} />
          </span>
        ) : null}
        <span
          className={backHref ? 'admin-wordmark driver-wordmark-optional' : 'admin-wordmark'}
          style={backHref ? { gridColumn: 2 } : undefined}
        >
          PRESTIGO
        </span>
        <button
          type="button"
          data-driver-focus=""
          onClick={openHelp}
          style={{
            ...(backHref ? { gridColumn: 3, justifySelf: 'end' } : {}),
            boxSizing: 'border-box',
            minWidth: 48,
            minHeight: 48,
            padding: '0 12px',
            display: 'inline-flex',
            alignItems: 'center',
            gap: 8,
            background: 'transparent',
            border: '1px solid var(--admin-border-strong)',
            borderRadius: 'var(--admin-radius-md)',
            color: 'var(--admin-text)',
            fontFamily: 'inherit',
            fontSize: 'var(--driver-fs-body)',
            fontWeight: 400,
            cursor: 'pointer',
          }}
        >
          <CircleHelp size={20} aria-hidden="true" />
          Help
        </button>
      </header>

      {partnerChange && partnerChange.at !== seenChangeAt ? (
        <PartnerChangeBlock labels={partnerChange.labels} state={seenState} onSeen={confirmPartnerChange} />
      ) : null}

      <PassengerCard name={trip.passengerName} />

      <TripMap
        origin={trip.origin}
        destination={trip.destination}
        originAddress={trip.originAddress}
        destinationAddress={trip.destinationAddress}
        distanceKm={trip.distanceKm}
        stops={trip.stops}
      />

      <section
        ref={sheetRef}
        aria-label="Trip"
        {...sheetSwipeProps}
        style={{
          boxSizing: 'border-box',
          flex: 1,
          touchAction: expanded ? 'auto' : 'none',
          marginTop: 16,
          background: 'var(--admin-surface)',
          border: '1px solid var(--admin-border)',
          borderBottom: 'none',
          borderRadius: 'var(--admin-radius-lg) var(--admin-radius-lg) 0 0',
          boxShadow: 'var(--admin-shadow-sheet)',
          padding: '16px 24px',
          display: 'flex',
          flexDirection: 'column',
          gap: 16,
        }}
      >
        <button
          type="button"
          data-driver-focus=""
          aria-expanded={expanded}
          aria-label={expanded ? 'Hide trip details' : 'Show trip details'}
          onClick={() => {
            if (swipedRef.current) {
              swipedRef.current = false
              return
            }
            setExpanded((v) => !v)
          }}
          {...headSwipeProps}
          style={{
            touchAction: 'none',
            boxSizing: 'border-box',
            alignSelf: 'center',
            width: '100%',
            minHeight: 48,
            margin: '-16px 0 -32px',
            padding: 0,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            background: 'transparent',
            border: 'none',
            cursor: 'pointer',
          }}
        >
          {/* Bar only, no chevron; tap toggles, a short swipe up / down opens / closes. */}
          <span
            aria-hidden="true"
            style={{ width: 40, height: 4, borderRadius: 2, background: 'var(--admin-border-strong)' }}
          />
        </button>

        <div
          {...headSwipeProps}
          style={{ touchAction: 'none', display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 16 }}
        >
          <div>
            <div
              style={{
                fontSize: 'var(--driver-fs-display)',
                fontWeight: 500,
                lineHeight: 1.1,
                fontVariantNumeric: 'tabular-nums',
              }}
            >
              {formatPickupTime(trip.pickupTime)}
            </div>
            <div
              style={{
                fontSize: 'var(--driver-fs-label)',
                fontWeight: 400,
                lineHeight: 1.4,
                color: 'var(--admin-text-muted)',
              }}
            >
              {formatPickupDate(trip.pickupDate)}
            </div>
            {trip.vehicle ? (
              <div
                data-testid="driver-vehicle-line"
                style={{
                  fontSize: 'var(--driver-fs-label)',
                  fontWeight: 400,
                  lineHeight: 1.4,
                  color: 'var(--admin-text-muted)',
                  overflowWrap: 'anywhere',
                }}
              >
                {vehicleCollapsedLine(trip.vehicle)}
              </div>
            ) : null}
          </div>
          {trip.isTest ? (
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: '4px' }}>
              {statusBadge}
              <span data-testid="driver-test-mark" style={{ display: 'flex' }}>
                <BadgeShell family="neutral" label={DRIVER_SCREEN_TEXT.chip} />
              </span>
            </div>
          ) : (
            statusBadge
          )}
        </div>

        {trip.tour ? (
          <div data-testid="driver-tour-line" style={{ display: 'flex', flexDirection: 'column', gap: 4, minWidth: 0 }}>
            <p style={{ margin: 0, fontSize: 'var(--driver-fs-body)', fontWeight: 500, lineHeight: 1.5, color: 'var(--admin-text)', overflowWrap: 'anywhere' }}>
              {trip.tour.title}
            </p>
            {trip.tour.hoursText ? (
              <p style={{ margin: 0, fontSize: 'var(--driver-fs-label)', fontWeight: 400, lineHeight: 1.4, color: 'var(--admin-text-muted)' }}>
                {`${trip.tour.hoursText}. Return to the pickup address.`}
              </p>
            ) : null}
            {trip.tour.description ? (
              <p
                data-testid="driver-tour-description"
                style={{ margin: 0, fontSize: 'var(--driver-fs-label)', fontWeight: 400, lineHeight: 1.5, color: 'var(--admin-text)', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}
              >
                {trip.tour.description}
              </p>
            ) : null}
          </div>
        ) : null}

        {trip.hourly && !trip.tour ? (
          <p
            data-testid="driver-hourly-line"
            style={{ margin: 0, fontSize: 'var(--driver-fs-body)', fontWeight: 500, lineHeight: 1.5, color: 'var(--admin-text)', overflowWrap: 'anywhere' }}
          >
            {trip.hourly.duration ? `Hourly trip \u00b7 ${trip.hourly.duration}` : 'Hourly trip'}
          </p>
        ) : null}

        <ol style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column' }}>
          <AddressRow
            caption="Pickup"
            address={trip.originAddress}
            point={trip.origin}
            navigateLabel="Navigate to pickup"
            onNavigate={() =>
              setNavTarget({
                title: 'Navigate to pickup',
                address: trip.originAddress,
                target: trip.origin ?? { address: trip.originAddress },
              })
            }
            clamp={!expanded}
            airport={airport.pickup}
            airportTestId="driver-airport-line-pickup"
            dot="filled"
            connector
          />
          <AddressRow
            caption="Drop-off"
            address={trip.destinationAddress}
            point={trip.destination}
            navigateLabel="Navigate to drop-off"
            onNavigate={() =>
              setNavTarget({
                title: 'Navigate to drop-off',
                address: trip.destinationAddress,
                target: trip.destination ?? { address: trip.destinationAddress },
              })
            }
            clamp={!expanded}
            airport={airport.dropoff}
            airportTestId="driver-airport-line-dropoff"
            dot="ring"
          />
        </ol>

        <PositionStatusLine enabled={positionSharing === true && completedAt === null} state={position.state} />

        {view.status === 'on_board' && trip.stops.length > 0 ? (
          <StopMarks
            token={token}
            stops={trip.stops.map((stop) => ({ position: stop.position, address: stop.address }))}
            initialMarks={initialStopMarks}
          />
        ) : null}

        {expanded ? (
          <PassengerList reservation={trip.reservation} leadName={trip.passengerName} signToken={trip.signToken ?? null} />
        ) : null}

        {expanded ? (
          <TripDetails
            token={token}
            bookingReference={trip.bookingReference}
            isTest={trip.isTest}
            driverName={trip.driverName}
            vehicleLabel={trip.vehicleLabel}
            vehicle={trip.vehicle}
            flight={airportCarriesFlight ? null : trip.flight}
            partnerNotes={trip.reservation.ok ? trip.reservation.notes : []}
            pickupTime={trip.pickupTime}
            landing={trip.landing}
            freeWaitUntil={trip.freeWaitUntil}
            stops={trip.stops}
            isPartner={trip.isPartner === true}
            isCash={cash !== undefined}
            driverFee={driverFee}
            draft={noteDraft}
            onDraftChange={setNoteDraft}
          />
        ) : null}

        {noShowActive ? (
          <NoShowBlock
            availableAt={noShow.availableAt}
            requestedAt={noShowRequestedAt}
            nowMs={nowMs}
            onRequest={openNoShowDialog}
          />
        ) : null}

      </section>
      </div>
      </div>

      {/* Always the last row of the screen: outside the scroll area, so it never moves with the content. */}
      <div
        data-testid="driver-step-bar"
        style={{
          boxSizing: 'border-box',
          flexShrink: 0,
          background: 'var(--admin-surface)',
          borderTop: '1px solid var(--admin-border)',
          borderLeft: '1px solid var(--admin-border)',
          borderRight: '1px solid var(--admin-border)',
          padding: '16px 24px calc(16px + env(safe-area-inset-bottom))',
          display: 'flex',
          flexDirection: 'column',
          gap: 8,
        }}
      >
          {banner ? (
            <div
              role={banner.kind === 'danger' ? 'alert' : 'status'}
              style={{
                display: 'flex',
                alignItems: 'flex-start',
                gap: 8,
                padding: '8px 16px',
                borderRadius: 'var(--admin-radius-md)',
                background: `var(--status-${banner.kind}-bg)`,
                color: `var(--status-${banner.kind}-fg)`,
                fontSize: 'var(--driver-fs-body)',
                fontWeight: 400,
                lineHeight: 1.5,
              }}
            >
              <span style={{ flexShrink: 0, paddingTop: 2 }}>{BANNER_ICON[banner.kind]}</span>
              <span>{banner.text}</span>
            </div>
          ) : null}
          <SlideToAdvance label={slideLabel} state={slideState} secondaryLine={secondaryLine} onActivate={activate} />
      </div>

      <div aria-live="polite" style={visuallyHidden}>
        {announcement}
      </div>

      {navTarget ? (
        <NavigateChooser
          title={navTarget.title}
          address={navTarget.address}
          target={navTarget.target}
          onClose={() => setNavTarget(null)}
        />
      ) : null}

      {helpOpen ? (
        <ConfirmStepDialog
          mode="help"
          submitting={helpChat === 'opening'}
          error={null}
          chat={{ state: helpChat, onOpen: openHelpChat }}
          onConfirm={closeHelp}
          onCancel={closeHelp}
        />
      ) : null}

      {noShowDialogOpen && noShowActive ? (
        <ConfirmStepDialog
          mode="no-show"
          submitting={submitting}
          error={dialogError}
          onConfirm={submitNoShow}
          onCancel={cancelNoShowDialog}
        />
      ) : null}

      {dialogOpen && nextStep ? (
        <ConfirmStepDialog
          mode="step"
          stepLabel={DRIVER_STEP_LABEL[nextStep]}
          isFinal={nextStep === 'completed'}
          cash={cash && cash.state === 'due' ? { amountLabel: cash.amountLabel } : undefined}
          positionNotice={positionSharing === true && nextStep === 'en_route'}
          submitting={submitting}
          error={dialogError}
          onConfirm={submit}
          onCancel={cancelDialog}
        />
      ) : null}
    </main>
  )
}

// Phase 99 (D-13): what the partner changed, above everything else on the sheet. Fixed labels only; it covers no
// control and disables none.
function PartnerChangeBlock({
  labels,
  state,
  onSeen,
}: {
  labels: string[]
  state: 'idle' | 'saving' | 'error'
  onSeen: () => void
}) {
  const line: CSSProperties = {
    margin: 0,
    fontSize: 'var(--driver-fs-body)',
    fontWeight: 400,
    lineHeight: 1.5,
    overflowWrap: 'anywhere',
  }
  return (
    <section
      aria-label="Changed by partner"
      style={{
        boxSizing: 'border-box',
        margin: '0 24px 16px',
        padding: 16,
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
        borderRadius: 'var(--admin-radius-md)',
        background: 'var(--status-amber-bg)',
        color: 'var(--status-amber-fg)',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <Info size={20} aria-hidden="true" />
        <h2 style={{ ...line, fontFamily: 'inherit', fontWeight: 500 }}>Changed by partner</h2>
      </div>
      <p style={line}>{`Changed: ${labels.join(', ')}. The details on this screen are up to date.`}</p>
      {state === 'error' ? (
        <p role="alert" style={{ ...line, fontWeight: 500 }}>
          Could not save. Try again.
        </p>
      ) : null}
      <button
        type="button"
        data-driver-focus=""
        onClick={onSeen}
        disabled={state === 'saving'}
        style={{ ...iconButtonStyle, width: '100%', fontFamily: 'inherit', fontSize: 'var(--driver-fs-body)', fontWeight: 500, cursor: 'pointer' }}
      >
        {state === 'saving' ? 'Saving…' : 'Seen'}
      </button>
    </section>
  )
}

// Owner 2026-11-03 (after the 87 UAT): the card above the map shows only who to meet; the phone,
// the contact buttons and the booking / driver / vehicle rows live in the expanded sheet.
function PassengerCard({ name }: { name: string }) {
  return (
    <div
      style={{
        boxSizing: 'border-box',
        margin: '0 24px',
        padding: 16,
        background: 'var(--admin-surface)',
        border: '1px solid var(--admin-border)',
        borderRadius: 'var(--admin-radius-md)',
      }}
    >
      <span
        style={{
          fontSize: 'var(--driver-fs-label)',
          fontWeight: 500,
          lineHeight: 1.4,
          color: 'var(--admin-text-muted)',
        }}
      >
        Passenger
      </span>
      <p
        style={{
          margin: 0,
          overflow: 'hidden',
          whiteSpace: 'nowrap',
          textOverflow: 'ellipsis',
          fontSize: 'var(--driver-fs-heading)',
          fontWeight: 500,
          lineHeight: 1.2,
        }}
      >
        {name}
      </p>
    </div>
  )
}

const captionStyle: CSSProperties = {
  fontSize: 'var(--driver-fs-label)',
  fontWeight: 500,
  lineHeight: 1.4,
  color: 'var(--admin-text-muted)',
}

const mutedBodyStyle: CSSProperties = {
  margin: 0,
  fontSize: 'var(--driver-fs-body)',
  fontWeight: 400,
  lineHeight: 1.5,
  color: 'var(--admin-text-muted)',
  overflowWrap: 'anywhere',
}

// Phase 96 (D-01, D-02, D-04, D-05): every passenger by name, the exact name sign, and one call / SMS pair per number.
// A number exists in this markup only when the server loader put a `phones` array on the passenger (pickup - 60 min on);
// before that the muted hint stands in for it. Partner text is React text only, never markup.
function PassengerList({ reservation, leadName, signToken }: { reservation: DriverReservationView; leadName: string; signToken: string | null }) {
  const passengers = reservation.ok ? reservation.passengers : []
  const nameSign = reservation.ok ? reservation.nameSign : null
  return (
    <div data-testid="driver-passengers" style={{ display: 'flex', flexDirection: 'column', gap: 16, minWidth: 0 }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'baseline', columnGap: 8, rowGap: 4, minWidth: 0 }}>
        <span style={captionStyle}>Passengers</span>
        {reservation.ok ? (
          <span style={{ ...captionStyle, fontWeight: 400 }}>{passengerCountLabel(reservation.passengerCount)}</span>
        ) : null}
      </div>

      {nameSign ? (
        <div
          style={{
            boxSizing: 'border-box',
            display: 'flex',
            flexDirection: 'column',
            gap: 4,
            minWidth: 0,
            padding: 16,
            background: 'var(--admin-hover)',
            border: '1px solid var(--admin-border-strong)',
            borderRadius: 'var(--admin-radius-md)',
          }}
        >
          <span style={captionStyle}>Name sign</span>
          <p
            data-testid="driver-name-sign"
            style={{
              margin: 0,
              fontSize: 'var(--driver-fs-heading)',
              fontWeight: 500,
              lineHeight: 1.2,
              color: 'var(--admin-text)',
              whiteSpace: 'pre-wrap',
              overflowWrap: 'anywhere',
            }}
          >
            {nameSign}
          </p>
        </div>
      ) : null}

      {signToken ? (
        <a
          href={`/driver/sign/${signToken}`}
          target="_blank"
          rel="noopener"
          data-driver-focus=""
          data-testid="driver-name-sign-open"
          style={{
            boxSizing: 'border-box',
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            alignSelf: 'flex-start',
            minHeight: 44,
            padding: '10px 16px',
            border: '1px solid var(--admin-border-strong)',
            borderRadius: 'var(--admin-radius-md)',
            color: 'var(--admin-text)',
            textDecoration: 'none',
            fontSize: 'var(--driver-fs-label)',
            fontWeight: 500,
          }}
        >
          Show name sign
        </a>
      ) : null}

      {reservation.ok ? (
        <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 16, minWidth: 0 }}>
          {passengers.map((passenger, index) => {
            const label = passenger.name ?? NAME_NOT_GIVEN
            return (
              <li key={index} style={{ display: 'flex', flexDirection: 'column', gap: 4, minWidth: 0 }}>
                <p
                  style={
                    passenger.name
                      ? { margin: 0, fontSize: 'var(--driver-fs-body)', fontWeight: 400, lineHeight: 1.5, overflowWrap: 'anywhere' }
                      : mutedBodyStyle
                  }
                >
                  {label}
                </p>
                {Array.isArray(passenger.phones) ? (
                  passenger.phones.length > 0 ? (
                    passenger.phones.map((phone, phoneIndex) => (
                      <PhoneRow key={phoneIndex} phone={phone} name={passenger.name} />
                    ))
                  ) : (
                    <p style={mutedBodyStyle}>{PHONE_NOT_GIVEN}</p>
                  )
                ) : null}
              </li>
            )
          })}
        </ul>
      ) : (
        <p style={{ margin: 0, fontSize: 'var(--driver-fs-body)', fontWeight: 400, lineHeight: 1.5, overflowWrap: 'anywhere' }}>
          {leadName}
        </p>
      )}

      {!reservation.ok ? (
        <p role="status" style={mutedBodyStyle}>
          {LOAD_FAILED_TEXT}
        </p>
      ) : !reservation.hasPhones ? (
        <p data-testid="driver-no-phone" style={mutedBodyStyle}>
          {NO_PHONE_TEXT}
        </p>
      ) : reservation.phonesUnlockAt ? (
        <p data-testid="driver-phone-hint" style={mutedBodyStyle}>
          {phoneHintText(reservation.phonesUnlockAt)}
        </p>
      ) : null}
    </div>
  )
}

function PhoneRow({ phone, name }: { phone: string; name: string | null }) {
  // tel:/sms: need digits and an optional leading +; spaces and punctuation from the booking form are dropped.
  const dialable = phone.replace(/[^\d+]/g, '')
  const shown = phone.trim()
  const who = name ? `${name}, ${shown}` : shown
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, minWidth: 0 }}>
      <p
        style={{
          ...mutedBodyStyle,
          flex: 1,
          minWidth: 0,
          fontVariantNumeric: 'tabular-nums',
        }}
      >
        {shown}
      </p>
      {dialable ? (
        <>
          <a href={`sms:${dialable}`} aria-label={`Message ${who}`} data-driver-focus="" style={iconButtonStyle}>
            <MessageSquare size={20} aria-hidden="true" />
          </a>
          <a href={`tel:${dialable}`} aria-label={`Call ${who}`} data-driver-focus="" style={iconButtonStyle}>
            <Phone size={20} aria-hidden="true" />
          </a>
        </>
      ) : null}
    </div>
  )
}

const iconButtonStyle: CSSProperties = {
  boxSizing: 'border-box',
  minWidth: 48,
  minHeight: 48,
  flexShrink: 0,
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  border: '1px solid var(--admin-border-strong)',
  borderRadius: 'var(--admin-radius-md)',
  background: 'transparent',
  color: 'var(--admin-text)',
  textDecoration: 'none',
}

function AddressRow({
  caption,
  address,
  point,
  navigateLabel,
  clamp,
  airport = null,
  airportTestId,
  dot,
  connector = false,
  onNavigate,
}: {
  caption: string
  address: string
  point: { lat: number; lng: number } | null
  navigateLabel: string
  /** Opens the Google Maps / Waze chooser for this stop (87-UAT gap 2). */
  onNavigate: () => void
  /** Collapsed sheet: addresses stop at 2 lines (class in driver-trip.css); expanded shows them in full. */
  clamp: boolean
  /** Phase 96 (D-15): the airport line of an airport leg; shown under the address, outside the clamp. */
  airport?: string | null
  airportTestId?: string
  dot: 'filled' | 'ring'
  connector?: boolean
}) {
  // Coordinates when present, otherwise the address string; nothing to navigate to means no button.
  const canNavigate = Boolean(point) || Boolean(address)
  return (
    <li style={{ display: 'flex', gap: 16, paddingBottom: connector ? 16 : 0 }}>
      <div style={{ position: 'relative', width: 16, flexShrink: 0, display: 'flex', justifyContent: 'center' }}>
        <span
          aria-hidden="true"
          style={{
            boxSizing: 'border-box',
            marginTop: 4,
            width: 12,
            height: 12,
            borderRadius: '50%',
            flexShrink: 0,
            zIndex: 1,
            background: dot === 'filled' ? 'var(--admin-accent)' : 'var(--admin-surface)',
            border: dot === 'ring' ? '2px solid var(--admin-text)' : 'none',
          }}
        />
        {connector ? (
          <span
            aria-hidden="true"
            style={{
              position: 'absolute',
              top: 16,
              bottom: -20,
              left: '50%',
              width: 1,
              background: 'var(--admin-border-strong)',
            }}
          />
        ) : null}
      </div>
      <div style={{ minWidth: 0, flex: 1 }}>
        <div
          style={{
            fontSize: 'var(--driver-fs-label)',
            fontWeight: 500,
            lineHeight: 1.4,
            color: 'var(--admin-text-muted)',
          }}
        >
          {caption}
        </div>
        <div
          className={clamp ? 'driver-address-clamp' : undefined}
          style={{
            fontSize: 'var(--driver-fs-body)',
            fontWeight: 400,
            lineHeight: 1.5,
            overflowWrap: 'anywhere',
          }}
        >
          {address}
        </div>
        {airport && airportTestId ? (
          <div style={{ marginTop: 4 }}>
            <AirportLine line={airport} testId={airportTestId} />
          </div>
        ) : null}
      </div>
      {canNavigate ? (
        <button
          type="button"
          aria-haspopup="dialog"
          aria-label={navigateLabel}
          data-driver-focus=""
          onClick={onNavigate}
          style={{ ...iconButtonStyle, alignSelf: 'flex-start', cursor: 'pointer' }}
        >
          <Navigation size={20} aria-hidden="true" />
        </button>
      ) : null}
    </li>
  )
}
