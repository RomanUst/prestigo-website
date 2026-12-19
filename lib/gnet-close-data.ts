import { z } from 'zod'
import { getPricingConfig } from '@/lib/pricing-config'
import { VEHICLE_CLASS_LABELS } from '@/lib/panel-dto'
import { pickupInstantMs } from '@/lib/prague-date'
import { isAirportPickup } from '@/lib/no-show-wait'
import {
  buildCloseLines,
  minutesBetween,
  pickupWaitedMinutes,
  type BuildCloseLinesResult,
  type CloseLineInput,
} from '@/lib/gnet-close-lines'

/**
 * Phase 98 (plan 98-08): everything the office needs to close, or correct the close of, a partner trip, gathered in one
 * place (D-15..D-19, D-21, D-22, D-24, D-25, D-27).
 *
 *   - The waiting rate is the rate of the class the partner BOOKED (bookings.vehicle_class), never the class of an upgraded
 *     vehicle (D-25). A class with no positive rate gives rateEur null.
 *   - Pickup waiting counts from the SCHEDULED pickup instant to the first "passenger on board" change in the status log.
 *     The driver's on_location time never moves the start (D-18, D-24).
 *   - Pickup free minutes come from pricing_globals.pickup_free_wait_* (D-27), never from the no-show pair.
 *   - The driver's stop marks, with positions, leave this module only through the admin-guarded close context (D-15, D-16).
 *     Nothing here logs an address or a coordinate.
 *   - Every CLOSE version that was planned is listed with a chip (D-22).
 *
 * Server only: it reads through the service client the caller passes in. The browser never supplies an amount (D-19): the
 * body schema below has no amount, fee or total key and the lines are rebuilt here from the stored rate and free minutes.
 */

// Minimal structural type of the service client (same approach as lib/fleet-vehicle.ts).
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type ServiceClient = { from: (table: string) => any }

/** D-21: a correction is accepted for 30 days after the exchange was closed by CLOSE. */
export const CLOSE_CORRECTION_WINDOW_DAYS = 30
const WINDOW_MS = CLOSE_CORRECTION_WINDOW_DAYS * 24 * 60 * 60 * 1000

export const DEFAULT_PICKUP_FREE_CITY_MIN = 15
export const DEFAULT_PICKUP_FREE_AIRPORT_MIN = 60

export type CloseChip = 'in_force' | 'replaced' | 'not_delivered' | 'replaced_before_sending'

export type CloseMark = { at: string; lat: number | null; lng: number | null; accuracy: number | null }

export type CloseStopView = {
  position: number
  address: string | null
  arrived: CloseMark | null
  left: CloseMark | null
  markedMinutes: number | null
}

export type CloseLineView = {
  kind: 'pickup' | 'stop'
  position: number | null
  minutes: number
  chargedMinutes: number
  amountEur: number
}

export type CloseVersionView = {
  version: number
  createdAt: string | null
  createdBy: string | null
  baseEur: number
  lines: CloseLineView[]
  totalEur: number
  chip: CloseChip
}

export type CloseContext = {
  bookedClass: string | null
  classLabel: string | null
  rateEur: number | null
  baseEur: number | null
  pickup: {
    scheduledAt: string | null
    onBoardAt: string | null
    freeMinutes: number
    airportMeet: boolean
    waitedMinutes: number | null
  }
  stops: CloseStopView[]
  versions: CloseVersionView[]
  inForceVersion: number | null
  correctableUntil: string | null
  exchangeClosedCode: string | null
}

/**
 * The chip of one version (D-22). `state` is the state of the ledger row that carried the version; a null state (the row
 * is gone) counts as not delivered. A delivered version is in force when it is the newest delivered one, else replaced.
 */
export function versionChip(state: string | null | undefined, isNewestDelivered: boolean): CloseChip {
  if (state === 'delivered') return isNewestDelivered ? 'in_force' : 'replaced'
  if (state === 'superseded') return 'replaced_before_sending'
  return 'not_delivered'
}

const READ_FAILED = 'close context read failed'

function num(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null
  const n = Number(value)
  return Number.isFinite(n) ? n : null
}

function positive(value: unknown): number | null {
  const n = num(value)
  return n !== null && n > 0 ? n : null
}

function freeMinutes(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 240 ? value : fallback
}

function textOrNull(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null
}

