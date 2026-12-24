// Phase 99, plan 99-02: the one vocabulary of partner (GNet) updates and cancellations.
//
// Pure and client-safe: no React, no Next, no Supabase, no email. The Farm In route, the driver and office notices, the
// admin chips, the change history and the driver sheet all read these names, so they can never disagree on what was
// refused, what changed or who may hear about it (D-05, D-06, D-12).
//
// The answer never claims a state dispatch does not have (CHG-02): the parsers accept only the answer shapes of
// public.gnet_apply_cancel (migration 116) and public.gnet_apply_update v2 (migration 117). Any other shape is null and
// the route answers 503, so GNet retries.

import { TERMINAL_BOOKING_STATUSES } from '@/lib/booking-status'
import { DISPLAY_NOTE_SCOPES, noteCaption, type DisplayNoteScope } from '@/lib/reservation-display'

// ─── Refusals (D-01, D-02, D-05, D-06) ──────────────────────────────────────────────────────────

export const PARTNER_REFUSAL_REASONS = ['too_close', 'in_progress'] as const
export type PartnerRefusalReason = (typeof PARTNER_REFUSAL_REASONS)[number]

/**
 * Mirror of interval '1 hour' in public.gnet_partner_refusal. Display only: the database decides inside the write
 * transaction, and nothing here is ever used to accept or refuse a request.
 */
export const PARTNER_THRESHOLD_MS = 60 * 60 * 1000

/** The whole `message` sent to the partner on a refused CANCEL: fixed text, no partner data, no contact details. */
export const CANCEL_REFUSED_TEXT: Record<PartnerRefusalReason, string> = {
  too_close: 'Cancellation refused: pickup is less than 1 hour away. Please contact Prestigo dispatch.',
  in_progress: 'Cancellation refused: the driver is on the way or the trip is in progress. Please contact Prestigo dispatch.',
}

/** The same for a refused UPDATE (D-06). */
export const UPDATE_REFUSED_TEXT: Record<PartnerRefusalReason, string> = {
  too_close: 'Change refused: pickup is less than 1 hour away. Please contact Prestigo dispatch.',
  in_progress: 'Change refused: the driver is on the way or the trip is in progress. Please contact Prestigo dispatch.',
}

// ─── Answer shapes ──────────────────────────────────────────────────────────────────────────────

export interface PartnerAssignment {
  assignmentId: string
  driverId: string | null
  assignmentStatus: string
}

export interface PartnerChange {
  field: string
  old: string | null
  new: string | null
  driverVisible: boolean
}

/** Same keys as ReleasedTrip of lib/fleet-release-notify.ts, declared here because that module is server-side. */
export interface PartnerRelease {
  bookingId: string
  reference: string
  assignmentId: string
  driverId: string | null
  previousStatus: string
  pickupDate: string
  pickupTime: string
}

export type PartnerCancelOutcome =
  | { status: 'not_gnet' }
  | { status: 'finished'; reference: string }
  | { status: 'replay'; reference: string }
  | {
      status: 'refused'
      reason: PartnerRefusalReason
      reference: string
      bookingStatus: string
      eventId: string
      pickupDate: string
      pickupTime: string
    }
  | {
      status: 'cancelled'
      reference: string
      previousStatus: string
      eventId: string
      pickupDate: string
      pickupTime: string
      assignment: PartnerAssignment | null
    }

export type PartnerUpdateOutcome =
  | { status: 'closed' }
  /** priceKey: the outbox key of the price job that is still open for the booking, or null. */
  | { status: 'unchanged'; reference: string; bookingStatus: string; priceKey: string | null }
  /** The pickup asked for has passed on a trip that is still open to the partner; nothing was written. */
  | { status: 'past'; reference: string; bookingStatus: string }
  | {
      status: 'refused'
      reason: PartnerRefusalReason
      reference: string
      bookingStatus: string
      eventId: string
      changes: PartnerChange[]
    }
  | {
      status: 'updated'
      reference: string
      bookingStatus: string
      eventId: string
      changes: PartnerChange[]
      assignment: PartnerAssignment | null
      driverNotice: boolean
      release: PartnerRelease | null
      priceJob: 'reprice' | 'reference' | null
      /** The outbox key of the job this UPDATE queued; null exactly when priceJob is null. */
      priceKey: string | null
      priceCheck: boolean
      pickupMovedInsideHour: boolean
    }

