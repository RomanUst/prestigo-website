// Invoices on the server (Backlog 999.13): the seller settings, issuing, reading, the stored PDF and the email.
// Service role only; every caller is an admin route. Logs carry ids, numbers and codes, never a buyer or an amount.

import { createHash } from 'node:crypto'
import { z } from 'zod'
import { createSupabaseServiceClient } from '@/lib/supabase'
import { escapeHtml } from '@/lib/email'
import { renderQuotePdf } from '@/lib/quotes/pdf'
import { quoteEmailTranslator, renderQuoteEmailShell, sendQuoteEmail } from '@/lib/quotes/emails/shell'
import { formatMinor } from '@/lib/payments/money'
import {
  INVOICE_CURRENCIES,
  INVOICE_MAX_LINES,
  addDays,
  invoiceTotals,
  isIsoDate,
  isValidMinor,
  isValidVatRate,
} from '@/lib/invoices/calc'
import { renderInvoiceDocumentHtml } from '@/lib/invoices/document'
import type { InvoiceLineRow, InvoiceRow, InvoiceSeller, InvoiceSettings } from '@/lib/invoices/types'

type Supabase = ReturnType<typeof createSupabaseServiceClient>
type Row = Record<string, unknown>

const text = (value: unknown) => (typeof value === 'string' ? value : '')
const oneLine = (max: number) => z.string().trim().max(max).refine((v) => !/[\r\n]/.test(v), 'one line')
const block = (max: number) => z.string().trim().max(max)

// ── Settings ────────────────────────────────────────────────────────────────────

export const settingsSchema = z
  .object({
    name: oneLine(200).min(1),
    address: block(400).min(1),
    companyId: oneLine(40),
    vatId: oneLine(40),
    bankName: oneLine(120),
    bankAccount: oneLine(60),
    iban: oneLine(60),
    swift: oneLine(20),
    footerNote: block(400),
    dueDays: z.number().int().min(0).max(120),
  })
  .strict()

function settingsOf(row: Row | null): InvoiceSettings {
  return {
    name: text(row?.seller_name),
    address: text(row?.seller_address),
    companyId: text(row?.seller_company_id),
    vatId: text(row?.seller_vat_id),
    bankName: text(row?.bank_name),
    bankAccount: text(row?.bank_account),
    iban: text(row?.iban),
    swift: text(row?.swift),
    footerNote: text(row?.footer_note),
    dueDays: typeof row?.due_days === 'number' ? row.due_days : 14,
  }
}

export async function loadInvoiceSettings(supabase: Supabase): Promise<InvoiceSettings> {
  const { data, error } = await supabase.from('invoice_settings').select('*').eq('id', 1).maybeSingle()
  if (error) throw new Error('settings_read_failed')
  return settingsOf(data as Row | null)
}

export async function saveInvoiceSettings(supabase: Supabase, input: z.infer<typeof settingsSchema>): Promise<InvoiceSettings> {
  const { error } = await supabase.from('invoice_settings').upsert({
    id: 1,
    seller_name: input.name,
    seller_address: input.address,
    seller_company_id: input.companyId,
    seller_vat_id: input.vatId,
    bank_name: input.bankName,
    bank_account: input.bankAccount,
    iban: input.iban,
    swift: input.swift,
    footer_note: input.footerNote,
    due_days: input.dueDays,
    updated_at: new Date().toISOString(),
  })
  if (error) throw new Error('settings_write_failed')
  return loadInvoiceSettings(supabase)
}

// ── Issue ───────────────────────────────────────────────────────────────────────

export const issueSchema = z
  .object({
    currency: z.enum(INVOICE_CURRENCIES),
    paymentStatus: z.enum(['paid', 'unpaid']),
    issueDate: z.string().refine(isIsoDate),
    supplyDate: z.string().refine(isIsoDate),
    dueDate: z.string().refine(isIsoDate).optional(),
    buyerName: oneLine(200).min(1),
    buyerAddress: block(400),
    buyerCompanyId: oneLine(40),
    buyerVatId: oneLine(40),
    buyerEmail: z.union([z.literal(''), z.string().trim().email().max(200)]),
    note: block(1000),
    lines: z
      .array(
        z
          .object({
            description: block(500).min(1),
            totalMinor: z.number().refine(isValidMinor).refine((v) => v <= 100_000_000),
            vatRate: z.number().refine(isValidVatRate),
            bookingId: z.string().uuid().nullable().optional(),
          })
          .strict(),
      )
      .min(1)
      .max(INVOICE_MAX_LINES),
  })
  .strict()

