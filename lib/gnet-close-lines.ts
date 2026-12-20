import type { GnetFee } from '@/lib/gnet-client'
import { GNET_PRICE_CURRENCY } from '@/lib/gnet-push-state'
import { MAX_EXTRA_WAIT_MIN, extraWaitingBlocks } from '@/lib/stops'

/**
 * Phase 98: the close maths of a partner trip, in integer cents, plus the wire fee lines. Pure and client-safe: the
 * close dialog preview, the close routes and the push engine all call this, so they cannot disagree. The database
 * recomputes the same lines in public.gnet_close_lines_total (migration 114): same rounding, same block rule, same
 * field names; a line this module builds is accepted by that function byte for byte.
 *
 * Owner decisions: D-17 every started 15-minute block counts and a stop has no free minutes; D-18/D-24 pickup waiting
 * is measured from the scheduled pickup time and loses the free minutes (the caller passes them, 15 or 60 at an
 * airport); D-25 the rate is the rate of the booked class (the caller passes it); D-19 the total is always the sum of
 * the lines.
 */

/**
 * GNet documents no waiting fee code (RESEARCH R2/A2). The owner asks support@grdd.net; change only these two
 * constants if the answer differs. The base line stays CHARGE/base (the FI-15 Pass shape).
 */
export const GNET_WAITING_FEE_TYPE = 'EXTRA_SERVICE'
export const GNET_WAITING_FEE_CODE = 'waiting'

/** The cap of base and of total, equal to the database CHECK (0, 100000]. */
export const CLOSE_MAX_TOTAL_EUR = 100000

const MAX_BASE_CENTS = CLOSE_MAX_TOTAL_EUR * 100
const MAX_RATE_CENTS = CLOSE_MAX_TOTAL_EUR * 100
/** Mirrors the SQL limits: at most 21 lines (1 pickup + 20 stops), pickup free minutes 0..240, stop position 1..20. */
const MAX_LINES = 21
const MAX_FREE_MINUTES = 240
const MAX_POSITION = 20

export type CloseLineInput =
  | { kind: 'pickup'; minutes: number; freeMinutes: number }
  | { kind: 'stop'; position: number; minutes: number }

export type CloseLine = {
  kind: 'pickup' | 'stop'
  position: number | null
  minutes: number
  freeMinutes: number
  chargedMinutes: number
  blocks: number
  rateCents: number
  amountCents: number
}

export type CloseLinesError =
  | 'bad_base'
  | 'bad_minutes'
  | 'bad_line'
  | 'waiting_rate_missing'
  | 'total_too_high'
  | 'duplicate_line'

export type BuildCloseLinesResult =
  | { ok: true; baseCents: number; lines: CloseLine[]; totalCents: number }
  | { ok: false; error: CloseLinesError }

/** Whole cents as the wire string: (cents / 100).toFixed(2). Exact for integer cents. */
export function centsToWire(cents: number): string {
  return (cents / 100).toFixed(2)
}

/**
 * Builds the close lines from the base price and the minutes. rateEur is the waiting rate per 15 minutes of the booked
 * class (D-25) or null when it is not set; null is fine as long as nothing is charged. Errors, checked in line order:
 * bad_base, bad_minutes (not a whole number 0..480), bad_line (a position or free minutes outside the SQL limits, or too
 * many lines), duplicate_line (two pickups or a repeated stop position), waiting_rate_missing, total_too_high.
 */
export function buildCloseLines(args: {
  baseEur: number
  rateEur: number | null
  inputs: ReadonlyArray<CloseLineInput>
}): BuildCloseLinesResult {
  const { baseEur, rateEur, inputs } = args

  if (typeof baseEur !== 'number' || !Number.isFinite(baseEur)) return { ok: false, error: 'bad_base' }
  const baseCents = Math.round(baseEur * 100)
  if (Math.abs(baseEur * 100 - baseCents) > 1e-6 || baseCents <= 0 || baseCents > MAX_BASE_CENTS) {
    return { ok: false, error: 'bad_base' }
  }

  if (!Array.isArray(inputs) || inputs.length > MAX_LINES) return { ok: false, error: 'bad_line' }

  const rateKnown = typeof rateEur === 'number' && Number.isFinite(rateEur) && rateEur >= 0 && rateEur <= CLOSE_MAX_TOTAL_EUR
  const rateCents = rateKnown ? Math.round((rateEur as number) * 100) : 0
  if (rateCents > MAX_RATE_CENTS) return { ok: false, error: 'bad_line' }

  const lines: CloseLine[] = []
  let pickups = 0
  const positions = new Set<number>()

  for (const input of inputs) {
    const minutes = input?.minutes
    if (!Number.isInteger(minutes) || minutes < 0 || minutes > MAX_EXTRA_WAIT_MIN) {
      return { ok: false, error: 'bad_minutes' }
    }

    let position: number | null
    let freeMinutes: number
    if (input.kind === 'pickup') {
      freeMinutes = input.freeMinutes
      if (!Number.isInteger(freeMinutes) || freeMinutes < 0 || freeMinutes > MAX_FREE_MINUTES) {
        return { ok: false, error: 'bad_line' }
      }
      pickups += 1
      if (pickups > 1) return { ok: false, error: 'duplicate_line' }
      position = null
    } else if (input.kind === 'stop') {
      if (!Number.isInteger(input.position) || input.position < 1 || input.position > MAX_POSITION) {
        return { ok: false, error: 'bad_line' }
      }
      if (positions.has(input.position)) return { ok: false, error: 'duplicate_line' }
      positions.add(input.position)
      position = input.position
      freeMinutes = 0 // D-17: no free minutes at a stop
    } else {
      return { ok: false, error: 'bad_line' }
    }

    const chargedMinutes = Math.max(0, minutes - freeMinutes)
    const blocks = extraWaitingBlocks(chargedMinutes)
    if (blocks > 0 && !rateKnown) return { ok: false, error: 'waiting_rate_missing' }

    lines.push({
      kind: input.kind,
      position,
      minutes,
      freeMinutes,
      chargedMinutes,
      blocks,
      rateCents,
      amountCents: blocks * rateCents,
    })
  }

  const totalCents = lines.reduce((sum, line) => sum + line.amountCents, baseCents)
  if (totalCents > MAX_BASE_CENTS) return { ok: false, error: 'total_too_high' }
  return { ok: true, baseCents, lines, totalCents }
}

