// Phase 98 (plan 98-06; D-01, D-03): validation of the admin Fleet section. Client-safe: zod and lib/fleet.ts only.
// Text is cleaned (control characters out, whitespace collapsed, cut to the limit) and the plate is normalised before the
// refine, so what passes here is exactly what migration 113 accepts (plate format check, normalised unique index).

import { z } from 'zod'
import { VEHICLE_CLASSES, cleanVehicleText, isValidPlate, normalizePlate } from '@/lib/fleet'

export const FLEET_LIMITS = { make: 50, model: 50, color: 30, driverIds: 50 } as const
export const FLEET_YEAR_MIN = 1990

// A raw string longer than this is refused before it is cleaned, so a megabyte of text never reaches the cleaner.
const RAW_TEXT_MAX = 200

const text = (max: number) =>
  z
    .string()
    .max(RAW_TEXT_MAX)
    .transform((s) => cleanVehicleText(s, max))
    .pipe(z.string().min(1))

const plate = z
  .string()
  .max(RAW_TEXT_MAX)
  .transform(normalizePlate)
  .refine(isValidPlate, { message: 'Use letters, digits, spaces and hyphens, up to 16 characters.' })

function yearSchema() {
  return z
    .number()
    .int()
    .min(FLEET_YEAR_MIN)
    .max(new Date().getUTCFullYear() + 1)
    .nullable()
}

const driverIds = z.array(z.string().uuid()).max(FLEET_LIMITS.driverIds)

/** POST /api/admin/fleet. */
export const fleetVehicleCreateSchema = z
  .object({
    make: text(FLEET_LIMITS.make),
    model: text(FLEET_LIMITS.model),
    color: text(FLEET_LIMITS.color),
    plate,
    year: yearSchema().optional(),
    vehicle_class: z.enum(VEHICLE_CLASSES),
    default_driver_ids: driverIds.optional(),
  })
  .strict()

const EDIT_KEYS = ['make', 'model', 'color', 'plate', 'year', 'vehicle_class', 'default_driver_ids', 'active'] as const

/**
 * PATCH /api/admin/fleet/[id]: every field optional, at least one edit key. `active: false` is a destructive step and
 * needs `confirm: true`; it is never combined with another edit, so the release is the only thing that request does.
 */
export const fleetVehiclePatchSchema = z
  .object({
    make: text(FLEET_LIMITS.make).optional(),
    model: text(FLEET_LIMITS.model).optional(),
    color: text(FLEET_LIMITS.color).optional(),
    plate: plate.optional(),
    year: yearSchema().optional(),
    vehicle_class: z.enum(VEHICLE_CLASSES).optional(),
    default_driver_ids: driverIds.optional(),
    active: z.boolean().optional(),
    confirm: z.literal(true).optional(),
  })
  .strict()
  .superRefine((v, ctx) => {
    const present = EDIT_KEYS.filter((k) => v[k] !== undefined)
    if (present.length === 0) {
      ctx.addIssue({ code: 'custom', message: 'Nothing to change' })
      return
    }
    if (v.active === false && present.length > 1) {
      ctx.addIssue({ code: 'custom', path: ['active'], message: 'Switching a vehicle off is a request of its own' })
    }
  })

export type FleetVehicleCreateInput = z.infer<typeof fleetVehicleCreateSchema>
export type FleetVehiclePatchInput = z.infer<typeof fleetVehiclePatchSchema>
