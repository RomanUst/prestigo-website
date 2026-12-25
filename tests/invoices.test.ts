import { describe, it, expect, vi, beforeEach } from 'vitest'

/**
 * Backlog 999.13: invoices. The arithmetic, the document, issuing and the admin routes. Supabase, the admin session,
 * the PDF engine and the mail sender are mocked.
 */

const { state, admin, pdfMock, sendMock } = vi.hoisted(() => ({
  state: {
    settings: null as Record<string, unknown> | null,
    bookings: [] as Array<Record<string, unknown>>,
    rpcCalls: [] as Array<{ name: string; args: Record<string, unknown> }>,
    rpcAnswer: { data: { ok: true, id: '11111111-1111-4111-8111-111111111111', number: 'P2027-0001' } as unknown, error: null as unknown },
    invoice: null as Record<string, unknown> | null,
    lines: [] as Array<Record<string, unknown>>,
    updates: [] as Array<Record<string, unknown>>,
  },
  admin: { error: null as null | '401' | '403' },
  pdfMock: vi.fn(),
  sendMock: vi.fn(),
}))

vi.mock('@/lib/supabase', () => ({
  createSupabaseServiceClient: () => ({
    rpc: (name: string, args: Record<string, unknown>) => {
      state.rpcCalls.push({ name, args })
      return Promise.resolve(state.rpcAnswer)
    },
    from: (table: string) => {
      if (table === 'invoice_settings') {
        return {
          select: () => ({ eq: () => ({ maybeSingle: () => Promise.resolve({ data: state.settings, error: null }) }) }),
          upsert: (values: Record<string, unknown>) => {
            state.settings = { ...state.settings, ...values }
            return Promise.resolve({ error: null })
          },
        }
      }
      if (table === 'bookings') {
        return { select: () => ({ in: (_c: string, ids: string[]) => Promise.resolve({ data: state.bookings.filter((b) => ids.includes(String(b.id))), error: null }) }) }
      }
      if (table === 'invoice_lines') {
        const rows = { order: () => Promise.resolve({ data: state.lines, error: null }) }
        return { select: () => ({ eq: () => rows, in: () => rows }) }
      }
      // invoices
      return {
        select: () => ({
          eq: () => ({ maybeSingle: () => Promise.resolve({ data: state.invoice, error: null }) }),
          order: () => ({ limit: () => Promise.resolve({ data: state.invoice ? [state.invoice] : [], error: null }) }),
        }),
        update: (values: Record<string, unknown>) => ({
          eq: () => {
            state.updates.push(values)
            return Promise.resolve({ error: null })
          },
        }),
      }
    },
  }),
}))
vi.mock('@/lib/supabase/server', () => ({
  getAdminUser: () => Promise.resolve({ user: admin.error ? null : { id: 'u-1' }, error: admin.error }),
}))
vi.mock('@/lib/quotes/pdf', () => ({ renderQuotePdf: pdfMock }))
vi.mock('@/lib/quotes/pdf-fonts', () => ({ fontFaceCss: () => '', fontStacks: () => ({ body: 'Inter', heading: 'Fraunces' }) }))
vi.mock('@/lib/quotes/emails/shell', () => ({
  quoteEmailTranslator: () => Promise.resolve({}),
  renderQuoteEmailShell: (input: { h1: string; paragraphs: string[] }) => `<html>${input.h1}${input.paragraphs.join('')}</html>`,
  sendQuoteEmail: sendMock,
}))

import { addDays, formatVatRate, invoiceTotals, isIsoDate, isValidVatRate, minorToAmountText, parseAmountToMinor, splitVat } from '@/lib/invoices/calc'
import { renderInvoiceDocumentHtml } from '@/lib/invoices/document'
import { GET, POST } from '@/app/api/admin/invoices/route'
import { PATCH as PATCH_SETTINGS } from '@/app/api/admin/invoices/settings/route'
import { GET as GET_PDF } from '@/app/api/admin/invoices/[id]/pdf/route'
import { POST as POST_SEND } from '@/app/api/admin/invoices/[id]/send/route'

