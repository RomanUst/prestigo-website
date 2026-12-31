// What a driver can do on a trip and what the app says about it (APP-05).
// Everything follows the server's own fields; an action that waits on the
// phone counts as done here, so that nothing can be tapped twice.
import {
  APP_TRIP_STEPS,
  actionResponseSchema,
  type ActionResponse,
  type ActiveTrip,
  type AppTripStep,
  type ClosedRide,
} from '../../../../shared/driver-api'
import { S } from '../strings'
import type { Entry, Notice, Tap } from './outbox'
import { pragueDate, pragueDay, pragueTime } from './prague'
import { statusLabel } from './trip-view'

export const NOTE_MAX = 2000

const STATUS_AFTER: Record<AppTripStep, string> = {
  en_route: 'en_route', on_site: 'on_location', on_board: 'on_board', completed: 'completed',
}

function knownStep(step: string | null): AppTripStep | null {
  return APP_TRIP_STEPS.find(known => known === step) ?? null
}

/** 'HH:MM', with the day when it is not today. */
function clock(at: number, now: number): string {
  const time = pragueTime(at) ?? ''
  return pragueDate(at) === pragueDate(now) ? time : `${pragueDay(at)} ${time}`
}

const ofTrip = (entries: readonly Entry[], assignmentId: string) =>
  entries.filter(entry => entry.assignmentId === assignmentId)

// --- After an answer ---------------------------------------------------------

/** The trip after the server took a tap. The next fresh read replaces it. */
export function withAnswer(trip: ActiveTrip, tap: Tap, answer: ActionResponse, now: number): ActiveTrip {
  switch (tap.type) {
    case 'step': {
      const next = APP_TRIP_STEPS[APP_TRIP_STEPS.indexOf(tap.step) + 1] ?? null
      return {
        ...trip,
        status: answer.status ?? STATUS_AFTER[tap.step],
        nextStep: answer.nextStep === undefined ? next : answer.nextStep,
        lockReason: null,
        unlocksAt: null,
      }
    }
    case 'note':
      return { ...trip, note: tap.note === '' ? null : tap.note }
    case 'request_no_show':
      return { ...trip, noShow: { ...trip.noShow, requestedAt: answer.noShowRequestedAt ?? new Date(now).toISOString() } }
    case 'ack_trip_change':
      return trip.tripChange?.at === tap.at ? { ...trip, tripChange: null } : trip
    case 'stop_mark': {
      if (!answer.arrivedAt) return trip
      const mark = {
        position: tap.stop,
        arrivedAt: answer.arrivedAt,
        leftAt: answer.leftAt ?? null,
        hasArrivalPosition: answer.arrivalPosition === true,
        hasLeavePosition: answer.leavePosition === true,
      }
      return { ...trip, stopMarks: [...trip.stopMarks.filter(item => item.position !== tap.stop), mark] }
    }
    default:
      return trip
  }
}

// --- The one next step -------------------------------------------------------

export type StepControl =
  | { kind: 'ready'; step: AppTripStep; label: string }
  | { kind: 'locked'; title: string; line: string; unlocksAt: number | null }
  /** Tapped and not taken by the server yet: the following step stays locked (D-02). */
  | { kind: 'unsent'; label: string }
  | { kind: 'unknown'; line: string }

export function stepControl(trip: ActiveTrip, entries: readonly Entry[], now: number): StepControl {
  // Taken by the server; the closed ride comes with the next answer.
  if (trip.status === 'completed') {
    return { kind: 'locked', title: S.closed.completed.heading, line: S.closed.completed.body, unlocksAt: null }
  }
  const waiting = ofTrip(entries, trip.assignmentId).find(entry => entry.tap.type === 'step')
  if (waiting?.tap.type === 'step') return { kind: 'unsent', label: S.steps.label[waiting.tap.step] }
  if (trip.lockReason === 'waiting' || trip.nextStep === null) {
    return { kind: 'locked', title: S.steps.waiting, line: S.steps.waitingBody, unlocksAt: null }
  }
  const step = knownStep(trip.nextStep)
  if (step === null) return { kind: 'unknown', line: S.steps.unknown }
  if (trip.lockReason === 'too_early') {
    const at = trip.unlocksAt === null ? NaN : Date.parse(trip.unlocksAt)
    if (!Number.isFinite(at)) return { kind: 'locked', title: S.steps.early, line: S.steps.earlyUnknown, unlocksAt: null }
    if (now < at) {
      const time = pragueTime(at) ?? ''
      const line = pragueDate(at) === pragueDate(now) ? S.steps.unlocksAt(time) : S.steps.unlocksOn(pragueDay(at) ?? '', time)
      return { kind: 'locked', title: S.steps.early, line, unlocksAt: at }
    }
  } else if (trip.lockReason !== null) {
    // A reason added later: the server would refuse the step.
    return { kind: 'locked', title: S.steps.waiting, line: S.steps.waitingBody, unlocksAt: null }
  }
  return { kind: 'ready', step, label: S.steps.label[step] }
}

