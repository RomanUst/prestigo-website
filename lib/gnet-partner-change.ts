// Phase 99, plan 99-02: the one vocabulary of partner (GNet) updates and cancellations.
//
// Pure and client-safe: no React, no Next, no Supabase, no email. The Farm In route, the driver and office notices, the
// admin chips, the change history and the driver sheet all read these names, so they can never disagree on what was
// refused, what changed or who may hear about it (D-05, D-06, D-12).
//
// The answer never claims a state dispatch does not have (CHG-02): the parsers accept only the answer shapes of
// public.gnet_apply_cancel (migration 116) and public.gnet_apply_update v2 (migration 117). Any other shape is null and
// the route answers 503, so GNet retries.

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
  | { status: 'unchanged'; reference: string; bookingStatus: string }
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
  if (a.status === 'unchanged') return { status: 'unchanged', reference, bookingStatus }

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
  const { driver_notice: driverNotice, price_check: priceCheck, pickup_moved_inside_hour: movedInsideHour } = a
  if (assignment === undefined || release === undefined) return null
  if (priceJob !== null && priceJob !== 'reprice' && priceJob !== 'reference') return null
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
    priceCheck,
    pickupMovedInsideHour: movedInsideHour,
  }
}