type MarkRow = {
  stop_position: number
  arrived_at: string | null
  arrived_lat: number | null
  arrived_lng: number | null
  arrived_accuracy_m: number | null
  left_at: string | null
  left_lat: number | null
  left_lng: number | null
  left_accuracy_m: number | null
}

function markFrom(at: string | null, lat: unknown, lng: unknown, accuracy: unknown): CloseMark | null {
  if (!at) return null
  return { at, lat: num(lat), lng: num(lng), accuracy: num(accuracy) }
}

type VersionRow = {
  version: number
  base_eur: number | string
  lines: unknown
  total_eur: number | string
  created_at: string | null
  created_by: string | null
  ledger_row_id: string | null
}

function linesFromJson(value: unknown): CloseLineView[] {
  if (!Array.isArray(value)) return []
  const out: CloseLineView[] = []
  for (const raw of value) {
    const line = (raw ?? {}) as Record<string, unknown>
    if (line.kind !== 'pickup' && line.kind !== 'stop') continue
    out.push({
      kind: line.kind,
      position: num(line.position),
      minutes: num(line.minutes) ?? 0,
      chargedMinutes: num(line.charged_minutes) ?? 0,
      amountEur: num(line.amount_eur) ?? 0,
    })
  }
  return out
}

/**
 * The close context of a partner booking, or null when the booking is missing or is not a partner booking. A read error
 * throws a fixed message (no personal data): the route answers 500.
 */