const BOOKING = 'b0000001-0000-4000-8000-000000000001'
const INVOICE = '11111111-1111-4111-8111-111111111111'
const SETTINGS = {
  seller_name: 'chelautotrans s.r.o.',
  seller_address: 'Spojovací 685\n267 16 Vysoký Újezd',
  seller_company_id: '05650801',
  seller_vat_id: 'CZ00000000',
  bank_name: '',
  bank_account: '',
  iban: 'CZ00 0000',
  swift: '',
  footer_note: '',
  due_days: 14,
}
const body = (over: Record<string, unknown> = {}) => ({
  currency: 'eur',
  paymentStatus: 'unpaid',
  issueDate: '2027-01-20',
  supplyDate: '2027-01-18',
  buyerName: 'Sample Company GmbH',
  buyerAddress: 'Street 1\nVienna',
  buyerCompanyId: '',
  buyerVatId: 'ATU00000000',
  buyerEmail: 'billing@example.com',
  note: '',
  lines: [
    { description: 'Chauffeur service PRG-1', totalMinor: 12100, vatRate: 21, bookingId: BOOKING },
    { description: 'Chauffeur service, Vienna', totalMinor: 54000, vatRate: 0, bookingId: null },
  ],
  ...over,
})
const post = (payload: unknown) =>
  POST(new Request('https://x.test/api/admin/invoices', { method: 'POST', headers: { 'content-type': 'application/json' }, body: typeof payload === 'string' ? payload : JSON.stringify(payload) }))
const storedInvoice = () => ({
  id: INVOICE,
  number: 'P2027-0001',
  issue_date: '2027-01-20',
  supply_date: '2027-01-18',
  due_date: '2027-02-03',
  currency: 'eur',
  payment_status: 'unpaid',
  seller: { name: 'chelautotrans s.r.o.', address: 'A', companyId: '05650801', vatId: '', bankName: '', bankAccount: '', iban: 'CZ00', swift: '', footerNote: '' },
  buyer_name: 'Sample <b>Co</b>',
  buyer_address: 'Street 1',
  buyer_company_id: '',
  buyer_vat_id: '',
  buyer_email: 'billing@example.com',
  note: '',
  total_minor: 66100,
  base_minor: 64000,
  vat_minor: 2100,
  sent_at: null,
  sent_to: null,
  created_at: '2027-01-20T10:00:00Z',
  pdf: null,
  pdf_sha256: null,
})

beforeEach(() => {
  state.settings = { ...SETTINGS }
  state.bookings = [{ id: BOOKING, booking_reference: 'PRG-1' }]
  state.rpcCalls = []
  state.rpcAnswer = { data: { ok: true, id: INVOICE, number: 'P2027-0001' }, error: null }
  state.invoice = storedInvoice()
  state.lines = [
    { invoice_id: INVOICE, position: 1, description: 'Chauffeur service PRG-1', booking_reference: 'PRG-1', total_minor: 12100, vat_rate: 21, base_minor: 10000, vat_minor: 2100 },
    { invoice_id: INVOICE, position: 2, description: 'Vienna', booking_reference: null, total_minor: 54000, vat_rate: 0, base_minor: 54000, vat_minor: 0 },
  ]
  state.updates = []
  admin.error = null
  pdfMock.mockReset().mockResolvedValue(Buffer.from('%PDF-sample'))
  sendMock.mockReset().mockResolvedValue('sent')
})