// --- Confirm dialogs ---------------------------------------------------------

export interface Confirm {
  title: string
  body: string[]
  /** The amount to collect, above everything else. */
  cash: { amount: string; lines: string[] } | null
  yes: string
  no: string
}

export function confirmStep(trip: ActiveTrip, step: AppTripStep): Confirm {
  const label = S.steps.label[step]
  const body = [S.steps.confirmBody(label)]
  if (step === 'en_route' && trip.positionSharing) body.push(S.steps.sharing)
  if (step === 'completed') body.push(S.steps.final)
  const due = step === 'completed' && trip.cash?.state === 'due' ? trip.cash.amountLabel : null
  return {
    title: S.steps.confirmTitle(label),
    body,
    cash: due === null ? null : { amount: due, lines: [S.cash.collectBody, S.cash.collectCard] },
    yes: S.steps.yes[step],
    no: S.common.notYet,
  }
}

export function confirmNoShow(): Confirm {
  return { title: S.noShow.ask, body: [S.noShow.body], cash: null, yes: S.noShow.send, no: S.common.notYet }
}

export function confirmCash(amount: string): Confirm {
  return { title: S.cash.confirmTitle, body: [S.cash.confirmBody(amount)], cash: null, yes: S.cash.confirmYes(amount), no: S.common.notYet }
}

// --- No-show, change, note, cash ----------------------------------------------

export type NoShowControl = { kind: 'button' } | { kind: 'text'; text: string; availableAt: number | null }

/** Null when a no-show cannot be asked for at this stage. */
export function noShowControl(trip: ActiveTrip, entries: readonly Entry[], now: number): NoShowControl | null {
  if (trip.status !== 'on_location') return null
  const mine = ofTrip(entries, trip.assignmentId)
  if (mine.some(entry => entry.tap.type === 'step')) return null
  if (mine.some(entry => entry.tap.type === 'request_no_show')) return { kind: 'text', text: S.noShow.unsent, availableAt: null }
  if (trip.noShow.requestedAt !== null) {
    return { kind: 'text', text: S.noShow.requested(pragueTime(trip.noShow.requestedAt) ?? '--:--'), availableAt: null }
  }
  const at = trip.noShow.availableAt === null ? NaN : Date.parse(trip.noShow.availableAt)
  if (Number.isFinite(at) && now < at) return { kind: 'text', text: S.noShow.later(pragueTime(at) ?? ''), availableAt: at }
  return { kind: 'button' }
}

/** What the office changed and the driver has not confirmed. */
export function changeCard(trip: ActiveTrip, entries: readonly Entry[]): { text: string; at: string } | null {
  const change = trip.tripChange
  if (change === null) return null
  const seen = ofTrip(entries, trip.assignmentId).some(entry => entry.tap.type === 'ack_trip_change' && entry.tap.at === change.at)
  return seen ? null : { text: S.change.body(change.labels.join(', ')), at: change.at }
}

export type CashControl = { kind: 'button'; amount: string } | { kind: 'text'; text: string }

/** Cash is confirmed only on a completed ride: the server refuses it earlier. */
export function cashControl(closed: ClosedRide, entries: readonly Entry[], assignmentId: string): CashControl | null {
  if (closed.state !== 'completed' || closed.cash === null) return null
  const { amountLabel, state } = closed.cash
  if (state === 'settled') return { kind: 'text', text: S.cash.done(amountLabel) }
  if (state !== 'due') return null
  if (ofTrip(entries, assignmentId).some(entry => entry.tap.type === 'confirm_cash')) return { kind: 'text', text: S.cash.unsent }
  return { kind: 'button', amount: amountLabel }
}