// ─── Parsers ────────────────────────────────────────────────────────────────────────────────────
// In the helpers below `undefined` means "not the contract" and `null` is a legitimate null of the answer.

type RawObject = Record<string, unknown>

function asObject(v: unknown): RawObject | null {
  return typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as RawObject) : null
}

/** A non-empty string: references, ids, statuses and field names. */
function isFilled(v: unknown): v is string {
  return typeof v === 'string' && v !== ''
}

function isTextOrNull(v: unknown): v is string | null {
  return v === null || typeof v === 'string'
}

function isReason(v: unknown): v is PartnerRefusalReason {
  return (PARTNER_REFUSAL_REASONS as ReadonlyArray<unknown>).includes(v)
}

/**
 * The grammar of a gnet.price outbox key: the key of the NEW has no suffix, a re-price run has :u and a reference run
 * :c. It repeats GNET_PRICE_KEY of lib/outbox.ts because this module is imported by client components and that one
 * imports next/server and the QStash client; tests/gnet-partner-change.test.ts keeps the two equal.
 */
const PRICE_KEY = /^gnet\.price:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?::[uc]\d{9,12})?$/

function isPriceKey(v: unknown): v is string {
  return typeof v === 'string' && PRICE_KEY.test(v)
}

function parseAssignment(raw: unknown): PartnerAssignment | null | undefined {
  if (raw === null) return null
  const a = asObject(raw)
  if (!a || !isFilled(a.assignment_id) || !isTextOrNull(a.driver_id) || !isFilled(a.assignment_status)) return undefined
  return { assignmentId: a.assignment_id, driverId: a.driver_id, assignmentStatus: a.assignment_status }
}

function parseRelease(raw: unknown): PartnerRelease | null | undefined {
  if (raw === null) return null
  const r = asObject(raw)
  if (
    !r ||
    !isFilled(r.booking_id) ||
    !isFilled(r.booking_reference) ||
    !isFilled(r.assignment_id) ||
    !isTextOrNull(r.driver_id) ||
    !isFilled(r.previous_status) ||
    !isTextOrNull(r.pickup_date) ||
    !isTextOrNull(r.pickup_time)
  ) {
    return undefined
  }
  return {
    bookingId: r.booking_id,
    reference: r.booking_reference,
    assignmentId: r.assignment_id,
    driverId: r.driver_id,
    previousStatus: r.previous_status,
    pickupDate: r.pickup_date ?? '',
    pickupTime: r.pickup_time ?? '',
  }
}

function parseChanges(raw: unknown): PartnerChange[] | undefined {
  if (!Array.isArray(raw)) return undefined
  const out: PartnerChange[] = []
  for (const item of raw as unknown[]) {
    const c = asObject(item)
    if (!c || !isFilled(c.field) || !isTextOrNull(c.old) || !isTextOrNull(c.new) || typeof c.driver_visible !== 'boolean') {
      return undefined
    }
    out.push({ field: c.field, old: c.old, new: c.new, driverVisible: c.driver_visible })
  }
  return out
}