describe('invoice arithmetic', () => {
  it('takes the VAT out of the total, to the minor unit, and never loses a cent', () => {
    expect(splitVat(12100, 21)).toEqual({ baseMinor: 10000, vatMinor: 2100 })
    expect(splitVat(10000, 21)).toEqual({ baseMinor: 8264, vatMinor: 1736 })
    expect(splitVat(11200, 12)).toEqual({ baseMinor: 10000, vatMinor: 1200 })
    expect(splitVat(54000, 0)).toEqual({ baseMinor: 54000, vatMinor: 0 })
    for (const total of [1, 99, 100, 12345, 999999]) {
      for (const rate of [0, 12, 21, 12.5]) {
        const { baseMinor, vatMinor } = splitVat(total, rate)
        expect(baseMinor + vatMinor).toBe(total)
        expect(baseMinor).toBeGreaterThanOrEqual(0)
      }
    }
  })

  it('groups the lines by rate and sums to what was charged', () => {
    const t = invoiceTotals([
      { description: 'a', totalMinor: 12100, vatRate: 21 },
      { description: 'b', totalMinor: 54000, vatRate: 0 },
      { description: 'c', totalMinor: 12100, vatRate: 21 },
    ])
    expect(t.groups).toEqual([
      { vatRate: 0, baseMinor: 54000, vatMinor: 0, totalMinor: 54000 },
      { vatRate: 21, baseMinor: 20000, vatMinor: 4200, totalMinor: 24200 },
    ])
    expect(t.totalMinor).toBe(78200)
    expect(t.baseMinor + t.vatMinor).toBe(t.totalMinor)
  })

  it('reads typed amounts, rates and dates strictly', () => {
    expect(parseAmountToMinor('125')).toBe(12500)
    expect(parseAmountToMinor('1 250,5')).toBe(125050)
    expect(parseAmountToMinor('12.345')).toBeNull()
    expect(parseAmountToMinor('-5')).toBeNull()
    expect(parseAmountToMinor('abc')).toBeNull()
    expect(minorToAmountText(12500)).toBe('125')
    expect(minorToAmountText(125050)).toBe('1250.50')
    expect(isValidVatRate(21)).toBe(true)
    expect(isValidVatRate(12.5)).toBe(true)
    expect(isValidVatRate(-1)).toBe(false)
    expect(isValidVatRate(51)).toBe(false)
    expect(isValidVatRate(12.345)).toBe(false)
    expect(formatVatRate(21)).toBe('21%')
    expect(isIsoDate('2027-02-29')).toBe(false)
    expect(isIsoDate('2027-01-20')).toBe(true)
    expect(addDays('2027-01-20', 14)).toBe('2027-02-03')
  })
})