/**
 * The lines as stored in gnet_close_versions.lines and as gnet_close_lines_total reads them. Every line is kept, the
 * zero ones too, so a later correction still has the typed minutes.
 */
export function closeLinesToDbJson(lines: ReadonlyArray<CloseLine>): Array<{
  kind: 'pickup' | 'stop'
  position: number | null
  minutes: number
  free_minutes: number
  charged_minutes: number
  blocks: number
  rate_eur: number
  amount_eur: number
}> {
  return lines.map((line) => ({
    kind: line.kind,
    position: line.position,
    minutes: line.minutes,
    free_minutes: line.freeMinutes,
    charged_minutes: line.chargedMinutes,
    blocks: line.blocks,
    rate_eur: line.rateCents / 100,
    amount_eur: line.amountCents / 100,
  }))
}

/**
 * The wire fee lines of one close version: the base line plus one line for every waiting line with a positive amount
 * (a zero line is never sent, D-19). The base description is 'Transfer, all inclusive' when nothing else is charged
 * (the FI-15 Pass shape), else 'Transfer'. The fees add up to the total to the cent because both are integer cents.
 * The waiting description names the charged minutes, the minutes the amount pays for.
 */
export function closeVersionToFees(args: { baseCents: number; lines: ReadonlyArray<CloseLine> }): GnetFee[] {
  const charged = args.lines.filter((line) => line.amountCents > 0)
  const fees: GnetFee[] = [
    {
      type: 'CHARGE',
      code: 'base',
      description: charged.length === 0 ? 'Transfer, all inclusive' : 'Transfer',
      fee: centsToWire(args.baseCents),
      currency: GNET_PRICE_CURRENCY,
    },
  ]
  for (const line of charged) {
    fees.push({
      type: GNET_WAITING_FEE_TYPE,
      code: GNET_WAITING_FEE_CODE,
      description:
        line.kind === 'pickup'
          ? `Waiting at pickup (${line.chargedMinutes} min)`
          : `Waiting at stop ${line.position} (${line.chargedMinutes} min)`,
      fee: centsToWire(line.amountCents),
      currency: GNET_PRICE_CURRENCY,
    })
  }
  return fees
}

/**
 * The stored version a correction replaces (D-21): the one in force, else the newest stored. Structural types on purpose:
 * lib/gnet-close-data.ts imports server code, and this module must stay client-safe. Null when nothing is stored.
 */
export function versionBeingCorrected<T extends { version: number }>(
  versions: ReadonlyArray<T>,
  inForceVersion: number | null,
): T | null {
  if (versions.length === 0) return null
  return versions.find((v) => v.version === inForceVersion) ?? versions[versions.length - 1]
}

/**
 * IN-04: true when a corrected CLOSE would silently drop waiting that the version being corrected already charged. That
 * happens only when the waiting rate of the booked class is not set (D-25: every line uses the current rate, never a
 * stale one) and the version carries a line with charged minutes. The server refuses it as waiting_rate_missing; the
 * dialog blocks Send. A first close, a version with no charged line, or a rate that is set never trips this.
 */
export function correctionDropsWaiting(
  rateEur: number | null,
  version: { lines: ReadonlyArray<{ chargedMinutes: number }> } | null,
): boolean {
  if (rateEur !== null || !version) return false
  return version.lines.some((line) => line.chargedMinutes > 0)
}

const EUR_FORMAT = new Intl.NumberFormat('en-IE', {
  style: 'currency',
  currency: 'EUR',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
})

/** Display amount of whole cents, two decimals with the EUR currency. */
export function formatCloseAmount(cents: number): string {
  return EUR_FORMAT.format(cents / 100)
}

/**
 * Whole minutes from one ISO instant to another: floor, 0 when the order is reversed, null when either side is
 * missing or not a date.
 */
export function minutesBetween(from: string | null | undefined, to: string | null | undefined): number | null {
  if (!from || !to) return null
  const a = Date.parse(from)
  const b = Date.parse(to)
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null
  return Math.max(0, Math.floor((b - a) / 60000))
}

/** Pickup minutes waited: scheduled pickup instant to "passenger on board" instant (D-18, D-24), floored, never below 0. */
export function pickupWaitedMinutes(scheduledMs: number, onBoardMs: number): number {
  if (!Number.isFinite(scheduledMs) || !Number.isFinite(onBoardMs)) return 0
  return Math.max(0, Math.floor((onBoardMs - scheduledMs) / 60000))
}