/** The answer of public.gnet_apply_cancel, or null for anything else. */
export function parseCancelAnswer(raw: unknown): PartnerCancelOutcome | null {
  const a = asObject(raw)
  if (!a) return null
  if (a.status === 'not_gnet') return { status: 'not_gnet' }

  const reference = a.booking_reference
  if (!isFilled(reference)) return null
  if (a.status === 'finished' || a.status === 'replay') return { status: a.status, reference }

  // A pickup the database could not read is null and is judged too_close there, so null is part of the contract.
  const { event_id: eventId, pickup_date: date, pickup_time: time } = a
  if (!isFilled(eventId) || !isTextOrNull(date) || !isTextOrNull(time)) return null
  const pickup = { eventId, pickupDate: date ?? '', pickupTime: time ?? '' }

  if (a.status === 'refused') {
    if (!isReason(a.reason) || !isFilled(a.booking_status)) return null
    return { status: 'refused', reason: a.reason, reference, bookingStatus: a.booking_status, ...pickup }
  }
  if (a.status === 'cancelled') {
    const assignment = parseAssignment(a.assignment)
    if (assignment === undefined || !isFilled(a.previous_status)) return null
    return { status: 'cancelled', reference, previousStatus: a.previous_status, assignment, ...pickup }
  }
  return null
}

/** The answer of public.gnet_apply_update (version 2, migration 117), or null for anything else. */
export function parseUpdateAnswer(raw: unknown): PartnerUpdateOutcome | null {
  const a = asObject(raw)
  if (!a) return null
  if (a.status === 'closed') return { status: 'closed' }

  const reference = a.booking_reference
  const bookingStatus = a.booking_status
  if (!isFilled(reference) || !isFilled(bookingStatus)) return null
  // Lenient about the key: a 503 here would loop, because the retry is answered unchanged again with the same value.
  if (a.status === 'unchanged') {
    return { status: 'unchanged', reference, bookingStatus, priceKey: isPriceKey(a.price_key) ? a.price_key : null }
  }
  if (a.status === 'past') return { status: 'past', reference, bookingStatus }

  const eventId = a.event_id
  const changes = parseChanges(a.changes)
  if (!isFilled(eventId) || !changes) return null

  if (a.status === 'refused') {
    if (!isReason(a.reason)) return null
    return { status: 'refused', reason: a.reason, reference, bookingStatus, eventId, changes }
  }
  if (a.status !== 'updated') return null

  const assignment = parseAssignment(a.assignment)
  const release = parseRelease(a.release)
  const priceJob = a.price_job
  const priceKey = a.price_key
  const { driver_notice: driverNotice, price_check: priceCheck, pickup_moved_inside_hour: movedInsideHour } = a
  if (assignment === undefined || release === undefined) return null
  if (priceJob !== null && priceJob !== 'reprice' && priceJob !== 'reference') return null
  // Strict about the key: the change is committed and its job queued, so a 503 is safe here. The retry is answered
  // unchanged, with the key of that job.
  if (priceJob === null ? priceKey !== null : !isPriceKey(priceKey)) return null
  if (typeof driverNotice !== 'boolean' || typeof priceCheck !== 'boolean' || typeof movedInsideHour !== 'boolean') {
    return null
  }
  return {
    status: 'updated',
    reference,
    bookingStatus,
    eventId,
    changes,
    assignment,
    driverNotice,
    release,
    priceJob,
    priceKey: isPriceKey(priceKey) ? priceKey : null,
    priceCheck,
    pickupMovedInsideHour: movedInsideHour,
  }
}

// ─── Changed fields (CHG-01) ────────────────────────────────────────────────────────────────────

/**
 * The snapshot fields of public.gnet_change_snapshot (migration 117), in the order an answer lists them. Note slots
 * ('note:<scope>' and 'note:stop:<n>') come after them.
 */
export const CHANGE_FIELDS = [
  'pickup_date',
  'pickup_time',
  'pickup_tz',
  'trip_type',
  'hours',
  'booked_minutes',
  'vehicle_class',
  'requested_vehicle_type',
  'passengers',
  'luggage',
  'flight_number',
  'origin_address',
  'destination_address',
  'pickup_parts',
  'dropoff_parts',
  'stops',
  'route_points',
  'passenger_names',
  'passenger_contacts',
  'name_sign',
] as const
export type ChangeField = (typeof CHANGE_FIELDS)[number]

export const NOTE_FIELD_PREFIX = 'note:'

