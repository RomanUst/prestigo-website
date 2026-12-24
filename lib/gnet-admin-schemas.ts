// Shared validation for the admin "GNet" section (partner accounts and the GNet type -> class map).
// Client-safe: imports zod only, so the admin forms can reuse the limits and the same schemas.
// Limits mirror the CHECK constraints of migration 104 (gnet_partners, gnet_vehicle_types).

import { z } from 'zod'

/** One line only: no CR or LF anywhere (values are later reused in the operator email). */
export const NO_CRLF = /^[^\r\n]*$/

/** A GNet vehicle type as GNet sends it: capital letters, digits, underscore. */
export const GNET_TYPE_RE = /^[A-Z0-9_]{1,50}$/

/** Must equal the keys of VEHICLE_CLASS_LABELS (lib/panel-dto.ts) and the DB CHECK. */
export const GNET_VEHICLE_CLASSES = ['business', 'first_class', 'business_van'] as const

export const PARTNER_LIMITS = {
  accountNumber: 100,
  name: 200,
  contactName: 200,
  contactEmail: 200,
  contactPhone: 50,
  note: 1000,
} as const

export const MAPPING_NOTE_MAX = 200

export type GnetVehicleClass = (typeof GNET_VEHICLE_CLASSES)[number]

export interface GnetPartnerRow {
  id: string
  account_number: string | null
  name: string
  contact_name: string | null
  contact_email: string | null
  contact_phone: string | null
  note: string | null
  review_state: 'to_review' | 'reviewed'
  source: 'auto' | 'admin' | 'migration'
  /** Test sender (Phase 100, D-03). Read only here: it is set through the partner's own test route. */
  is_test?: boolean
  created_at: string
  updated_at: string
}

export interface GnetVehicleTypeRow {
  gnet_type: string
  vehicle_class: GnetVehicleClass
  is_exact: boolean
  note: string | null
  created_at: string
  updated_at: string
}

// An empty (or whitespace-only) optional field means "no value": store NULL, never ''.
const emptyToNull = (v: unknown) => (typeof v === 'string' && v.trim() === '' ? null : v)

const oneLine = (max: number) => z.string().trim().max(max).regex(NO_CRLF)
const optionalLine = (max: number) => z.preprocess(emptyToNull, oneLine(max).nullable().optional())
const optionalEmail = z.preprocess(
  emptyToNull,
  z.string().trim().max(PARTNER_LIMITS.contactEmail).regex(NO_CRLF).email().nullable().optional(),
)
// The note may span several lines (free text for the office); only its length is capped.
const optionalNote = (max: number) => z.preprocess(emptyToNull, z.string().trim().max(max).nullable().optional())

export const partnerCreateSchema = z
  .object({
    account_number: z.string().trim().min(1).max(PARTNER_LIMITS.accountNumber).regex(NO_CRLF),
    name: z.string().trim().min(1).max(PARTNER_LIMITS.name).regex(NO_CRLF),
    contact_name: optionalLine(PARTNER_LIMITS.contactName),
    contact_email: optionalEmail,
    contact_phone: optionalLine(PARTNER_LIMITS.contactPhone),
    note: optionalNote(PARTNER_LIMITS.note),
  })
  .strict()

// account_number, source and the service record stay out of reach (immutable after create);
// review_state can only move forward to 'reviewed'.
export const partnerPatchSchema = z
  .object({
    name: z.string().trim().min(1).max(PARTNER_LIMITS.name).regex(NO_CRLF).optional(),
    contact_name: optionalLine(PARTNER_LIMITS.contactName),
    contact_email: optionalEmail,
    contact_phone: optionalLine(PARTNER_LIMITS.contactPhone),
    note: optionalNote(PARTNER_LIMITS.note),
    review_state: z.literal('reviewed').optional(),
  })
  .strict()
  .refine((o) => Object.keys(o).length > 0, { message: 'At least one field is required' })

// The Test sender switch (Phase 100, D-03) has its own route and body. It is never part of partnerPatchSchema.
export const partnerTestSwitchSchema = z.object({ is_test: z.boolean() }).strict()
// WR-02: the same route gives a wrongly marked sender its reservations back as real. Only `true` means anything, and
// the operator sends the partner's account number with it: the route compares it with the stored one. A body without
// it reads as '', which matches no partner.
export const partnerTestRestoreSchema = z
  .object({
    restore: z.literal(true),
    accountNumber: z.string().trim().max(PARTNER_LIMITS.accountNumber).default(''),
  })
  .strict()
// Both bodies are strict, so a body with the keys of both is neither.
export const partnerTestActionSchema = z.union([partnerTestSwitchSchema, partnerTestRestoreSchema])

const previewText = z.string().catch('')
const previewCount = z.number().int().nonnegative().catch(0)
const previewFlag = z.boolean().catch(false)
const previewTrip = z
  .object({ reference: previewText, status: previewText, pickup_date: previewText })
  .catch({ reference: '', status: '', pickup_date: '' })

/** The 'ok' answer of public.gnet_partner_test_preview (migration 121). Unknown keys are dropped. */
export const partnerTestPreviewSchema = z.object({
  is_service_record: previewFlag,
  is_test: previewFlag,
  reservations_total: previewCount,
  reservations_to_mark: previewCount,
  with_real_driver_count: previewCount,
  with_real_driver: z.array(previewTrip).catch([]),
  reservations_to_restore: previewCount,
  with_test_driver_count: previewCount,
})

/** What GET /api/admin/gnet/partners/[id]/test answers. */
export interface GnetPartnerTestPreview {
  isServiceRecord: boolean
  isTest: boolean
  reservationsTotal: number
  reservationsToMark: number
  withRealDriverCount: number
  withRealDriver: Array<{ reference: string; status: string; pickupDate: string }>
  /** How many reservations a restore would give back as real. */
  reservationsToRestore: number
  /** How many of those have a test driver assigned; a restore is refused while this is above 0. */
  withTestDriverCount: number
}

export const vehicleTypeCreateSchema = z
  .object({
    gnet_type: z.string().regex(GNET_TYPE_RE),
    vehicle_class: z.enum(GNET_VEHICLE_CLASSES),
    is_exact: z.boolean(),
    note: optionalLine(MAPPING_NOTE_MAX),
  })
  .strict()

// gnet_type is the primary key: not editable.
export const vehicleTypePatchSchema = z
  .object({
    vehicle_class: z.enum(GNET_VEHICLE_CLASSES).optional(),
    is_exact: z.boolean().optional(),
    note: optionalLine(MAPPING_NOTE_MAX),
  })
  .strict()
  .refine((o) => Object.keys(o).length > 0, { message: 'At least one field is required' })
