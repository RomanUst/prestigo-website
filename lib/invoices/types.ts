import type { InvoiceCurrency } from '@/lib/invoices/calc'

/** The seller block as printed. Frozen on each invoice at the moment it is issued. */
export interface InvoiceSeller {
  name: string
  address: string
  companyId: string
  vatId: string
  bankName: string
  bankAccount: string
  iban: string
  swift: string
  footerNote: string
}

export interface InvoiceSettings extends InvoiceSeller {
  dueDays: number
}

export interface InvoiceLineRow {
  position: number
  description: string
  bookingReference: string | null
  totalMinor: number
  vatRate: number
  baseMinor: number
  vatMinor: number
}

export interface InvoiceRow {
  id: string
  number: string
  issueDate: string
  supplyDate: string
  dueDate: string
  currency: InvoiceCurrency
  paymentStatus: 'paid' | 'unpaid'
  seller: InvoiceSeller
  buyerName: string
  buyerAddress: string
  buyerCompanyId: string
  buyerVatId: string
  buyerEmail: string
  note: string
  totalMinor: number
  baseMinor: number
  vatMinor: number
  sentAt: string | null
  sentTo: string | null
  createdAt: string
  lines: InvoiceLineRow[]
}