export async function loadCloseContext(svc: ServiceClient, bookingId: string): Promise<CloseContext | null> {
  const bookingRes = await svc
    .from('bookings')
    .select(
      'id, booking_source, status, vehicle_class, pickup_utc, pickup_date, pickup_time, origin_lat, origin_lng, origin_address, amount_eur',
    )
    .eq('id', bookingId)
    .maybeSingle()
  if (bookingRes?.error) throw new Error(READ_FAILED)
  const booking = bookingRes?.data as
    | {
        id: string
        booking_source: string | null
        vehicle_class: string | null
        pickup_utc: string | null
        pickup_date: string
        pickup_time: string
        origin_lat: number | null
        origin_lng: number | null
        origin_address: string | null
        amount_eur: number | string | null
      }
    | null
    | undefined
  if (!booking || booking.booking_source !== 'gnet') return null

  const [gnetRes, globalsRes, partsRes, onBoardRes, stopsRes, marksRes, versionsRes] = await Promise.all([
    svc
      .from('gnet_bookings')
      .select('agreed_amount_eur, closed_total_eur, exchange_closed_at, exchange_closed_code')
      .eq('booking_id', bookingId)
      .maybeSingle(),
    svc.from('pricing_globals').select('pickup_free_wait_city_min, pickup_free_wait_airport_min').eq('id', 1).maybeSingle(),
    svc.from('booking_location_parts').select('role, airport_iata').eq('booking_id', bookingId).eq('role', 'pickup'),
    svc
      .from('booking_status_log')
      .select('created_at')
      .eq('booking_id', bookingId)
      .eq('event', 'status_change')
      .eq('to_status', 'on_board')
      .order('created_at', { ascending: true })
      .limit(1),
    svc.from('booking_stops').select('position, address').eq('booking_id', bookingId).order('position', { ascending: true }),
    svc
      .from('booking_stop_marks')
      .select(
        'stop_position, arrived_at, arrived_lat, arrived_lng, arrived_accuracy_m, left_at, left_lat, left_lng, left_accuracy_m',
      )
      .eq('booking_id', bookingId),
    svc
      .from('gnet_close_versions')
      .select('version, base_eur, lines, total_eur, created_at, created_by, ledger_row_id')
      .eq('booking_id', bookingId)
      .order('version', { ascending: true }),
  ])
  // A missing settings row is not an error: the defaults 15 / 60 apply (D-27). Everything else must read.
  for (const res of [gnetRes, partsRes, onBoardRes, stopsRes, marksRes, versionsRes]) {
    if (res?.error) throw new Error(READ_FAILED)
  }
  const gnet = (gnetRes?.data ?? null) as {
    agreed_amount_eur: number | string | null
    closed_total_eur: number | string | null
    exchange_closed_at: string | null
    exchange_closed_code: string | null
  } | null
  if (!gnet) return null

  const globals = (globalsRes?.error ? null : globalsRes?.data) as
    | { pickup_free_wait_city_min?: unknown; pickup_free_wait_airport_min?: unknown }
    | null
    | undefined
  const cityFree = freeMinutes(globals?.pickup_free_wait_city_min, DEFAULT_PICKUP_FREE_CITY_MIN)
  const airportFree = freeMinutes(globals?.pickup_free_wait_airport_min, DEFAULT_PICKUP_FREE_AIRPORT_MIN)

  const parts = (Array.isArray(partsRes?.data) ? partsRes.data : []) as Array<{ airport_iata: string | null }>
  const airportMeet = parts.some((p) => typeof p.airport_iata === 'string' && /^[A-Z]{3}$/.test(p.airport_iata))
    ? true
    : isAirportPickup(booking)

  // D-18, D-24: the start is the scheduled pickup instant, the end the first on_board change.
  const scheduledMs = pickupInstantMs(booking)
  const onBoardRows = (Array.isArray(onBoardRes?.data) ? onBoardRes.data : []) as Array<{ created_at: string }>
  const onBoardAt = onBoardRows[0]?.created_at ?? null
  const onBoardMs = onBoardAt ? Date.parse(onBoardAt) : NaN
  const waitedMinutes =
    scheduledMs !== null && Number.isFinite(onBoardMs) ? pickupWaitedMinutes(scheduledMs, onBoardMs) : null

  const markRows = (Array.isArray(marksRes?.data) ? marksRes.data : []) as MarkRow[]
  const markByPosition = new Map<number, MarkRow>()
  for (const row of markRows) markByPosition.set(Number(row.stop_position), row)
  const stopRows = (Array.isArray(stopsRes?.data) ? stopsRes.data : []) as Array<{ position: number; address: string | null }>
  const stops: CloseStopView[] = stopRows.map((stop) => {
    const position = Number(stop.position)
    const mark = markByPosition.get(position)
    return {
      position,
      address: textOrNull(stop.address),
      arrived: mark ? markFrom(mark.arrived_at, mark.arrived_lat, mark.arrived_lng, mark.arrived_accuracy_m) : null,
      left: mark ? markFrom(mark.left_at, mark.left_lat, mark.left_lng, mark.left_accuracy_m) : null,
      // floor((left - arrived) / 60 s); a stop with no leave mark or no mark has null (D-15)
      markedMinutes: mark ? minutesBetween(mark.arrived_at, mark.left_at) : null,
    }
  })

  // D-22: every version, with the state of the ledger row that carried it.
  const versionRows = (Array.isArray(versionsRes?.data) ? versionsRes.data : []) as VersionRow[]
  const ledgerIds = versionRows.map((v) => v.ledger_row_id).filter((id): id is string => typeof id === 'string')
  const ledgerState = new Map<string, string>()
  if (ledgerIds.length > 0) {
    const ledgerRes = await svc.from('gnet_status_pushes').select('id, state').in('id', ledgerIds)
    if (ledgerRes?.error) throw new Error(READ_FAILED)
    for (const row of (Array.isArray(ledgerRes?.data) ? ledgerRes.data : []) as Array<{ id: string; state: string }>) {
      ledgerState.set(row.id, row.state)
    }
  }

  const stateOf = (row: VersionRow): string | null => (row.ledger_row_id ? (ledgerState.get(row.ledger_row_id) ?? null) : null)
  let newestDelivered = 0
  for (const row of versionRows) {
    if (stateOf(row) === 'delivered' && Number(row.version) > newestDelivered) newestDelivered = Number(row.version)
  }

  const versions: CloseVersionView[] = versionRows.map((row) => ({
    version: Number(row.version),
    createdAt: textOrNull(row.created_at),
    createdBy: textOrNull(row.created_by),
    baseEur: num(row.base_eur) ?? 0,
    lines: linesFromJson(row.lines),
    totalEur: num(row.total_eur) ?? 0,
    chip: versionChip(stateOf(row), Number(row.version) === newestDelivered),
  }))

  // A legacy close (Phase 97, one total, no version row) shows as one Version 1 built from closed_total_eur (D-22).
  const closedTotal = positive(gnet.closed_total_eur)
  const closedByClose = gnet.exchange_closed_code === 'CLOSE'
  if (versions.length === 0 && closedTotal !== null) {
    versions.push({
      version: 1,
      createdAt: textOrNull(gnet.exchange_closed_at),
      createdBy: 'legacy',
      baseEur: closedTotal,
      lines: [],
      totalEur: closedTotal,
      chip: closedByClose ? 'in_force' : 'not_delivered',
    })
  }

  const inForce = versions.find((v) => v.chip === 'in_force') ?? null

  // D-21: the window opens when the exchange was closed by CLOSE and lasts 30 days.
  let correctableUntil: string | null = null
  if (closedByClose && gnet.exchange_closed_at) {
    const closedMs = Date.parse(gnet.exchange_closed_at)
    if (Number.isFinite(closedMs)) correctableUntil = new Date(closedMs + WINDOW_MS).toISOString()
  }

  // D-25: the rate of the booked class. A class with no positive rate does not offer paid waiting.
  const bookedClass = textOrNull(booking.vehicle_class)
  const pricing = await getPricingConfig()
  const rate = bookedClass ? pricing.waitingRate?.[bookedClass] : undefined
  const rateEur = typeof rate === 'number' && Number.isFinite(rate) && rate > 0 ? rate : null

  return {
    bookedClass,
    classLabel: bookedClass ? (VEHICLE_CLASS_LABELS[bookedClass] ?? bookedClass) : null,
    rateEur,
    baseEur: inForce?.baseEur ?? positive(gnet.agreed_amount_eur) ?? positive(booking.amount_eur),
    pickup: {
      scheduledAt: scheduledMs !== null ? new Date(scheduledMs).toISOString() : null,
      onBoardAt,
      freeMinutes: airportMeet ? airportFree : cityFree,
      airportMeet,
      waitedMinutes,
    },
    stops,
    versions,
    inForceVersion: inForce?.version ?? null,
    correctableUntil,
    exchangeClosedCode: textOrNull(gnet.exchange_closed_code),
  }
}