/**
 * D-12: the only changes a driver is told about. The pickup zone is in it because a change of zone moves the pickup even
 * when the clock time stays; he is told "Pickup time", never the zone (99-CONTEXT D-12, owner choice 17 of
 * 99-OWNER-ACTIONS.md). Luggage and vehicle class are not in D-12; notes reach the driver only
 * when the office switches them on (D-10, D-12); phone and email never trigger or travel in a notice (D-14). Migration
 * 117 mirrors this list and tests/migration-117.test.ts keeps them equal.
 */
export const DRIVER_VISIBLE_CHANGE_FIELDS: ReadonlyArray<ChangeField> = [
  'pickup_date',
  'pickup_time',
  'pickup_tz',
  'trip_type',
  'hours',
  'booked_minutes',
  'passengers',
  'flight_number',
  'origin_address',
  'destination_address',
  'pickup_parts',
  'dropoff_parts',
  'stops',
  'passenger_names',
  'name_sign',
]

export function isDriverVisibleField(field: string): boolean {
  return (DRIVER_VISIBLE_CHANGE_FIELDS as ReadonlyArray<string>).includes(field)
}

// ─── Labels ─────────────────────────────────────────────────────────────────────────────────────

const OFFICE_FIELD_LABELS: Record<ChangeField, string> = {
  pickup_date: 'Pickup date',
  pickup_time: 'Pickup time',
  pickup_tz: 'Pickup time zone',
  trip_type: 'Trip type',
  hours: 'Hours',
  booked_minutes: 'Booked minutes',
  vehicle_class: 'Vehicle',
  requested_vehicle_type: 'Requested vehicle type',
  passengers: 'Passenger count',
  luggage: 'Luggage',
  flight_number: 'Flight number',
  origin_address: 'From',
  destination_address: 'To',
  pickup_parts: 'Pickup address details',
  dropoff_parts: 'Drop-off address details',
  stops: 'Stops',
  route_points: 'Route points',
  passenger_names: 'Passengers',
  passenger_contacts: 'Passenger contacts',
  name_sign: 'Name sign',
}

/** History rows of a partner request that are not a snapshot field. */
const PARTNER_EVENT_FIELD_LABELS: Record<string, string> = {
  partner_cancel: 'Partner cancel',
  partner_cancel_refused: 'Partner cancel refused',
  partner_reviewed: 'Partner changes reviewed',
  fleet_release: 'Driver and vehicle removed',
}

/** A refused UPDATE stores each field it asked for as 'partner_request:<field>' (D-07). */
const PARTNER_REQUEST_PREFIX = 'partner_request:'

// Own keys only: a field name is data, so 'constructor' and friends must not reach Object.prototype.
function ownLabel(labels: Readonly<Record<string, string>>, key: string): string | undefined {
  return Object.prototype.hasOwnProperty.call(labels, key) ? labels[key] : undefined
}

/** 'note:<scope>' or 'note:stop:<n>' as the office note caption; undefined for any other name. */
function noteSlotLabel(field: string): string | undefined {
  if (!field.startsWith(NOTE_FIELD_PREFIX)) return undefined
  const [scope, position, ...rest] = field.slice(NOTE_FIELD_PREFIX.length).split(':')
  if (rest.length > 0 || !(DISPLAY_NOTE_SCOPES as ReadonlyArray<string>).includes(scope)) return undefined
  if (position !== undefined && (scope !== 'stop' || !/^\d+$/.test(position))) return undefined
  // The history names the slot, not the note's context: without this the shared caption reads 'Other note (no context)'.
  if (scope === 'other') return 'Other note'
  return noteCaption(scope as DisplayNoteScope, position === undefined ? null : Number(position), 'office', null)
}

/** The office wording of a history or event field name; an unknown name is returned as is (D-15). */
export function officeFieldLabel(field: string): string {
  if (field.startsWith(PARTNER_REQUEST_PREFIX)) {
    return `Partner asked: ${officeFieldLabel(field.slice(PARTNER_REQUEST_PREFIX.length))}`
  }
  return ownLabel(OFFICE_FIELD_LABELS, field) ?? ownLabel(PARTNER_EVENT_FIELD_LABELS, field) ?? noteSlotLabel(field) ?? field
}

