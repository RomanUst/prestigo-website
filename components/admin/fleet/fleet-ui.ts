import type { CSSProperties } from 'react'
import type { FleetVehicleRow } from '@/lib/fleet'

// Phase 98 plan 98-10 (S1 to S3): the row shape the Fleet API returns and the style recipes the three fleet components
// share. Theme tokens only (admin-no-hardcoded-colors guard). Admin copy is English literals.

export type FleetDefaultFor = { id: string; name: string }

/** One row of GET /api/admin/fleet. */
export type FleetRow = FleetVehicleRow & {
  defaultFor: FleetDefaultFor[]
  futureTripCount: number
}

/** The driver fields the fleet form needs (GET /api/admin/drivers returns the whole row). */
export type FleetDriver = {
  id: string
  name: string
  default_vehicle_id?: string | null
}

export const bodyText: CSSProperties = {
  fontFamily: 'var(--font-montserrat)',
  fontSize: 'var(--admin-fs-body)',
  fontWeight: 400,
  lineHeight: 1.5,
}

export const helperStyle: CSSProperties = {
  fontFamily: 'var(--font-montserrat)',
  fontSize: 'var(--admin-fs-label)',
  fontWeight: 400,
  color: 'var(--admin-text-muted)',
  marginTop: '4px',
  overflowWrap: 'anywhere',
}

const buttonBase: CSSProperties = {
  minHeight: '44px',
  padding: '0 24px',
  borderRadius: 'var(--admin-radius-md)',
  ...bodyText,
}

export const primaryButton: CSSProperties = {
  ...buttonBase,
  background: 'var(--admin-accent)',
  color: 'var(--admin-on-accent)',
  border: 'none',
  fontWeight: 'var(--admin-fw-strong)',
  cursor: 'pointer',
}

export const secondaryButton: CSSProperties = {
  ...buttonBase,
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  gap: '8px',
  background: 'transparent',
  color: 'var(--admin-text)',
  border: '1px solid var(--admin-border)',
  cursor: 'pointer',
}

export const dangerButton: CSSProperties = {
  ...buttonBase,
  background: 'var(--admin-danger-solid)',
  color: 'var(--admin-on-danger)',
  border: 'none',
  fontWeight: 'var(--admin-fw-strong)',
  cursor: 'pointer',
}

/** Visually hidden header text (the actions column), still read by assistive technology. */
export const visuallyHidden: CSSProperties = {
  position: 'absolute',
  width: '1px',
  height: '1px',
  padding: 0,
  margin: '-1px',
  overflow: 'hidden',
  clip: 'rect(0, 0, 0, 0)',
  whiteSpace: 'nowrap',
  border: 0,
}

/** Active vehicles first, then make, model, plate (the section's list order; local inserts re-sort with it). */
export function sortFleet(rows: FleetRow[]): FleetRow[] {
  return [...rows].sort((a, b) => {
    if (a.active !== b.active) return a.active ? -1 : 1
    return (
      a.make.localeCompare(b.make, 'en') || a.model.localeCompare(b.model, 'en') || a.plate.localeCompare(b.plate, 'en')
    )
  })
}

/** '1 trip' / '{N} trips'. */
export function tripCount(n: number): string {
  return n === 1 ? '1 trip' : `${n} trips`
}
