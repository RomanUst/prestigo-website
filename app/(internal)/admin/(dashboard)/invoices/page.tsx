'use client'
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { errorStyle, inputBaseStyle, labelStyle } from '@/components/admin/adminFieldStyles'
import { outlineButtonStyle } from '@/components/admin/paymentShared'
import { formatMinor } from '@/lib/payments/money'
import {
  INVOICE_MAX_LINES,
  addDays,
  formatVatRate,
  invoiceTotals,
  isIsoDate,
  isValidVatRate,
  minorToAmountText,
  parseAmountToMinor,
  type InvoiceCurrency,
} from '@/lib/invoices/calc'
import type { InvoiceRow, InvoiceSettings } from '@/lib/invoices/types'

// Backlog 999.13: invoices issued by the office. One invoice covers one or several bookings; the VAT rate is chosen
// by hand on every line because it does not apply to every booking. The (dashboard) layout runs the admin gate; every
// request here is checked again on the server.

interface PickBooking {
  id: string
  booking_reference: string
  pickup_date: string
  origin_address: string | null
  destination_address: string | null
  vehicle_class: string | null
  client_first_name: string | null
  client_last_name: string | null
  client_email: string | null
  amount_eur: number | null
  amount_czk: number | null
  payment_currency: string | null
  payment_amount_minor: number | null
  invoice_number: string | null
}

interface DraftLine {
  key: string
  bookingId: string | null
  reference: string | null
  description: string
  amount: string
  vat: string
}

const VEHICLE: Record<string, string> = { business: 'Business Class', first_class: 'First Class', business_van: 'Business Van' }
const input: React.CSSProperties = { ...inputBaseStyle, fontWeight: 400 }
const card: React.CSSProperties = {
  background: 'var(--admin-surface)',
  border: '1px solid var(--admin-border)',
  borderRadius: 'var(--admin-radius-lg)',
  padding: 24,
  marginBottom: 24,
}
const grid: React.CSSProperties = { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 16 }
const h2: React.CSSProperties = { margin: '0 0 16px', fontSize: 'var(--admin-fs-heading)', fontWeight: 500, color: 'var(--admin-text)' }
const muted: React.CSSProperties = { color: 'var(--admin-text-muted)', fontSize: 'var(--admin-fs-label)' }
const primary: React.CSSProperties = { ...outlineButtonStyle, background: 'var(--admin-text)', color: 'var(--admin-surface)' }

function longDate(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
}

function todayIso(): string {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/Prague' })
}

/** What the booking row says the client pays, and in which currency. The office can change it on the line. */
function bookingAmount(b: PickBooking): { currency: InvoiceCurrency; minor: number } {
  if ((b.payment_currency === 'eur' || b.payment_currency === 'czk') && typeof b.payment_amount_minor === 'number' && b.payment_amount_minor > 0) {
    return { currency: b.payment_currency, minor: b.payment_amount_minor }
  }
  if (typeof b.amount_eur === 'number' && b.amount_eur > 0) return { currency: 'eur', minor: Math.round(b.amount_eur * 100) }
  return { currency: 'czk', minor: Math.round((b.amount_czk ?? 0) * 100) }
}

function bookingDescription(b: PickBooking): string {
  const route = [b.origin_address, b.destination_address].filter(Boolean).join(' → ')
  const vehicle = b.vehicle_class ? (VEHICLE[b.vehicle_class] ?? b.vehicle_class) : ''
  return `Chauffeur service ${b.booking_reference}\n${[longDate(b.pickup_date), route, vehicle].filter(Boolean).join(' · ')}`.slice(0, 500)
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label style={{ display: 'block', minWidth: 0 }}>
      <span style={labelStyle}>{label}</span>
      {children}
    </label>
  )
}