// Keyed by the driver-visible fields only; a field without an entry never produces a driver word (T-99-07).
const DRIVER_FIELD_LABELS: Partial<Record<ChangeField, string>> = {
  pickup_date: 'Date',
  pickup_time: 'Pickup time',
  pickup_tz: 'Pickup time',
  trip_type: 'Trip type',
  hours: 'Duration',
  booked_minutes: 'Duration',
  passengers: 'Number of passengers',
  flight_number: 'Flight',
  origin_address: 'Pickup address',
  pickup_parts: 'Pickup address',
  destination_address: 'Drop-off address',
  dropoff_parts: 'Drop-off address',
  stops: 'Stops',
  passenger_names: 'Passengers',
  name_sign: 'Name sign',
}

/** What the driver is told changed: labels only, never values, in CHANGE_FIELDS order, each once (D-12, D-13). */
export function driverFieldLabels(fields: readonly string[]): string[] {
  const labels: string[] = []
  for (const field of CHANGE_FIELDS) {
    const label = DRIVER_FIELD_LABELS[field]
    if (label && isDriverVisibleField(field) && fields.includes(field) && !labels.includes(label)) labels.push(label)
  }
  return labels
}

// ─── Office summary (D-05, D-07, D-13, D-16, D-17, D-18) ────────────────────────────────────────

export interface PartnerEventAssignment {
  status: string
  released_at: string | null
}

/** One gnet_partner_events row as the office reads it. Field names and flags only, never values. */
export interface PartnerEventRow {
  id: string
  kind: 'update' | 'cancel'
  outcome: 'applied' | 'refused' | 'cancelled'
  reason_code: string | null
  fields: string[] | null
  driver_notice: boolean
  assignment_removed: boolean
  price_check: boolean
  pickup_moved_inside_hour: boolean
  created_at: string
  reviewed_at: string | null
  driver_seen_at: string | null
  /** The driver the event was written for. */
  driver_id: string | null
  /** The embedded driver_assignments row: PostgREST answers an object, a one-element array or null. */
  assignment: PartnerEventAssignment | PartnerEventAssignment[] | null
}

export interface GnetPartnerChangeSummary {
  /** Events nobody has pressed "Reviewed" on, newest first. */
  unreviewed: Array<{
    id: string
    kind: PartnerEventRow['kind']
    outcome: PartnerEventRow['outcome']
    reason: PartnerRefusalReason | null
    fields: string[]
    at: string
    assignmentRemoved: boolean
    priceCheck: boolean
    pickupMovedInsideHour: boolean
  }>
  cancelRefusedAt: string | null
  updateRefusedAt: string | null
  changedAt: string | null
  driverNotSeenAt: string | null
  cancelledByPartnerAt: string | null
  /**
   * An unreviewed change asks the office to check the price. `state` is the reference run and `at` the newest such
   * change; both are optional so rows and fixtures without them keep compiling.
   */
  priceCheck: { referenceAmountEur: number | null; state?: ReferenceCalcState | null; at?: string } | null
}

const REFERENCE_CALC_STATES = ['pending', 'done', 'failed'] as const

/** gnet_bookings.reference_calc_state: the run that computes the reference figure. */
export type ReferenceCalcState = (typeof REFERENCE_CALC_STATES)[number]

/** What the summary needs to know about the booking itself. */
export interface PartnerSummaryContext {
  /** gnet_bookings.reference_amount_eur (a numeric column may arrive as a string). */
  referenceAmountEur: unknown
  /** gnet_bookings.reference_calc_state. */
  referenceState?: unknown
  /** bookings.status. */
  bookingStatus?: string | null
  /** bookings.driver_id. */
  bookingDriverId?: string | null
}

function time(iso: string): number {
  const t = Date.parse(iso)
  return Number.isNaN(t) ? 0 : t
}

