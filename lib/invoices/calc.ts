/**
 * Invoice arithmetic (Backlog 999.13). Pure and client-safe: the admin form and the server use the same functions.
 *
 * A line carries the TOTAL the client pays (integer minor units) and the VAT rate the office chose for it.
 * The VAT is taken out of that total: base = total / (1 + rate), rounded to the minor unit; VAT = total - base.
 * A rate of 0 means no VAT on that line. The invoice total is the sum of the line totals, so it always equals
 * what was charged.
 */

export const INVOICE_MAX_LINES = 100
export const INVOICE_MAX_VAT_RATE = 50
export const INVOICE_CURRENCIES = ['eur', 'czk'] as const
export type InvoiceCurrency = (typeof INVOICE_CURRENCIES)[number]

export interface InvoiceLineInput {
  description: string
  /** What the client pays for this line, VAT included, in minor units. */
  totalMinor: number
  /** Percent, up to two decimals: 0, 12, 21, ... */
  vatRate: number
  bookingReference?: string | null
  sourceRef?: string | null
}

export interface InvoiceLineAmounts extends InvoiceLineInput {
  baseMinor: number
  vatMinor: number
}

export interface InvoiceVatGroup {
  vatRate: number
  baseMinor: number
  vatMinor: number
  totalMinor: number
}

export interface InvoiceTotals {
  lines: InvoiceLineAmounts[]
  groups: InvoiceVatGroup[]
  baseMinor: number
  vatMinor: number
  totalMinor: number
}

export function isValidVatRate(rate: unknown): rate is number {
  return typeof rate === 'number' && Number.isFinite(rate) && rate >= 0 && rate <= INVOICE_MAX_VAT_RATE && Math.round(rate * 100) === rate * 100
}

export function isValidMinor(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}

/** Base and VAT of one total at one rate. Integer arithmetic on hundredths of a percent, half rounds up. */
export function splitVat(totalMinor: number, vatRate: number): { baseMinor: number; vatMinor: number } {
  const rateHundredths = Math.round(vatRate * 100)
  if (rateHundredths === 0) return { baseMinor: totalMinor, vatMinor: 0 }
  const denominator = 10_000 + rateHundredths
  const baseMinor = Math.floor((totalMinor * 10_000 * 2 + denominator) / (denominator * 2))
  return { baseMinor, vatMinor: totalMinor - baseMinor }
}

export function invoiceTotals(lines: ReadonlyArray<InvoiceLineInput>): InvoiceTotals {
  const withAmounts: InvoiceLineAmounts[] = lines.map((line) => ({ ...line, ...splitVat(line.totalMinor, line.vatRate) }))
  const byRate = new Map<number, InvoiceVatGroup>()
  for (const line of withAmounts) {
    const group = byRate.get(line.vatRate) ?? { vatRate: line.vatRate, baseMinor: 0, vatMinor: 0, totalMinor: 0 }
    group.baseMinor += line.baseMinor
    group.vatMinor += line.vatMinor
    group.totalMinor += line.totalMinor
    byRate.set(line.vatRate, group)
  }
  const groups = [...byRate.values()].sort((a, b) => a.vatRate - b.vatRate)
  return {
    lines: withAmounts,
    groups,
    baseMinor: groups.reduce((sum, g) => sum + g.baseMinor, 0),
    vatMinor: groups.reduce((sum, g) => sum + g.vatMinor, 0),
    totalMinor: groups.reduce((sum, g) => sum + g.totalMinor, 0),
  }
}

/** '12' -> '12%', '12.5' -> '12.5%'. */
export function formatVatRate(rate: number): string {
  return `${String(Math.round(rate * 100) / 100)}%`
}

/** A typed amount ('125', '125.5', '1 250,50') in major units as minor units, or null when it is not an amount. */
export function parseAmountToMinor(text: string): number | null {
  const clean = text.replace(/\s|\u00a0/g, '').replace(',', '.')
  if (!/^\d{1,9}(\.\d{1,2})?$/.test(clean)) return null
  const [whole, fraction = ''] = clean.split('.')
  return Number(whole) * 100 + Number((fraction + '00').slice(0, 2))
}

export function minorToAmountText(minor: number): string {
  const whole = Math.floor(minor / 100)
  const fraction = minor % 100
  return fraction === 0 ? String(whole) : `${whole}.${String(fraction).padStart(2, '0')}`
}

/** YYYY-MM-DD plus days, as YYYY-MM-DD (calendar arithmetic in UTC, no time zone involved). */
export function addDays(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10)
}

export function isIsoDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const [y, m, d] = value.split('-').map(Number)
  const date = new Date(Date.UTC(y, m - 1, d))
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d
}
