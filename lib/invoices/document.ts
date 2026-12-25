// The invoice as a document (Backlog 999.13). One self-contained English HTML page for A4: embedded fonts, inline CSS,
// no script, no link, no image, no external address, because the PDF engine (lib/quotes/pdf.ts) blocks every request.
// Everything printed comes from the frozen invoice row; every value is HTML-escaped. Server only (reads the font files).

import { escapeHtml } from '@/lib/email'
import { formatMinor } from '@/lib/payments/money'
import { fontFaceCss, fontStacks } from '@/lib/quotes/pdf-fonts'
import { formatVatRate, invoiceTotals } from '@/lib/invoices/calc'
import type { InvoiceRow } from '@/lib/invoices/types'

const esc = (value: string) => escapeHtml(value)
const multiline = (value: string) => esc(value).replace(/\r?\n/g, '<br>')

function longDate(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
}

function css(): string {
  const stacks = fontStacks('en')
  return `${fontFaceCss('en')}
@page { size: A4; margin: 16mm 16mm 18mm; }
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; }
body { font-family: ${stacks.body}; font-size: 10pt; line-height: 1.5; color: #16202A; background: #FFFFFF; }
/* On a screen (a preview) the page keeps the same margins the printed A4 gets from @page. */
@media screen { body { max-width: 210mm; margin: 0 auto; padding: 16mm 16mm 18mm; } }
p { margin: 0; }
.top { display: table; width: 100%; }
.top > div { display: table-cell; vertical-align: top; }
.brand { font-family: ${stacks.heading}; font-size: 22pt; letter-spacing: .34em; color: #16202A; }
.title { text-align: right; }
.title h1 { font-family: ${stacks.body}; font-size: 20pt; font-weight: 500; margin: 0; letter-spacing: .02em; }
.title .number { font-size: 12pt; font-weight: 600; margin-top: 1mm; }
.rule { height: 0.3mm; background: #D6CAB4; margin: 6mm 0 7mm; }
.label { font-size: 7pt; letter-spacing: .22em; text-transform: uppercase; color: #6F5224; margin-bottom: 1.5mm; }
.parties { display: table; width: 100%; table-layout: fixed; }
.parties > div { display: table-cell; vertical-align: top; width: 50%; padding-right: 6mm; }
.parties .name { font-weight: 600; font-size: 11pt; }
.muted { color: #4F5B64; }
.dates { margin-top: 7mm; background: #F7F4EF; border: 0.3mm solid #D6CAB4; border-radius: 2mm; padding: 5mm 6mm; }
.dates table { width: 100%; border-collapse: collapse; table-layout: fixed; }
.dates td { vertical-align: top; padding: 0 3mm 0 0; }
.dates .value { font-weight: 600; }
table.lines { width: 100%; border-collapse: collapse; margin-top: 7mm; table-layout: fixed; }
table.lines col.c-rate { width: 15mm; }
table.lines col.c-net { width: 21mm; }
table.lines col.c-vat { width: 18mm; }
table.lines col.c-total { width: 23mm; }
table.lines th { font-size: 7pt; letter-spacing: .18em; text-transform: uppercase; color: #4F5B64; font-weight: 400; text-align: left; padding: 0 0 2.5mm; border-bottom: 0.3mm solid #16202A; }
table.lines td { padding: 3mm 0; border-bottom: 0.3mm solid #D6CAB4; vertical-align: top; }
table.lines .num { text-align: right; white-space: nowrap; padding-left: 3mm; }
table.lines td.desc { padding-right: 4mm; }
table.lines .desc { overflow-wrap: anywhere; }
table.lines tr { break-inside: avoid; page-break-inside: avoid; }
.totals { margin-top: 7mm; display: table; width: 100%; break-inside: avoid; page-break-inside: avoid; }
.totals > div { display: table-cell; vertical-align: top; }
.totals .left { width: 50%; padding-right: 10mm; }
.totals table { width: 100%; border-collapse: collapse; }
.totals td { padding: 1.6mm 0; }
.totals td.num { text-align: right; white-space: nowrap; }
.totals .grand td { border-top: 0.3mm solid #16202A; padding-top: 3mm; font-size: 13pt; font-weight: 600; }
.totals .grand-gap td { padding: 0; height: 1.5mm; }
.badge { display: inline-block; border: 0.3mm solid #16202A; border-radius: 1.5mm; padding: 1mm 3mm; font-size: 8pt; letter-spacing: .16em; text-transform: uppercase; font-weight: 600; }
.block { margin-top: 5mm; }
.note { margin-top: 7mm; overflow-wrap: anywhere; }
footer { margin-top: 9mm; padding-top: 3.5mm; break-inside: avoid; page-break-inside: avoid; border-top: 0.3mm solid #D6CAB4; font-size: 8pt; color: #4F5B64; }`
}