/** The assignment the notice was for is still on the trip: not declined and not released. */
function hasLiveAssignment(row: PartnerEventRow): boolean {
  const a = Array.isArray(row.assignment) ? row.assignment[0] : row.assignment
  return !!a && a.status !== 'declined' && !a.released_at
}

/** A figure to show only when it is a positive number (numeric columns arrive as strings). */
function positiveAmount(v: unknown): number | null {
  if (typeof v !== 'number' && typeof v !== 'string') return null
  const n = Number(v)
  return Number.isFinite(n) && n > 0 ? n : null
}

function referenceState(v: unknown): ReferenceCalcState | null {
  return (REFERENCE_CALC_STATES as ReadonlyArray<unknown>).includes(v) ? (v as ReferenceCalcState) : null
}

/**
 * What the office sees for one booking. "Reviewed" clears the changed, refused and price marks; the driver's "Seen" is a
 * separate state (D-13), and "Cancelled by partner" stays for good (D-17).
 *
 * The driver mark is shown only while the driver who was told can still press Seen: the trip is open and he is still the
 * booking's driver (lib/driver-trip-step.ts accepts no other press). That is why it needs the booking's status and
 * driver; without a driver there is no mark.
 */
export function summarizePartnerChanges(
  rows: ReadonlyArray<PartnerEventRow>,
  context: PartnerSummaryContext,
): GnetPartnerChangeSummary {
  const { referenceAmountEur, bookingStatus, bookingDriverId } = context
  const tripClosed = (TERMINAL_BOOKING_STATUSES as ReadonlySet<string>).has(bookingStatus ?? '')
  const markedDriverId = !tripClosed && bookingDriverId ? bookingDriverId : null
  const newestFirst = [...rows].sort((a, b) => time(b.created_at) - time(a.created_at))
  const unreviewed = newestFirst.filter(r => !r.reviewed_at)
  const newestAt = (list: PartnerEventRow[], match: (r: PartnerEventRow) => boolean): string | null =>
    list.find(match)?.created_at ?? null
  const applied = (r: PartnerEventRow): boolean => r.kind === 'update' && r.outcome === 'applied'
  const priceEvent = unreviewed.find(r => applied(r) && r.price_check)

  return {
    unreviewed: unreviewed.map(r => ({
      id: r.id,
      kind: r.kind,
      outcome: r.outcome,
      reason: r.outcome === 'refused' && isReason(r.reason_code) ? r.reason_code : null,
      fields: r.fields ?? [],
      at: r.created_at,
      assignmentRemoved: r.assignment_removed,
      priceCheck: r.price_check,
      pickupMovedInsideHour: r.pickup_moved_inside_hour,
    })),
    cancelRefusedAt: newestAt(unreviewed, r => r.kind === 'cancel' && r.outcome === 'refused'),
    updateRefusedAt: newestAt(unreviewed, r => r.kind === 'update' && r.outcome === 'refused'),
    changedAt: newestAt(unreviewed, applied),
    driverNotSeenAt:
      markedDriverId === null
        ? null
        : newestAt(
            newestFirst,
            r =>
              applied(r) &&
              r.driver_notice &&
              r.driver_id === markedDriverId &&
              !r.driver_seen_at &&
              !r.assignment_removed &&
              hasLiveAssignment(r),
          ),
    cancelledByPartnerAt: newestAt(newestFirst, r => r.kind === 'cancel' && r.outcome === 'cancelled'),
    priceCheck: priceEvent
      ? {
          referenceAmountEur: positiveAmount(referenceAmountEur),
          state: referenceState(context.referenceState),
          at: priceEvent.created_at,
        }
      : null,
  }
}

// ─── Markers ────────────────────────────────────────────────────────────────────────────────────