export type IssueInput = z.infer<typeof issueSchema>
export type IssueResult =
  | { ok: true; id: string; number: string }
  | { ok: false; code: 'seller_incomplete' | 'unknown_booking' | 'zero_total' | 'db_failed' }

function sellerOf(settings: InvoiceSettings): InvoiceSeller {
  return {
    name: settings.name,
    address: settings.address,
    companyId: settings.companyId,
    vatId: settings.vatId,
    bankName: settings.bankName,
    bankAccount: settings.bankAccount,
    iban: settings.iban,
    swift: settings.swift,
    footerNote: settings.footerNote,
  }
}

export async function issueInvoice(supabase: Supabase, input: IssueInput, operatorId: string | null): Promise<IssueResult> {
  const settings = await loadInvoiceSettings(supabase)
  if (!settings.name.trim() || !settings.address.trim()) return { ok: false, code: 'seller_incomplete' }

  // Every booking a line names must exist; its reference is stored as text on the line.
  const ids = [...new Set(input.lines.map((l) => l.bookingId).filter((v): v is string => typeof v === 'string'))]
  const references = new Map<string, string>()
  if (ids.length > 0) {
    const { data, error } = await supabase.from('bookings').select('id, booking_reference').in('id', ids)
    if (error) return { ok: false, code: 'db_failed' }
    for (const row of (data ?? []) as Row[]) references.set(String(row.id), text(row.booking_reference))
    if (references.size !== ids.length) return { ok: false, code: 'unknown_booking' }
  }

  const totals = invoiceTotals(input.lines.map((l) => ({ description: l.description, totalMinor: l.totalMinor, vatRate: l.vatRate })))
  if (totals.totalMinor <= 0) return { ok: false, code: 'zero_total' }

  const payload = {
    issue_date: input.issueDate,
    supply_date: input.supplyDate,
    due_date: input.dueDate ?? addDays(input.issueDate, input.paymentStatus === 'paid' ? 0 : settings.dueDays),
    currency: input.currency,
    payment_status: input.paymentStatus,
    seller: sellerOf(settings),
    buyer_name: input.buyerName,
    buyer_address: input.buyerAddress,
    buyer_company_id: input.buyerCompanyId,
    buyer_vat_id: input.buyerVatId,
    buyer_email: input.buyerEmail,
    note: input.note,
    total_minor: totals.totalMinor,
    base_minor: totals.baseMinor,
    vat_minor: totals.vatMinor,
    lines: totals.lines.map((line, index) => {
      const bookingId = input.lines[index].bookingId ?? null
      return {
        description: line.description,
        booking_reference: bookingId ? (references.get(bookingId) ?? '') : '',
        source_ref: bookingId ?? '',
        total_minor: line.totalMinor,
        vat_rate: line.vatRate,
        base_minor: line.baseMinor,
        vat_minor: line.vatMinor,
      }
    }),
  }

  const { data, error } = await supabase.rpc('invoice_issue', { p_payload: payload, p_operator: operatorId })
  const answer = data as { ok?: boolean; id?: string; number?: string } | null
  if (error || !answer?.ok || !answer.id || !answer.number) {
    console.error('[invoice] issue outcome=db_failed')
    return { ok: false, code: 'db_failed' }
  }
  console.log(`[invoice] issue number=${answer.number} outcome=issued`)
  return { ok: true, id: answer.id, number: answer.number }
}

// ── Read ────────────────────────────────────────────────────────────────────────

