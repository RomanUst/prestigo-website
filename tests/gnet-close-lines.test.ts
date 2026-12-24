// @vitest-environment node
import { describe, it, expect } from 'vitest'
import {
  CLOSE_MAX_TOTAL_EUR,
  GNET_WAITING_FEE_CODE,
  GNET_WAITING_FEE_TYPE,
  buildCloseLines,
  centsToWire,
  closeLinesToDbJson,
  closeVersionToFees,
  correctionDropsWaiting,
  formatCloseAmount,
  minutesBetween,
  pickupWaitedMinutes,
  versionBeingCorrected,
  type CloseLineInput,
} from '@/lib/gnet-close-lines'

function build(baseEur: number, rateEur: number | null, inputs: CloseLineInput[]) {
  const r = buildCloseLines({ baseEur, rateEur, inputs })
  if (!r.ok) throw new Error(`expected ok, got ${r.error}`)
  return r
}
const stop = (position: number, minutes: number): CloseLineInput => ({ kind: 'stop', position, minutes })
const pickup = (minutes: number, freeMinutes = 15): CloseLineInput => ({ kind: 'pickup', minutes, freeMinutes })

describe('buildCloseLines', () => {
  it('computes the worked example in cents', () => {
    const r = build(100, 12.5, [pickup(40, 15), stop(1, 20)])
    expect(r.baseCents).toBe(10000)
    expect(r.lines).toEqual([
      { kind: 'pickup', position: null, minutes: 40, freeMinutes: 15, chargedMinutes: 25, blocks: 2, rateCents: 1250, amountCents: 2500 },
      { kind: 'stop', position: 1, minutes: 20, freeMinutes: 0, chargedMinutes: 20, blocks: 2, rateCents: 1250, amountCents: 2500 },
    ])
    expect(r.totalCents).toBe(15000)
  })

  it('counts every started 15-minute block at a stop with no free minutes (D-17)', () => {
    const cases: Array<[number, number]> = [[0, 0], [1, 1], [15, 1], [16, 2], [30, 2], [31, 3], [480, 32]]
    for (const [minutes, blocks] of cases) {
      const r = build(50, 10, [stop(1, minutes)])
      expect(r.lines[0].blocks, `${minutes} min`).toBe(blocks)
      expect(r.lines[0].freeMinutes).toBe(0)
      expect(r.lines[0].amountCents).toBe(blocks * 1000)
    }
  })

  it('charges a pickup only above its free minutes (D-18)', () => {
    expect(build(50, 10, [pickup(15, 15)]).lines[0]).toMatchObject({ chargedMinutes: 0, blocks: 0, amountCents: 0 })
    expect(build(50, 10, [pickup(16, 15)]).lines[0]).toMatchObject({ chargedMinutes: 1, blocks: 1, amountCents: 1000 })
    expect(build(50, 10, [pickup(10, 15)]).lines[0]).toMatchObject({ chargedMinutes: 0, blocks: 0 })
    expect(build(50, 10, [pickup(60, 60)]).lines[0].blocks).toBe(0)
    expect(build(50, 10, [pickup(61, 60)]).lines[0].blocks).toBe(1)
    expect(build(50, 10, [pickup(480, 60)]).lines[0]).toMatchObject({ chargedMinutes: 420, blocks: 28 })
  })

  it('refuses minutes that are not a whole number 0..480', () => {
    for (const minutes of [481, -1, 12.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(buildCloseLines({ baseEur: 50, rateEur: 10, inputs: [stop(1, minutes)] })).toEqual({ ok: false, error: 'bad_minutes' })
    }
    expect(buildCloseLines({ baseEur: 50, rateEur: 10, inputs: [pickup(481)] })).toEqual({ ok: false, error: 'bad_minutes' })
  })

  it('refuses a missing rate only when something is charged', () => {
    expect(buildCloseLines({ baseEur: 50, rateEur: null, inputs: [stop(1, 1)] })).toEqual({ ok: false, error: 'waiting_rate_missing' })
    expect(buildCloseLines({ baseEur: 50, rateEur: null, inputs: [pickup(40, 15)] })).toEqual({ ok: false, error: 'waiting_rate_missing' })
    const ok = build(50, null, [stop(1, 0), pickup(15, 15)])
    expect(ok.totalCents).toBe(5000)
    expect(ok.lines.every((l) => l.amountCents === 0 && l.rateCents === 0)).toBe(true)
    expect(build(50, null, []).totalCents).toBe(5000)
  })

  it('treats an unusable rate like a missing one', () => {
    for (const rate of [-1, Number.NaN, 100001]) {
      expect(buildCloseLines({ baseEur: 50, rateEur: rate, inputs: [stop(1, 15)] }).ok).toBe(false)
    }
  })

  it('validates the base: above 0, up to 100000, at most two decimals', () => {
    for (const base of [0, -5, 100000.01, 100001, 12.345, 1.005, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(buildCloseLines({ baseEur: base, rateEur: 10, inputs: [] }), String(base)).toEqual({ ok: false, error: 'bad_base' })
    }
    expect(build(100000, 10, []).baseCents).toBe(10_000_000)
    expect(build(0.01, 10, []).baseCents).toBe(1)
    expect(build(19.99, 10, []).baseCents).toBe(1999)
    expect(build(1234.5, 10, []).baseCents).toBe(123450)
  })

  it('refuses two pickups and a repeated stop position', () => {
    expect(buildCloseLines({ baseEur: 50, rateEur: 10, inputs: [pickup(10), pickup(20)] })).toEqual({ ok: false, error: 'duplicate_line' })
    expect(buildCloseLines({ baseEur: 50, rateEur: 10, inputs: [stop(2, 10), stop(2, 20)] })).toEqual({ ok: false, error: 'duplicate_line' })
    expect(build(50, 10, [stop(1, 10), stop(2, 10), pickup(10)]).lines).toHaveLength(3)
  })

  it('refuses lines the database would refuse', () => {
    expect(buildCloseLines({ baseEur: 50, rateEur: 10, inputs: [stop(0, 10)] })).toEqual({ ok: false, error: 'bad_line' })
    expect(buildCloseLines({ baseEur: 50, rateEur: 10, inputs: [stop(21, 10)] })).toEqual({ ok: false, error: 'bad_line' })
    expect(buildCloseLines({ baseEur: 50, rateEur: 10, inputs: [stop(1.5, 10)] })).toEqual({ ok: false, error: 'bad_line' })
    expect(buildCloseLines({ baseEur: 50, rateEur: 10, inputs: [pickup(10, 241)] })).toEqual({ ok: false, error: 'bad_line' })
    expect(buildCloseLines({ baseEur: 50, rateEur: 10, inputs: [pickup(10, -1)] })).toEqual({ ok: false, error: 'bad_line' })
    const tooMany: CloseLineInput[] = [pickup(1), ...Array.from({ length: 21 }, (_, i) => stop(i + 1, 1))]
    expect(buildCloseLines({ baseEur: 50, rateEur: 10, inputs: tooMany })).toEqual({ ok: false, error: 'bad_line' })
    // 21 lines (the pickup and 20 stops) are fine
    const max: CloseLineInput[] = [pickup(1), ...Array.from({ length: 20 }, (_, i) => stop(i + 1, 1))]
    expect(build(50, 10, max).lines).toHaveLength(21)
  })

  it('refuses a total over the cap and accepts exactly the cap', () => {
    expect(CLOSE_MAX_TOTAL_EUR).toBe(100000)
    expect(buildCloseLines({ baseEur: 100000, rateEur: 0.01, inputs: [stop(1, 1)] })).toEqual({ ok: false, error: 'total_too_high' })
    expect(buildCloseLines({ baseEur: 99999.99, rateEur: 0.01, inputs: [stop(1, 1)] }).ok).toBe(true)
    expect(build(99999.99, 0.01, [stop(1, 1)]).totalCents).toBe(10_000_000)
  })

  it('rounds the rate to whole cents once and keeps it in the line', () => {
    const r = build(10, 0.1, [stop(1, 45)]) // 3 blocks of 10 cents, no float drift
    expect(r.lines[0].rateCents).toBe(10)
    expect(r.lines[0].amountCents).toBe(30)
    expect(build(10, 12.345, [stop(1, 15)]).lines[0].rateCents).toBe(1235)
  })
})

describe('closeLinesToDbJson', () => {
  it('keeps every line, the zero ones too, with the SQL field names and euro values', () => {
    const r = build(100, 12.5, [pickup(10, 15), stop(1, 20)])
    expect(closeLinesToDbJson(r.lines)).toEqual([
      { kind: 'pickup', position: null, minutes: 10, free_minutes: 15, charged_minutes: 0, blocks: 0, rate_eur: 12.5, amount_eur: 0 },
      { kind: 'stop', position: 1, minutes: 20, free_minutes: 0, charged_minutes: 20, blocks: 2, rate_eur: 12.5, amount_eur: 25 },
    ])
  })

  it('agrees with the recompute rule of gnet_close_lines_total (migration 114)', () => {
    // The SQL: charged = greatest(0, minutes - free); blocks = ceil(charged / 15); amount = round(blocks * rate_eur, 2);
    // total = round(base, 2) + sum(amount). Restated in integer cents from the stored json and compared.
    const r = build(87.65, 11.35, [pickup(77, 15), stop(1, 31), stop(2, 0), stop(3, 480)])
    const json = closeLinesToDbJson(r.lines)
    let sum = 0
    for (const l of json) {
      const charged = Math.max(0, l.minutes - l.free_minutes)
      const blocks = Math.ceil(charged / 15)
      const amountCents = Math.round(blocks * Math.round(l.rate_eur * 100))
      expect(l.charged_minutes).toBe(charged)
      expect(l.blocks).toBe(blocks)
      expect(Math.round(l.amount_eur * 100)).toBe(amountCents)
      sum += amountCents
    }
    expect(r.totalCents).toBe(Math.round(87.65 * 100) + sum)
  })
})

describe('closeVersionToFees', () => {
  it('sends a single all-inclusive base line when nothing is charged', () => {
    const r = build(120, 12.5, [pickup(10, 15), stop(1, 0)])
    expect(closeVersionToFees(r)).toEqual([
      { type: 'CHARGE', code: 'base', description: 'Transfer, all inclusive', fee: '120.00', currency: 'EUR' },
    ])
  })

  it('sends the base as Transfer plus one fee per charged line, never a zero line', () => {
    const r = build(100, 12.5, [pickup(40, 15), stop(1, 0), stop(2, 45)])
    const fees = closeVersionToFees(r)
    expect(fees).toEqual([
      { type: 'CHARGE', code: 'base', description: 'Transfer', fee: '100.00', currency: 'EUR' },
      { type: 'EXTRA_SERVICE', code: 'waiting', description: 'Waiting at pickup (25 min)', fee: '25.00', currency: 'EUR' },
      { type: 'EXTRA_SERVICE', code: 'waiting', description: 'Waiting at stop 2 (45 min)', fee: '37.50', currency: 'EUR' },
    ])
    expect(centsToWire(r.totalCents)).toBe('162.50')
  })

  it('holds the waiting type and code in two constants', () => {
    expect(GNET_WAITING_FEE_TYPE).toBe('EXTRA_SERVICE')
    expect(GNET_WAITING_FEE_CODE).toBe('waiting')
  })

  it('keeps sum(fees) === totalAmount to the cent over 500 seeded random inputs', () => {
    let seed = 20261219
    const rand = () => {
      // mulberry32
      seed = (seed + 0x6d2b79f5) | 0
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296
    }
    const int = (lo: number, hi: number) => lo + Math.floor(rand() * (hi - lo + 1))
    let withWaiting = 0
    for (let i = 0; i < 500; i++) {
      const baseCents = int(1, 2_000_000)
      const rateCents = int(0, 20_000)
      const inputs: CloseLineInput[] = []
      if (rand() < 0.7) inputs.push(pickup(int(0, 480), rand() < 0.5 ? 15 : 60))
      const stops = int(0, 6)
      for (let p = 1; p <= stops; p++) inputs.push(stop(p, int(0, 480)))
      const r = buildCloseLines({ baseEur: baseCents / 100, rateEur: rateCents / 100, inputs })
      if (!r.ok) {
        expect(['total_too_high']).toContain(r.error)
        continue
      }
      const fees = closeVersionToFees(r)
      let sumCents = 0
      for (const fee of fees) {
        expect(fee.fee).toMatch(/^\d+\.\d{2}$/)
        sumCents += Number(fee.fee.replace('.', ''))
      }
      expect(sumCents).toBe(r.totalCents)
      expect(centsToWire(r.totalCents)).toMatch(/^\d+\.\d{2}$/)
      expect(Number(centsToWire(r.totalCents).replace('.', ''))).toBe(r.totalCents)
      if (fees.length > 1) withWaiting += 1
    }
    expect(withWaiting).toBeGreaterThan(100)
  })
})

describe('formatCloseAmount', () => {
  it('renders two decimals with the EUR currency', () => {
    const text = formatCloseAmount(2500)
    expect(text).toContain('25.00')
    expect(text).toContain('€')
    expect(formatCloseAmount(5)).toContain('0.05')
    expect(formatCloseAmount(123456)).toContain('1,234.56')
  })
})

describe('minutesBetween and pickupWaitedMinutes', () => {
  it('floors whole minutes between two instants', () => {
    expect(minutesBetween('2026-12-19T10:00:00Z', '2026-12-19T10:44:59Z')).toBe(44)
    expect(minutesBetween('2026-12-19T10:00:00Z', '2026-12-19T10:45:00Z')).toBe(45)
    expect(minutesBetween('2026-12-19T12:00:00+02:00', '2026-12-19T10:30:00Z')).toBe(30)
  })

  it('returns 0 for a reversed order and null for a missing or bad side', () => {
    expect(minutesBetween('2026-12-19T10:45:00Z', '2026-12-19T10:00:00Z')).toBe(0)
    expect(minutesBetween(null, '2026-12-19T10:00:00Z')).toBeNull()
    expect(minutesBetween('2026-12-19T10:00:00Z', undefined)).toBeNull()
    expect(minutesBetween('not a date', '2026-12-19T10:00:00Z')).toBeNull()
  })

  it('floors the pickup wait and never goes below 0', () => {
    const t = Date.parse('2026-12-19T10:00:00Z')
    expect(pickupWaitedMinutes(t, t + 40 * 60000 + 59_000)).toBe(40)
    expect(pickupWaitedMinutes(t, t - 5 * 60000)).toBe(0)
    expect(pickupWaitedMinutes(t, t)).toBe(0)
    expect(pickupWaitedMinutes(Number.NaN, t)).toBe(0)
  })
})

describe('versionBeingCorrected', () => {
  const v1 = { version: 1, lines: [] }
  const v2 = { version: 2, lines: [] }

  it('is the version in force when it is in the list', () => {
    expect(versionBeingCorrected([v1, v2], 1)).toBe(v1)
    expect(versionBeingCorrected([v1, v2], 2)).toBe(v2)
  })

  it('falls back to the newest stored version when none is in force or the number is unknown', () => {
    expect(versionBeingCorrected([v1, v2], null)).toBe(v2)
    expect(versionBeingCorrected([v1, v2], 7)).toBe(v2)
  })

  it('is null when no version is stored', () => {
    expect(versionBeingCorrected([], null)).toBeNull()
    expect(versionBeingCorrected([], 1)).toBeNull()
  })
})

describe('correctionDropsWaiting (IN-04)', () => {
  const charged = { lines: [{ chargedMinutes: 18 }] }

  it('is true only when the rate is unset and the version has a charged waiting line', () => {
    expect(correctionDropsWaiting(null, charged)).toBe(true)
    expect(correctionDropsWaiting(null, { lines: [{ chargedMinutes: 0 }, { chargedMinutes: 3 }] })).toBe(true)
  })

  it('is false when the rate is set', () => {
    expect(correctionDropsWaiting(12.5, charged)).toBe(false)
    expect(correctionDropsWaiting(0, charged)).toBe(false)
  })

  it('is false when no line was charged, there is no line or there is no version', () => {
    expect(correctionDropsWaiting(null, { lines: [{ chargedMinutes: 0 }] })).toBe(false)
    expect(correctionDropsWaiting(null, { lines: [] })).toBe(false)
    expect(correctionDropsWaiting(null, null)).toBe(false)
  })
})