// == The body of the close and the correction routes (D-19) ==========================================================

/**
 * The only thing the browser sends: the base price and the minutes. There is no amount, fee or total key (strict), so a
 * request that carries one is refused before anything is read.
 */
export const closeBodySchema = z
  .object({
    base_eur: z
      .number()
      .positive()
      .max(100_000)
      .refine((n) => Math.abs(n * 100 - Math.round(n * 100)) < 1e-6, { message: 'At most two decimals' }),
    minutes: z
      .array(
        z.discriminatedUnion('kind', [
          z.object({ kind: z.literal('pickup'), minutes: z.number().int().min(0).max(480) }).strict(),
          z
            .object({
              kind: z.literal('stop'),
              position: z.number().int().min(1).max(20),
              minutes: z.number().int().min(0).max(480),
            })
            .strict(),
        ]),
      )
      .max(21),
  })
  .strict()

export type CloseBody = z.infer<typeof closeBodySchema>

/** The 422 code of a body that failed the schema: the field that broke, else the generic answer. */
export function closeBodyErrorCode(error: z.ZodError): string {
  const path = error.issues[0]?.path ?? []
  if (path[0] === 'base_eur') return 'bad_base'
  if (path[0] === 'minutes' && path[path.length - 1] === 'minutes') return 'bad_minutes'
  return 'invalid_payload'
}

export type CloseFromBody = Extract<BuildCloseLinesResult, { ok: true }> | { ok: false; error: string }

/**
 * D-19: rebuilds the close lines on the server from the typed minutes, the stored rate of the booked class and the stored
 * free minutes. A stop position the booking does not have is refused as unknown_stop; everything else is the error code
 * of buildCloseLines.
 */
export function closeLinesFromBody(context: CloseContext, body: CloseBody): CloseFromBody {
  const known = new Set(context.stops.map((stop) => stop.position))
  const inputs: CloseLineInput[] = []
  for (const entry of body.minutes) {
    if (entry.kind === 'pickup') {
      inputs.push({ kind: 'pickup', minutes: entry.minutes, freeMinutes: context.pickup.freeMinutes })
    } else {
      if (!known.has(entry.position)) return { ok: false, error: 'unknown_stop' }
      inputs.push({ kind: 'stop', position: entry.position, minutes: entry.minutes })
    }
  }
  return buildCloseLines({ baseEur: body.base_eur, rateEur: context.rateEur, inputs })
}