const INVOICE_COLUMNS =
  'id, number, issue_date, supply_date, due_date, currency, payment_status, seller, buyer_name, buyer_address, buyer_company_id, buyer_vat_id, buyer_email, note, total_minor, base_minor, vat_minor, sent_at, sent_to, created_at'

function lineOf(row: Row): InvoiceLineRow {
  return {
    position: Number(row.position),
    description: text(row.description),
    bookingReference: typeof row.booking_reference === 'string' ? row.booking_reference : null,
    totalMinor: Number(row.total_minor),
    vatRate: Number(row.vat_rate),
    baseMinor: Number(row.base_minor),
    vatMinor: Number(row.vat_minor),
  }
}

function invoiceOf(row: Row, lines: InvoiceLineRow[]): InvoiceRow {
  const seller = (row.seller ?? {}) as Partial<InvoiceSeller>
  return {
    id: String(row.id),
    number: text(row.number),
    issueDate: text(row.issue_date),
    supplyDate: text(row.supply_date),
    dueDate: text(row.due_date),
    currency: row.currency === 'czk' ? 'czk' : 'eur',
    paymentStatus: row.payment_status === 'paid' ? 'paid' : 'unpaid',
    seller: {
      name: text(seller.name),
      address: text(seller.address),
      companyId: text(seller.companyId),
      vatId: text(seller.vatId),
      bankName: text(seller.bankName),
      bankAccount: text(seller.bankAccount),
      iban: text(seller.iban),
      swift: text(seller.swift),
      footerNote: text(seller.footerNote),
    },
    buyerName: text(row.buyer_name),
    buyerAddress: text(row.buyer_address),
    buyerCompanyId: text(row.buyer_company_id),
    buyerVatId: text(row.buyer_vat_id),
    buyerEmail: text(row.buyer_email),
    note: text(row.note),
    totalMinor: Number(row.total_minor),
    baseMinor: Number(row.base_minor),
    vatMinor: Number(row.vat_minor),
    sentAt: typeof row.sent_at === 'string' ? row.sent_at : null,
    sentTo: typeof row.sent_to === 'string' ? row.sent_to : null,
    createdAt: text(row.created_at),
    lines,
  }
}

export async function listInvoices(supabase: Supabase, limit = 100): Promise<InvoiceRow[]> {
  const { data, error } = await supabase.from('invoices').select(INVOICE_COLUMNS).order('created_at', { ascending: false }).limit(limit)
  if (error) throw new Error('invoices_read_failed')
  const rows = (data ?? []) as unknown as Row[]
  if (rows.length === 0) return []
  const { data: lineData, error: lineError } = await supabase
    .from('invoice_lines')
    .select('invoice_id, position, description, booking_reference, total_minor, vat_rate, base_minor, vat_minor')
    .in('invoice_id', rows.map((r) => String(r.id)))
    .order('position', { ascending: true })
  if (lineError) throw new Error('invoices_read_failed')
  const byInvoice = new Map<string, InvoiceLineRow[]>()
  for (const line of (lineData ?? []) as Row[]) {
    const key = String(line.invoice_id)
    byInvoice.set(key, [...(byInvoice.get(key) ?? []), lineOf(line)])
  }
  return rows.map((row) => invoiceOf(row, byInvoice.get(String(row.id)) ?? []))
}

export async function loadInvoice(supabase: Supabase, id: string): Promise<InvoiceRow | null> {
  const { data, error } = await supabase.from('invoices').select(INVOICE_COLUMNS).eq('id', id).maybeSingle()
  if (error) throw new Error('invoice_read_failed')
  if (!data) return null
  const { data: lineData, error: lineError } = await supabase
    .from('invoice_lines')
    .select('position, description, booking_reference, total_minor, vat_rate, base_minor, vat_minor')
    .eq('invoice_id', id)
    .order('position', { ascending: true })
  if (lineError) throw new Error('invoice_read_failed')
  return invoiceOf(data as unknown as Row, ((lineData ?? []) as Row[]).map(lineOf))
}

// ── PDF ─────────────────────────────────────────────────────────────────────────

const HEX_RE = /^[0-9a-f]*$/i