function SettingsCard({ settings, onSaved }: { settings: InvoiceSettings; onSaved: (s: InvoiceSettings) => void }) {
  const [draft, setDraft] = useState(settings)
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null)
  const set = (key: keyof InvoiceSettings, value: string | number) => setDraft((d) => ({ ...d, [key]: value }))

  async function save() {
    setBusy(true)
    setStatus(null)
    try {
      const res = await fetch('/api/admin/invoices/settings', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(draft) })
      if (!res.ok) throw new Error('save')
      const data = (await res.json()) as { settings: InvoiceSettings }
      setDraft(data.settings)
      onSaved(data.settings)
      setStatus({ ok: true, text: 'Saved. New invoices use these details; issued invoices keep theirs.' })
    } catch {
      setStatus({ ok: false, text: 'Not saved. Check the fields and try again.' })
    } finally {
      setBusy(false)
    }
  }

  return (
    <details style={card}>
      <summary style={{ cursor: 'pointer', color: 'var(--admin-text)', fontWeight: 500 }}>Seller details on the invoice</summary>
      <div style={{ ...grid, marginTop: 16 }}>
        <Field label="Company name"><input style={input} value={draft.name} maxLength={200} onChange={(e) => set('name', e.target.value)} /></Field>
        <Field label="Company ID"><input style={input} value={draft.companyId} maxLength={40} onChange={(e) => set('companyId', e.target.value)} /></Field>
        <Field label="VAT ID"><input style={input} value={draft.vatId} maxLength={40} onChange={(e) => set('vatId', e.target.value)} /></Field>
        <Field label="Bank"><input style={input} value={draft.bankName} maxLength={120} onChange={(e) => set('bankName', e.target.value)} /></Field>
        <Field label="Account number"><input style={input} value={draft.bankAccount} maxLength={60} onChange={(e) => set('bankAccount', e.target.value)} /></Field>
        <Field label="IBAN"><input style={input} value={draft.iban} maxLength={60} onChange={(e) => set('iban', e.target.value)} /></Field>
        <Field label="SWIFT / BIC"><input style={input} value={draft.swift} maxLength={20} onChange={(e) => set('swift', e.target.value)} /></Field>
        <Field label="Days to pay">
          <input style={input} type="number" min={0} max={120} value={draft.dueDays} onChange={(e) => set('dueDays', Math.max(0, Math.min(120, Number(e.target.value) || 0)))} />
        </Field>
      </div>
      <div style={{ ...grid, marginTop: 16 }}>
        <Field label="Address (one line per row)"><textarea style={{ ...input, minHeight: 88 }} value={draft.address} maxLength={400} onChange={(e) => set('address', e.target.value)} /></Field>
        <Field label="Footer note (optional)"><textarea style={{ ...input, minHeight: 88 }} value={draft.footerNote} maxLength={400} onChange={(e) => set('footerNote', e.target.value)} /></Field>
      </div>
      <div style={{ display: 'flex', gap: 12, alignItems: 'center', marginTop: 16, flexWrap: 'wrap' }}>
        <button type="button" style={outlineButtonStyle} disabled={busy} onClick={() => void save()}>Save seller details</button>
        <span role="status" style={status && !status.ok ? errorStyle : muted}>{status?.text ?? ''}</span>
      </div>
    </details>
  )
}