export function renderInvoiceDocumentHtml(invoice: InvoiceRow): string {
  const money = (minor: number) => esc(formatMinor(minor, invoice.currency))
  const seller = invoice.seller
  const totals = invoiceTotals(
    invoice.lines.map((l) => ({ description: l.description, totalMinor: l.totalMinor, vatRate: l.vatRate })),
  )
  const anyVat = invoice.vatMinor > 0
  const sellerIds = [
    seller.companyId ? `Company ID: ${esc(seller.companyId)}` : '',
    seller.vatId ? `VAT ID: ${esc(seller.vatId)}` : '',
  ].filter(Boolean)
  const buyerIds = [
    invoice.buyerCompanyId ? `Company ID: ${esc(invoice.buyerCompanyId)}` : '',
    invoice.buyerVatId ? `VAT ID: ${esc(invoice.buyerVatId)}` : '',
  ].filter(Boolean)
  const bank = [
    seller.bankName ? `Bank: ${esc(seller.bankName)}` : '',
    seller.bankAccount ? `Account: ${esc(seller.bankAccount)}` : '',
    seller.iban ? `IBAN: ${esc(seller.iban)}` : '',
    seller.swift ? `SWIFT / BIC: ${esc(seller.swift)}` : '',
  ].filter(Boolean)
  const lineRows = invoice.lines
    .slice()
    .sort((a, b) => a.position - b.position)
    .map(
      (l) => `<tr>
<td class="desc">${multiline(l.description)}</td>
<td class="num">${esc(formatVatRate(l.vatRate))}</td>
<td class="num">${money(l.baseMinor)}</td>
<td class="num">${money(l.vatMinor)}</td>
<td class="num">${money(l.totalMinor)}</td>
</tr>`,
    )
    .join('\n')
  const groupRows = anyVat
    ? totals.groups
        .map(
          (g) => `<tr><td>Net at ${esc(formatVatRate(g.vatRate))}</td><td class="num">${money(g.baseMinor)}</td></tr>
<tr><td>VAT ${esc(formatVatRate(g.vatRate))}</td><td class="num">${money(g.vatMinor)}</td></tr>`,
        )
        .join('\n')
    : `<tr><td>Net</td><td class="num">${money(invoice.baseMinor)}</td></tr>
<tr><td>VAT</td><td class="num">${money(0)}</td></tr>`
  const paid = invoice.paymentStatus === 'paid'

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>${esc(`Invoice ${invoice.number}`)}</title>
<style>
${css()}
</style>
</head>
<body>
<div class="top">
<div><p class="brand">PRESTIGO</p></div>
<div class="title"><h1>Invoice</h1><p class="number">${esc(invoice.number)}</p></div>
</div>
<div class="rule"></div>
<div class="parties">
<div>
<p class="label">Seller</p>
<p class="name">${esc(seller.name)}</p>
<p>${multiline(seller.address)}</p>
${sellerIds.map((line) => `<p class="muted">${line}</p>`).join('\n')}
</div>
<div>
<p class="label">Bill to</p>
<p class="name">${esc(invoice.buyerName)}</p>
${invoice.buyerAddress ? `<p>${multiline(invoice.buyerAddress)}</p>` : ''}
${buyerIds.map((line) => `<p class="muted">${line}</p>`).join('\n')}
</div>
</div>
<div class="dates">
<table><tr>
<td><p class="label">Issue date</p><p class="value">${esc(longDate(invoice.issueDate))}</p></td>
<td><p class="label">Date of supply</p><p class="value">${esc(longDate(invoice.supplyDate))}</p></td>
<td><p class="label">Due date</p><p class="value">${esc(longDate(invoice.dueDate))}</p></td>
<td><p class="label">Status</p><p class="value">${paid ? 'Paid' : 'Payment due'}</p></td>
</tr></table>
</div>
<table class="lines">
<colgroup><col><col class="c-rate"><col class="c-net"><col class="c-vat"><col class="c-total"></colgroup>
<thead><tr><th>Description</th><th class="num">VAT rate</th><th class="num">Net</th><th class="num">VAT</th><th class="num">Total</th></tr></thead>
<tbody>
${lineRows}
</tbody>
</table>
<div class="totals">
<div class="left">
${paid ? '<p><span class="badge">Paid</span></p><p class="muted block">This invoice is already paid. No payment is due.</p>' : `<p class="label">Payment</p>${bank.length > 0 ? bank.map((line) => `<p>${line}</p>`).join('\n') : ''}<p class="muted">Reference: ${esc(invoice.number)}</p>`}
</div>
<div>
<table>
${groupRows}
<tr class="grand-gap"><td colspan="2"></td></tr>
<tr class="grand"><td>Total ${paid ? 'paid' : 'due'}</td><td class="num">${money(invoice.totalMinor)}</td></tr>
</table>
</div>
</div>
${invoice.note ? `<div class="note"><p class="label">Note</p><p>${multiline(invoice.note)}</p></div>` : ''}
<footer>
<p>${esc(seller.name)}${seller.companyId ? ` · Company ID ${esc(seller.companyId)}` : ''}${seller.vatId ? ` · VAT ID ${esc(seller.vatId)}` : ''} · rideprestigo.com · info@rideprestigo.com</p>
${seller.footerNote ? `<p>${multiline(seller.footerNote)}</p>` : ''}
</footer>
</body>
</html>`
}