describe('the invoice document', () => {
  it('prints the frozen invoice, escapes every value and loads nothing from outside', () => {
    const html = renderInvoiceDocumentHtml({
      id: INVOICE, number: 'P2027-0001', issueDate: '2027-01-20', supplyDate: '2027-01-18', dueDate: '2027-02-03', currency: 'eur', paymentStatus: 'unpaid',
      seller: { name: 'chelautotrans s.r.o.', address: 'A\nB', companyId: '05650801', vatId: 'CZ00000000', bankName: '', bankAccount: '', iban: 'CZ00', swift: '', footerNote: '' },
      buyerName: 'Sample <script>x</script>', buyerAddress: 'Street 1', buyerCompanyId: '', buyerVatId: '', buyerEmail: '', note: 'Note & more',
      totalMinor: 66100, baseMinor: 64000, vatMinor: 2100, sentAt: null, sentTo: null, createdAt: '',
      lines: [
        { position: 2, description: 'Second', bookingReference: null, totalMinor: 54000, vatRate: 0, baseMinor: 54000, vatMinor: 0 },
        { position: 1, description: 'First', bookingReference: 'PRG-1', totalMinor: 12100, vatRate: 21, baseMinor: 10000, vatMinor: 2100 },
      ],
    })
    expect(html).toContain('Invoice')
    expect(html).toContain('P2027-0001')
    expect(html).toContain('Sample &lt;script&gt;x&lt;/script&gt;')
    expect(html).not.toContain('<script')
    expect(html).toContain('Note &amp; more')
    expect(html).toContain('VAT ID: CZ00000000')
    expect(html).toContain('IBAN: CZ00')
    expect(html).toContain('Total due')
    expect(html.indexOf('First')).toBeLessThan(html.indexOf('Second'))
    expect(html).not.toMatch(/<(img|link|iframe)\b|https?:\/\//)
  })
})

describe('issuing through the admin route', () => {
  it('refuses without an admin session', async () => {
    admin.error = '401'
    expect((await GET()).status).toBe(401)
    expect((await post(body())).status).toBe(401)
    admin.error = '403'
    expect((await post(body())).status).toBe(403)
    expect(state.rpcCalls).toEqual([])
  })

  it('computes base and VAT on the server, freezes the seller and names the booking by reference', async () => {
    const res = await post(body())
    expect(res.status).toBe(201)
    expect(await res.json()).toEqual({ id: INVOICE, number: 'P2027-0001' })
    expect(state.rpcCalls).toHaveLength(1)
    const { name, args } = state.rpcCalls[0]
    expect(name).toBe('invoice_issue')
    expect(args.p_operator).toBe('u-1')
    const payload = args.p_payload as Record<string, unknown>
    expect(payload).toMatchObject({ issue_date: '2027-01-20', supply_date: '2027-01-18', due_date: '2027-02-03', currency: 'eur', payment_status: 'unpaid', total_minor: 66100, base_minor: 64000, vat_minor: 2100, buyer_name: 'Sample Company GmbH' })
    expect(payload.seller).toMatchObject({ name: 'chelautotrans s.r.o.', companyId: '05650801', vatId: 'CZ00000000', iban: 'CZ00 0000' })
    expect(payload.lines).toEqual([
      { description: 'Chauffeur service PRG-1', booking_reference: 'PRG-1', source_ref: BOOKING, total_minor: 12100, vat_rate: 21, base_minor: 10000, vat_minor: 2100 },
      { description: 'Chauffeur service, Vienna', booking_reference: '', source_ref: '', total_minor: 54000, vat_rate: 0, base_minor: 54000, vat_minor: 0 },
    ])
  })

  it('a paid invoice is due on its issue date', async () => {
    await post(body({ paymentStatus: 'paid' }))
    expect((state.rpcCalls[0].args.p_payload as Record<string, unknown>).due_date).toBe('2027-01-20')
  })

  it('answers 400 to a broken body and 422 to a wrong one, and issues nothing', async () => {
    expect((await post('{')).status).toBe(400)
    for (const bad of [
      body({ lines: [] }),
      body({ currency: 'usd' }),
      body({ issueDate: '2027-02-30' }),
      body({ buyerName: ' ' }),
      body({ buyerEmail: 'not-an-email' }),
      body({ lines: [{ description: 'x', totalMinor: 100.5, vatRate: 21 }] }),
      body({ lines: [{ description: 'x', totalMinor: 100, vatRate: 99 }] }),
      body({ lines: [{ description: 'x', totalMinor: -1, vatRate: 0 }] }),
      body({ extra: 1 }),
    ]) {
      expect((await post(bad)).status).toBe(422)
    }
    expect(state.rpcCalls).toEqual([])
  })

  it('refuses an unknown booking, an empty seller and a zero total', async () => {
    state.bookings = []
    expect(await (await post(body())).json()).toEqual({ error: 'unknown_booking' })
    state.bookings = [{ id: BOOKING, booking_reference: 'PRG-1' }]
    state.settings = { ...SETTINGS, seller_name: ' ' }
    expect(await (await post(body())).json()).toEqual({ error: 'seller_incomplete' })
    state.settings = { ...SETTINGS }
    expect(await (await post(body({ lines: [{ description: 'x', totalMinor: 0, vatRate: 0 }] }))).json()).toEqual({ error: 'zero_total' })
    expect(state.rpcCalls).toEqual([])
  })

  it('answers 500 when the database refuses', async () => {
    state.rpcAnswer = { data: null, error: { message: 'no' } }
    expect((await post(body())).status).toBe(500)
  })

  it('lists the invoices with their lines and the seller settings', async () => {
    const res = await GET()
    const data = await res.json()
    expect(data.invoices[0]).toMatchObject({ number: 'P2027-0001', totalMinor: 66100, currency: 'eur' })
    expect(data.invoices[0].lines).toHaveLength(2)
    expect(data.settings).toMatchObject({ name: 'chelautotrans s.r.o.', dueDays: 14 })
  })
})

describe('seller settings, PDF and email', () => {
  const params = { params: Promise.resolve({ id: INVOICE }) }

  it('saves the seller details and refuses a wrong shape', async () => {
    const ok = await PATCH_SETTINGS(new Request('https://x.test/s', { method: 'PATCH', body: JSON.stringify({ name: 'chelautotrans s.r.o.', address: 'A', companyId: '05650801', vatId: 'CZ1', bankName: '', bankAccount: '', iban: '', swift: '', footerNote: '', dueDays: 10 }) }))
    expect(ok.status).toBe(200)
    expect((await ok.json()).settings).toMatchObject({ vatId: 'CZ1', dueDays: 10 })
    const bad = await PATCH_SETTINGS(new Request('https://x.test/s', { method: 'PATCH', body: JSON.stringify({ name: '' }) }))
    expect(bad.status).toBe(422)
  })

  it('renders the PDF once, stores it with its hash and serves it as a download', async () => {
    const res = await GET_PDF(new Request('https://x.test/p'), params)
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('application/pdf')
    expect(res.headers.get('content-disposition')).toBe('attachment; filename="Prestigo-invoice-P2027-0001.pdf"')
    expect(pdfMock).toHaveBeenCalledTimes(1)
    expect(pdfMock.mock.calls[0][0]).toContain('Sample &lt;b&gt;Co&lt;/b&gt;')
    expect(state.updates[0].pdf).toMatch(/^\\x[0-9a-f]+$/)
    expect(String(state.updates[0].pdf_sha256)).toHaveLength(64)
  })

  it('answers 503 when the engine cannot render, 400 to a bad id', async () => {
    pdfMock.mockResolvedValue(null)
    expect((await GET_PDF(new Request('https://x.test/p'), params)).status).toBe(503)
    expect((await GET_PDF(new Request('https://x.test/p'), { params: Promise.resolve({ id: 'nope' }) })).status).toBe(400)
  })

  it('sends the invoice with the PDF attached and records where it went', async () => {
    const res = await POST_SEND(new Request('https://x.test/s', { method: 'POST', body: '{}' }), params)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ sentTo: 'billing@example.com' })
    const mail = sendMock.mock.calls[0][0]
    expect(mail.to).toBe('billing@example.com')
    expect(mail.subject).toBe('Invoice P2027-0001 — Prestigo')
    expect(mail.attachments[0].filename).toBe('Prestigo-invoice-P2027-0001.pdf')
    expect(mail.html).toContain('Sample &lt;b&gt;Co&lt;/b&gt;')
    expect(state.updates.some((u) => u.sent_to === 'billing@example.com')).toBe(true)
  })

  it('does not send without an email, without a PDF or without a session', async () => {
    state.invoice = { ...storedInvoice(), buyer_email: '' }
    expect((await POST_SEND(new Request('https://x.test/s', { method: 'POST', body: '{}' }), params)).status).toBe(422)
    state.invoice = storedInvoice()
    pdfMock.mockResolvedValue(null)
    expect((await POST_SEND(new Request('https://x.test/s', { method: 'POST', body: '{}' }), params)).status).toBe(502)
    admin.error = '401'
    expect((await POST_SEND(new Request('https://x.test/s', { method: 'POST', body: '{}' }), params)).status).toBe(401)
    expect(sendMock).not.toHaveBeenCalled()
  })
})