function InvoicesPage() {
  const params = useSearchParams()
  const [invoices, setInvoices] = useState<InvoiceRow[]>([])
  const [settings, setSettings] = useState<InvoiceSettings | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)

  const [lines, setLines] = useState<DraftLine[]>([])
  const [currency, setCurrency] = useState<InvoiceCurrency>('eur')
  const [paymentStatus, setPaymentStatus] = useState<'paid' | 'unpaid'>('paid')
  const [issueDate, setIssueDate] = useState(todayIso)
  const [supplyDate, setSupplyDate] = useState(todayIso)
  const [buyerName, setBuyerName] = useState('')
  const [buyerAddress, setBuyerAddress] = useState('')
  const [buyerCompanyId, setBuyerCompanyId] = useState('')
  const [buyerVatId, setBuyerVatId] = useState('')
  const [buyerEmail, setBuyerEmail] = useState('')
  const [note, setNote] = useState('')
  const [defaultVat, setDefaultVat] = useState('0')

  const [search, setSearch] = useState('')
  const [found, setFound] = useState<PickBooking[]>([])
  const [searching, setSearching] = useState(false)
  const [busy, setBusy] = useState(false)
  const [formStatus, setFormStatus] = useState<{ ok: boolean; text: string } | null>(null)
  const [rowStatus, setRowStatus] = useState<Record<string, string>>({})
  const keySeq = useRef(0)
  const prefilled = useRef(false)

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/admin/invoices')
      if (!res.ok) throw new Error('load')
      const data = (await res.json()) as { invoices: InvoiceRow[]; settings: InvoiceSettings }
      setInvoices(data.invoices)
      setSettings(data.settings)
      setLoadError(null)
    } catch {
      setLoadError('The invoices could not be loaded. Reload the page.')
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const addBooking = useCallback(
    (b: PickBooking) => {
      const amount = bookingAmount(b)
      setLines((current) => {
        if (current.some((l) => l.bookingId === b.id) || current.length >= INVOICE_MAX_LINES) return current
        if (current.length === 0) {
          setCurrency(amount.currency)
          setSupplyDate(b.pickup_date)
          setBuyerName((v) => v || [b.client_first_name, b.client_last_name].filter(Boolean).join(' '))
          setBuyerEmail((v) => v || (b.client_email ?? ''))
        } else {
          setSupplyDate((v) => (b.pickup_date > v ? b.pickup_date : v))
        }
        keySeq.current += 1
        return [
          ...current,
          { key: `l${keySeq.current}`, bookingId: b.id, reference: b.booking_reference, description: bookingDescription(b), amount: minorToAmountText(amount.minor), vat: defaultVat },
        ]
      })
    },
    [defaultVat],
  )

  const runSearch = useCallback(async (term: string): Promise<PickBooking[]> => {
    const res = await fetch(`/api/admin/bookings?search=${encodeURIComponent(term)}&limit=20&horizon=all&test=hide`)
    if (!res.ok) return []
    const data = (await res.json()) as { bookings?: PickBooking[] }
    return data.bookings ?? []
  }, [])

  // "Issue invoice" on a booking opens this page with ?booking=<reference>: that booking becomes the first line.
  useEffect(() => {
    const reference = params.get('booking')
    if (!reference || prefilled.current) return
    prefilled.current = true
    void runSearch(reference).then((rows) => {
      const match = rows.find((r) => r.booking_reference === reference)
      if (match) addBooking(match)
    })
  }, [params, runSearch, addBooking])

  useEffect(() => {
    const term = search.trim()
    if (term.length < 2) {
      setFound([])
      return
    }
    setSearching(true)
    const timer = setTimeout(() => {
      void runSearch(term).then((rows) => {
        setFound(rows)
        setSearching(false)
      })
    }, 300)
    return () => clearTimeout(timer)
  }, [search, runSearch])

  const parsed = useMemo(
    () =>
      lines.map((l) => {
        const totalMinor = parseAmountToMinor(l.amount)
        const vatRate = l.vat.trim() === '' ? NaN : Number(l.vat.replace(',', '.'))
        return { line: l, totalMinor, vatRate, ok: totalMinor !== null && isValidVatRate(vatRate) && l.description.trim().length > 0 }
      }),
    [lines],
  )
  const allOk = parsed.length > 0 && parsed.every((p) => p.ok)
  const totals = useMemo(
    () => (allOk ? invoiceTotals(parsed.map((p) => ({ description: p.line.description, totalMinor: p.totalMinor as number, vatRate: p.vatRate }))) : null),
    [allOk, parsed],
  )
  const canIssue = allOk && totals !== null && totals.totalMinor > 0 && buyerName.trim().length > 0 && isIsoDate(issueDate) && isIsoDate(supplyDate)
  const dueDate = paymentStatus === 'paid' ? issueDate : addDays(isIsoDate(issueDate) ? issueDate : todayIso(), settings?.dueDays ?? 14)

  const patchLine = (key: string, change: Partial<DraftLine>) => setLines((current) => current.map((l) => (l.key === key ? { ...l, ...change } : l)))

  async function issue() {
    if (!canIssue || busy) return
    setBusy(true)
    setFormStatus(null)
    try {
      const res = await fetch('/api/admin/invoices', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          currency,
          paymentStatus,
          issueDate,
          supplyDate,
          dueDate,
          buyerName: buyerName.trim(),
          buyerAddress: buyerAddress.trim(),
          buyerCompanyId: buyerCompanyId.trim(),
          buyerVatId: buyerVatId.trim(),
          buyerEmail: buyerEmail.trim(),
          note: note.trim(),
          lines: parsed.map((p) => ({ description: p.line.description.trim(), totalMinor: p.totalMinor, vatRate: p.vatRate, bookingId: p.line.bookingId })),
        }),
      })
      const data = (await res.json().catch(() => null)) as { number?: string; error?: string } | null
      if (!res.ok || !data?.number) {
        const reason =
          data?.error === 'seller_incomplete'
            ? 'Fill in the seller details below first.'
            : data?.error === 'Invalid payload'
              ? 'Check the fields: an email, a date or an amount is not valid.'
              : 'Nothing was issued. Try again.'
        setFormStatus({ ok: false, text: reason })
        return
      }
      setFormStatus({ ok: true, text: `Invoice ${data.number} issued. Download it or send it from the list below.` })
      setLines([])
      setNote('')
      await load()
    } catch {
      setFormStatus({ ok: false, text: 'Nothing was issued. Try again.' })
    } finally {
      setBusy(false)
    }
  }

  async function send(invoice: InvoiceRow) {
    if (!invoice.buyerEmail) return
    if (!window.confirm(`Send invoice ${invoice.number} to ${invoice.buyerEmail}?`)) return
    setRowStatus((s) => ({ ...s, [invoice.id]: 'Sending...' }))
    try {
      const res = await fetch(`/api/admin/invoices/${invoice.id}/send`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })
      setRowStatus((s) => ({ ...s, [invoice.id]: res.ok ? 'Sent.' : 'Not sent. Try again.' }))
      if (res.ok) await load()
    } catch {
      setRowStatus((s) => ({ ...s, [invoice.id]: 'Not sent. Try again.' }))
    }
  }

  return (
    <div style={{ maxWidth: 1100, fontFamily: 'var(--font-montserrat)', color: 'var(--admin-text)' }}>
      <h1 style={{ margin: '0 0 8px', fontSize: 'var(--admin-fs-title, 24px)', fontWeight: 500 }}>Invoices</h1>
      <p style={{ ...muted, margin: '0 0 24px' }}>
        One invoice for one or several bookings. The amount of a line is what the client pays; the VAT of the rate you choose is taken out of it. Rate 0 = no VAT on that line.
      </p>
      {loadError ? <p style={errorStyle}>{loadError}</p> : null}

      <section style={card}>
        <h2 style={h2}>New invoice</h2>

        <Field label="Add a booking (reference, name or email)">
          <input style={input} value={search} onChange={(e) => setSearch(e.target.value)} placeholder="PRG-..." />
        </Field>
        {searching ? <p style={muted}>Searching...</p> : null}
        {found.length > 0 ? (
          <ul style={{ listStyle: 'none', margin: '8px 0 0', padding: 0, border: '1px solid var(--admin-border)', borderRadius: 'var(--admin-radius-md)' }}>
            {found.map((b) => {
              const amount = bookingAmount(b)
              const added = lines.some((l) => l.bookingId === b.id)
              return (
                <li key={b.id} style={{ display: 'flex', gap: 12, alignItems: 'center', justifyContent: 'space-between', padding: '8px 12px', borderBottom: '1px solid var(--admin-border)', flexWrap: 'wrap' }}>
                  <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
                    {b.booking_reference} · {b.pickup_date} · {[b.client_first_name, b.client_last_name].filter(Boolean).join(' ')} · {formatMinor(amount.minor, amount.currency)}
                    {b.invoice_number ? <span style={muted}> · already on {b.invoice_number}</span> : null}
                  </span>
                  <button type="button" style={outlineButtonStyle} disabled={added} onClick={() => addBooking(b)}>{added ? 'Added' : 'Add'}</button>
                </li>
              )
            })}
          </ul>
        ) : null}

        <div style={{ marginTop: 24, display: 'flex', flexDirection: 'column', gap: 12 }}>
          {lines.length === 0 ? <p style={muted}>No lines yet. Add a booking above, or add an empty line.</p> : null}
          {parsed.map(({ line, ok }) => (
            <div key={line.key} style={{ border: `1px solid ${ok ? 'var(--admin-border)' : 'var(--status-danger-border)'}`, borderRadius: 'var(--admin-radius-md)', padding: 12, display: 'grid', gridTemplateColumns: 'minmax(220px, 1fr) 140px 110px auto', gap: 12, alignItems: 'end' }}>
              <Field label={line.reference ? `Description · ${line.reference}` : 'Description'}>
                <textarea style={{ ...input, minHeight: 66 }} value={line.description} maxLength={500} onChange={(e) => patchLine(line.key, { description: e.target.value })} />
              </Field>
              <Field label={`Amount, ${currency.toUpperCase()}`}>
                <input style={input} inputMode="decimal" value={line.amount} onChange={(e) => patchLine(line.key, { amount: e.target.value })} />
              </Field>
              <Field label="VAT %">
                <input style={input} inputMode="decimal" value={line.vat} onChange={(e) => patchLine(line.key, { vat: e.target.value })} />
              </Field>
              <button type="button" style={outlineButtonStyle} onClick={() => setLines((current) => current.filter((l) => l.key !== line.key))}>Remove</button>
            </div>
          ))}
          <div style={{ display: 'flex', gap: 12, alignItems: 'end', flexWrap: 'wrap' }}>
            <button
              type="button"
              style={outlineButtonStyle}
              disabled={lines.length >= INVOICE_MAX_LINES}
              onClick={() => {
                keySeq.current += 1
                setLines((current) => [...current, { key: `l${keySeq.current}`, bookingId: null, reference: null, description: '', amount: '', vat: defaultVat }])
              }}
            >
              Add an empty line
            </button>
            <div style={{ width: 160 }}>
              <Field label="VAT % for new lines">
                <input style={input} inputMode="decimal" value={defaultVat} onChange={(e) => setDefaultVat(e.target.value)} />
              </Field>
            </div>
            <button type="button" style={outlineButtonStyle} disabled={lines.length === 0} onClick={() => setLines((current) => current.map((l) => ({ ...l, vat: defaultVat })))}>
              Set this VAT on every line
            </button>
          </div>
        </div>

        <div style={{ ...grid, marginTop: 24 }}>
          <Field label="Currency">
            <select style={input} value={currency} onChange={(e) => setCurrency(e.target.value === 'czk' ? 'czk' : 'eur')}>
              <option value="eur">EUR</option>
              <option value="czk">CZK</option>
            </select>
          </Field>
          <Field label="Payment">
            <select style={input} value={paymentStatus} onChange={(e) => setPaymentStatus(e.target.value === 'unpaid' ? 'unpaid' : 'paid')}>
              <option value="paid">Already paid</option>
              <option value="unpaid">To be paid by bank transfer</option>
            </select>
          </Field>
          <Field label="Issue date"><input style={input} type="date" value={issueDate} onChange={(e) => setIssueDate(e.target.value)} /></Field>
          <Field label="Date of supply"><input style={input} type="date" value={supplyDate} onChange={(e) => setSupplyDate(e.target.value)} /></Field>
        </div>

        <div style={{ ...grid, marginTop: 16 }}>
          <Field label="Bill to: name or company"><input style={input} value={buyerName} maxLength={200} onChange={(e) => setBuyerName(e.target.value)} /></Field>
          <Field label="Company ID (optional)"><input style={input} value={buyerCompanyId} maxLength={40} onChange={(e) => setBuyerCompanyId(e.target.value)} /></Field>
          <Field label="VAT ID (optional)"><input style={input} value={buyerVatId} maxLength={40} onChange={(e) => setBuyerVatId(e.target.value)} /></Field>
          <Field label="Email for the invoice"><input style={input} type="email" value={buyerEmail} maxLength={200} onChange={(e) => setBuyerEmail(e.target.value)} /></Field>
        </div>
        <div style={{ ...grid, marginTop: 16 }}>
          <Field label="Billing address (one line per row)"><textarea style={{ ...input, minHeight: 88 }} value={buyerAddress} maxLength={400} onChange={(e) => setBuyerAddress(e.target.value)} /></Field>
          <Field label="Note on the invoice (optional)"><textarea style={{ ...input, minHeight: 88 }} value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} /></Field>
        </div>

        <div style={{ marginTop: 24, padding: 16, background: 'var(--admin-hover)', border: '1px solid var(--admin-border-strong)', borderRadius: 'var(--admin-radius-md)' }}>
          {totals ? (
            <>
              {totals.groups.map((g) => (
                <div key={g.vatRate} style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>
                  <span>VAT {formatVatRate(g.vatRate)}: net {formatMinor(g.baseMinor, currency)}, VAT {formatMinor(g.vatMinor, currency)}</span>
                  <span>{formatMinor(g.totalMinor, currency)}</span>
                </div>
              ))}
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, marginTop: 8, fontWeight: 600 }}>
                <span>Total {paymentStatus === 'paid' ? 'paid' : `due by ${longDate(dueDate)}`}</span>
                <span>{formatMinor(totals.totalMinor, currency)}</span>
              </div>
            </>
          ) : (
            <span style={muted}>The totals appear when every line has a description, an amount and a VAT rate.</span>
          )}
        </div>

        <div style={{ display: 'flex', gap: 12, alignItems: 'center', marginTop: 16, flexWrap: 'wrap' }}>
          <button type="button" style={{ ...primary, opacity: canIssue && !busy ? 1 : 0.5 }} disabled={!canIssue || busy} onClick={() => void issue()}>
            {busy ? 'Issuing...' : 'Issue invoice'}
          </button>
          <span role="status" style={formStatus && !formStatus.ok ? errorStyle : muted}>
            {formStatus?.text ?? 'An issued invoice gets the next number and cannot be changed.'}
          </span>
        </div>
      </section>

      <section style={card}>
        <h2 style={h2}>Issued invoices</h2>
        {invoices.length === 0 ? (
          <p style={muted}>No invoice has been issued yet.</p>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 'var(--admin-fs-body)' }}>
              <thead>
                <tr style={{ textAlign: 'left', color: 'var(--admin-text-muted)' }}>
                  <th style={{ padding: '8px 12px 8px 0' }}>Number</th>
                  <th style={{ padding: '8px 12px 8px 0' }}>Issued</th>
                  <th style={{ padding: '8px 12px 8px 0' }}>Bill to</th>
                  <th style={{ padding: '8px 12px 8px 0' }}>Bookings</th>
                  <th style={{ padding: '8px 12px 8px 0', textAlign: 'right' }}>Total</th>
                  <th style={{ padding: '8px 0' }}>Status</th>
                  <th style={{ padding: '8px 0' }} />
                </tr>
              </thead>
              <tbody>
                {invoices.map((inv) => (
                  <tr key={inv.id} style={{ borderTop: '1px solid var(--admin-border)' }}>
                    <td style={{ padding: '12px 12px 12px 0', fontWeight: 600, whiteSpace: 'nowrap' }}>{inv.number}</td>
                    <td style={{ padding: '12px 12px 12px 0', whiteSpace: 'nowrap' }}>{inv.issueDate}</td>
                    <td style={{ padding: '12px 12px 12px 0', overflowWrap: 'anywhere' }}>{inv.buyerName}</td>
                    <td style={{ padding: '12px 12px 12px 0', overflowWrap: 'anywhere' }}>{inv.lines.map((l) => l.bookingReference).filter(Boolean).join(', ') || `${inv.lines.length} line(s)`}</td>
                    <td style={{ padding: '12px 12px 12px 0', textAlign: 'right', whiteSpace: 'nowrap' }}>{formatMinor(inv.totalMinor, inv.currency)}</td>
                    <td style={{ padding: '12px 12px 12px 0' }}>
                      {inv.paymentStatus === 'paid' ? 'Paid' : `Due ${inv.dueDate}`}
                      {inv.sentAt ? <div style={muted}>Sent to {inv.sentTo}</div> : null}
                    </td>
                    <td style={{ padding: '12px 0', whiteSpace: 'nowrap' }}>
                      <a href={`/api/admin/invoices/${inv.id}/pdf`} style={{ ...outlineButtonStyle, display: 'inline-flex', alignItems: 'center', textDecoration: 'none', marginRight: 8 }}>PDF</a>
                      <button type="button" style={outlineButtonStyle} disabled={!inv.buyerEmail} title={inv.buyerEmail ? '' : 'This invoice has no email'} onClick={() => void send(inv)}>
                        {inv.sentAt ? 'Send again' : 'Send'}
                      </button>
                      {rowStatus[inv.id] ? <div style={muted}>{rowStatus[inv.id]}</div> : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {settings ? <SettingsCard settings={settings} onSaved={setSettings} /> : null}
    </div>
  )
}

export default function Page() {
  return (
    <Suspense fallback={null}>
      <InvoicesPage />
    </Suspense>
  )
}