/** Display order. 'partner_cancel_refused' is our refusal of their CANCEL; Phase 97 'cancel_refused' is the reverse. */
export const PARTNER_CHANGE_MARKER_KINDS = [
  'partner_cancel_refused',
  'partner_update_refused',
  'partner_changed',
  'driver_not_seen',
  'price_check',
  'cancelled_by_partner',
] as const
export type PartnerChangeMarkerKind = (typeof PARTNER_CHANGE_MARKER_KINDS)[number]

/** Fixed English only: no partner text ever enters a label (T-99-07). */
export const PARTNER_CHANGE_MARKER_LABELS: Record<PartnerChangeMarkerKind, string> = {
  partner_cancel_refused: 'Partner asked to cancel — refused',
  partner_update_refused: 'Partner asked for a change — refused',
  partner_changed: 'Changed by partner',
  driver_not_seen: 'Driver has not seen the change',
  price_check: 'Check the price',
  cancelled_by_partner: 'Cancelled by partner',
}

/**
 * The text inside a list or board chip; the long label above stays in its title and in the booking view.
 * Two bounds, asserted by the tests: at most 20 characters, no word over 9. The list's status column is 120px wide and
 * these chips may wrap at spaces only, so a longer word would push the column wider (99-REVIEW-UI UWR-06).
 * "by us" keeps our two refusals apart from the Phase 97 chip "GNet refused cancel". Fixed English only (T-99-65).
 */
export const PARTNER_CHANGE_MARKER_SHORT_LABELS: Record<PartnerChangeMarkerKind, string> = {
  partner_cancel_refused: 'Cancel refused by us',
  partner_update_refused: 'Change refused by us',
  partner_changed: 'Partner change',
  driver_not_seen: 'Change not seen',
  price_check: 'Check price',
  cancelled_by_partner: 'Partner cancelled',
}

export const PARTNER_REFUSAL_REASON_LABELS: Record<PartnerRefusalReason, string> = {
  too_close: 'pickup less than 1 hour away',
  in_progress: 'driver on the way or trip in progress',
}

/** The list and board markers of one booking, in display order. No summary means no markers. */
export function partnerChangeMarkers(summary: GnetPartnerChangeSummary | null | undefined): PartnerChangeMarkerKind[] {
  if (!summary) return []
  const set: Record<PartnerChangeMarkerKind, boolean> = {
    partner_cancel_refused: summary.cancelRefusedAt !== null,
    partner_update_refused: summary.updateRefusedAt !== null,
    partner_changed: summary.changedAt !== null,
    driver_not_seen: summary.driverNotSeenAt !== null,
    price_check: summary.priceCheck !== null,
    cancelled_by_partner: summary.cancelledByPartnerAt !== null,
  }
  return PARTNER_CHANGE_MARKER_KINDS.filter(kind => set[kind])
}

// ─── Reference figure (D-18) ────────────────────────────────────────────────────────────────────

const REFERENCE_AMOUNT_FORMAT = new Intl.NumberFormat('en-GB', {
  style: 'currency',
  currency: 'EUR',
  minimumFractionDigits: 0,
  maximumFractionDigits: 0,
})

/** Whole euros. The figure always comes from the database; no price is typed into source. */
export function formatReferenceAmount(amount: number): string {
  return REFERENCE_AMOUNT_FORMAT.format(amount)
}

/** How long a reference run may take before the line stops saying it is on its way. */
const REFERENCE_WAIT_MS = 10 * 60 * 1000

/**
 * The reference figure of a price check (D-18): the figure when there is one; "being calculated" only while its run is
 * pending and the change is younger than 10 minutes (a run skipped on a closed booking stays pending); else the office
 * checks the price by hand.
 */
export function referenceFigureText(
  priceCheck: NonNullable<GnetPartnerChangeSummary['priceCheck']>,
  nowMs: number,
): string {
  const { referenceAmountEur, state, at } = priceCheck
  if (referenceAmountEur !== null) return formatReferenceAmount(referenceAmountEur)
  const onItsWay = state === 'pending' && at !== undefined && nowMs - time(at) < REFERENCE_WAIT_MS
  return onItsWay ? 'being calculated' : 'not available, check the price by hand'
}