function fromBytea(value: unknown): Buffer | null {
  if (typeof value !== 'string' || !value.startsWith('\\x')) return null
  const hex = value.slice(2)
  if (hex.length === 0 || hex.length % 2 !== 0 || !HEX_RE.test(hex)) return null
  return Buffer.from(hex, 'hex')
}

/**
 * The PDF of an invoice: the stored file when there is one (checked against its hash), else rendered from the frozen
 * row and stored. Null when the invoice does not exist or the engine could not render it.
 */
export async function getOrRenderInvoicePdf(supabase: Supabase, id: string): Promise<{ pdf: Buffer; number: string } | null> {
  const { data, error } = await supabase.from('invoices').select('number, pdf, pdf_sha256').eq('id', id).maybeSingle()
  if (error) throw new Error('invoice_read_failed')
  if (!data) return null
  const row = data as unknown as Row
  const stored = fromBytea(row.pdf)
  if (stored && createHash('sha256').update(stored).digest('hex') === row.pdf_sha256) {
    return { pdf: stored, number: text(row.number) }
  }
  const invoice = await loadInvoice(supabase, id)
  if (!invoice) return null
  const pdf = await renderQuotePdf(renderInvoiceDocumentHtml(invoice))
  if (!pdf) {
    console.error(`[invoice] pdf number=${invoice.number} outcome=render_failed`)
    return null
  }
  const { error: writeError } = await supabase
    .from('invoices')
    .update({ pdf: `\\x${pdf.toString('hex')}`, pdf_sha256: createHash('sha256').update(pdf).digest('hex') })
    .eq('id', id)
  if (writeError) console.error(`[invoice] pdf number=${invoice.number} outcome=store_failed`)
  return { pdf, number: invoice.number }
}

export function invoicePdfFilename(number: string): string {
  return `Prestigo-invoice-${number.replace(/[^A-Za-z0-9-]/g, '')}.pdf`
}

// ── Email ───────────────────────────────────────────────────────────────────────

export type SendInvoiceResult = { ok: true; to: string } | { ok: false; code: 'not_found' | 'no_email' | 'pdf_failed' | 'send_failed' }

export async function sendInvoiceEmail(supabase: Supabase, id: string, toOverride?: string): Promise<SendInvoiceResult> {
  const invoice = await loadInvoice(supabase, id)
  if (!invoice) return { ok: false, code: 'not_found' }
  const to = (toOverride ?? invoice.buyerEmail).trim()
  if (!to) return { ok: false, code: 'no_email' }
  const file = await getOrRenderInvoicePdf(supabase, id)
  if (!file) return { ok: false, code: 'pdf_failed' }

  const tr = await quoteEmailTranslator('en')
  const total = formatMinor(invoice.totalMinor, invoice.currency)
  const paid = invoice.paymentStatus === 'paid'
  const subject = `Invoice ${invoice.number} — Prestigo`
  const html = renderQuoteEmailShell({
    tr,
    subject,
    h1: 'Your invoice',
    paragraphs: [
      `Hello ${escapeHtml(invoice.buyerName)},`,
      paid
        ? `Please find attached invoice ${escapeHtml(invoice.number)} for ${escapeHtml(total)}. It is already paid; no payment is due.`
        : `Please find attached invoice ${escapeHtml(invoice.number)} for ${escapeHtml(total)}. The payment details and the due date are on the invoice.`,
    ],
    reference: invoice.number,
    footnotes: ['The invoice is attached to this email as a PDF.'],
  })
  const outcome = await sendQuoteEmail({
    to,
    subject,
    html,
    idempotencyKey: `invoice-${invoice.id}-${Date.now()}`,
    attachments: [{ filename: invoicePdfFilename(invoice.number), content: file.pdf }],
  })
  if (outcome !== 'sent') {
    console.error(`[invoice] email number=${invoice.number} outcome=send_failed`)
    return { ok: false, code: 'send_failed' }
  }
  await supabase.from('invoices').update({ sent_at: new Date().toISOString(), sent_to: to }).eq('id', id)
  console.log(`[invoice] email number=${invoice.number} outcome=sent`)
  return { ok: true, to }
}