// --- Stops -------------------------------------------------------------------

export interface StopRow {
  position: number
  address: string
  /** The next tap, or null when the stop is done. */
  next: 'arrive' | 'leave' | null
  lines: string[]
}

/** Null while the passenger is not on board or the trip has no stops. */
export function stopRows(trip: ActiveTrip, entries: readonly Entry[], now: number): StopRow[] | null {
  if (trip.status !== 'on_board' || trip.stops.length === 0) return null
  const mine = ofTrip(entries, trip.assignmentId)
  if (mine.some(entry => entry.tap.type === 'step')) return null
  return trip.stops.map(stop => {
    const mark = trip.stopMarks.find(item => item.position === stop.position)
    const waiting = (event: 'arrive' | 'leave') =>
      mine.find(entry => entry.tap.type === 'stop_mark' && entry.tap.stop === stop.position && entry.tap.event === event)
    const arrive = waiting('arrive')
    const leave = waiting('leave')
    const lines: string[] = []
    if (mark !== undefined) {
      const from = pragueTime(mark.arrivedAt) ?? '--:--'
      lines.push(mark.leftAt === null ? S.stops.since(from) : S.stops.fromTo(from, pragueTime(mark.leftAt) ?? '--:--'))
      if (!mark.hasArrivalPosition || (mark.leftAt !== null && !mark.hasLeavePosition)) lines.push(S.stops.noPosition)
    }
    if (arrive !== undefined && mark === undefined) lines.push(S.stops.unsentArrive(clock(arrive.tappedAt, now)))
    if (leave !== undefined && !mark?.leftAt) lines.push(S.stops.unsentLeave(clock(leave.tappedAt, now)))
    const arrived = mark !== undefined || arrive !== undefined
    const left = Boolean(mark?.leftAt) || leave !== undefined
    return { position: stop.position, address: stop.address, next: left ? null : arrived ? 'leave' : 'arrive', lines }
  })
}

// --- Unsent actions and notices -----------------------------------------------

function what(tap: Tap): string {
  if (tap.type === 'step') return S.steps.label[tap.step]
  if (tap.type === 'stop_mark') return S.unsent.what[tap.event](tap.stop)
  return S.unsent.what[tap.type]
}

export function unsentLine(entry: Entry, now: number): string {
  return S.unsent.line(what(entry.tap), clock(entry.tappedAt, now))
}

function reason(notice: Notice): string {
  const parsed = actionResponseSchema.safeParse(notice.body)
  const body: ActionResponse = parsed.success ? parsed.data : {}
  const time = (at: string | undefined) => (at === undefined ? null : pragueTime(at))
  switch (notice.code) {
    case 'step_conflict': {
      const status = body.status === undefined ? null : statusLabel(body.status)
      return status === null ? S.notices.conflictUnknown : S.notices.conflict(status)
    }
    case 'too_early': {
      if (notice.tap.type === 'request_no_show') {
        const at = time(body.noShowAvailableAt)
        return at === null ? S.notices.earlyNoShowUnknown : S.notices.earlyNoShow(at)
      }
      const at = time(body.unlocksAt)
      return at === null ? S.notices.earlyUnknown : S.notices.early(at)
    }
    case 'cash_wait':
      return S.notices.cashWait
    case 'cash_conflict':
      return S.notices.cashConflict
    case 'cash_not_allowed':
      return S.notices.cashNotAllowed
    case 'not_on_board':
      return S.notices.notOnBoard
    case 'not_arrived':
      return S.notices.notArrived
    case 'unknown_stop':
      return S.notices.unknownStop
    case 'not_available':
      return S.notices.notAvailable
    default:
      return S.notices.general
  }
}

/** The sentences of one notice. A refused note gives its text back, so that it is not typed again. */
export function noticeLines(notice: Notice, now: number): string[] {
  const time = clock(notice.tappedAt, now)
  if (notice.kind === 'late') return [S.notices.late(what(notice.tap), time)]
  const lines = [S.notices.refused(what(notice.tap), time), reason(notice)]
  if (notice.tap.type === 'note' && notice.tap.note !== '') lines.push(`“${notice.tap.note}”`)
  return lines
}
