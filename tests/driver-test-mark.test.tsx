import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import { RideRow } from '@/components/driver/RideList'
import type { RideRowView } from '@/lib/driver-cabinet/rides'

// Phase 100 plan 100-20 (CERT-01; D-10, UI-SPEC S9): the TEST mark on the driver's own screens. Only the mark is
// added; a trip that is not test (the field false or missing) looks and reads as before.

const ROW: RideRowView = {
  assignmentId: 'a1',
  pickupDate: '2026-11-25',
  time: '10:30',
  pickup: 'Airport',
  dropoff: 'Hotel',
  firstName: 'Jan',
  plate: '1AB 2345',
  vehicleLabel: 'Business Van',
  badge: null,
  accessibleName: '10:30, Airport to Hotel, passenger Jan, plate 1AB 2345, Business Van',
  bookingStatus: 'assigned',
  feeCzk: 2500,
}

describe('ride row (S9)', () => {
  it('a test ride shows the chip and its link name starts with "Test trip, "', () => {
    render(<RideRow row={{ ...ROW, isTest: true }} />)
    expect(screen.getByText('TEST')).toBeTruthy()
    expect(screen.getByRole('link').getAttribute('aria-label')).toBe(`Test trip, ${ROW.accessibleName}`)
  })

  it('a started test ride keeps its status badge and gets the chip in the same line', () => {
    render(<RideRow row={{ ...ROW, isTest: true, badge: 'en_route', bookingStatus: 'en_route' }} />)
    const status = screen.getByText('En route')
    const chip = screen.getByText('TEST')
    const line = chip.parentElement!.parentElement!
    expect(line.contains(status)).toBe(true)
    expect(line.getAttribute('style')).toContain('flex-wrap: wrap')
  })

  it.each([
    ['missing', {}],
    ['false', { isTest: false }],
  ])('a ride that is not test (field %s) has no chip, no extra line and the unchanged name', (_label, over) => {
    const { container } = render(<RideRow row={{ ...ROW, ...over }} />)
    expect(screen.queryByText('TEST')).toBeNull()
    expect(screen.getByRole('link').getAttribute('aria-label')).toBe(ROW.accessibleName)
    // The text column starts with the pickup address, as before: no empty badge line.
    expect(container.querySelector('a > span:nth-child(2) > :first-child')?.textContent).toBe('Airport')
  })
})
