import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import { GnetVehicleLine, GnetPartnerValue, GnetPriceMarker } from '@/components/admin/gnet/GnetBookingBits'
import type { AdminBooking } from '@/components/admin/bookingTypes'
import type { AdminBookingGnet } from '@/lib/gnet-booking-info'

const NOW = Date.parse('2026-12-14T12:00:00Z')

function gnetSnap(over: Partial<AdminBookingGnet> = {}): AdminBookingGnet {
  return {
    requested_vehicle_type: 'SEDAN',
    mapped_vehicle_class: 'business',
    mapping_exact: true,
    price_calc_state: 'done',
    partner: null,
    ...over,
  }
}

function booking(over: Partial<AdminBooking> = {}): AdminBooking {
  return {
    id: 'g1',
    booking_source: 'gnet',
    vehicle_class: 'business',
    amount_czk: 5000,
    amount_eur: 120,
    created_at: '2026-12-14T11:00:00Z',
    gnet: gnetSnap(),
    ...over,
  } as unknown as AdminBooking
}

describe('GnetVehicleLine', () => {
  it('shows requested type, dispatched class and no chip for an exact match', () => {
    render(<GnetVehicleLine booking={booking()} />)
    const line = screen.getByTestId('gnet-vehicle-line-g1')
    expect(line.textContent).toContain('Requested:')
    expect(line.textContent).toContain('SEDAN')
    expect(line.textContent).toContain('Dispatched:')
    expect(line.textContent).toContain('Business')
    expect(screen.queryByTestId('gnet-substitution-g1')).toBeNull()
  })

  it('shows the Substitution chip when the mapping is not exact', () => {
    render(<GnetVehicleLine booking={booking({ vehicle_class: 'business_van', gnet: gnetSnap({ requested_vehicle_type: 'SUV', mapped_vehicle_class: 'business_van', mapping_exact: false }) })} />)
    expect(screen.getByTestId('gnet-substitution-g1').textContent).toContain('Substitution')
    expect(screen.getByTestId('gnet-vehicle-line-g1').textContent).toContain('Business Van')
  })

  it('shows Dispatched only, never "undefined", when no requested type was recorded', () => {
    render(<GnetVehicleLine booking={booking({ gnet: gnetSnap({ requested_vehicle_type: null }) })} />)
    const text = screen.getByTestId('gnet-vehicle-line-g1').textContent ?? ''
    expect(text).toContain('Dispatched:')
    expect(text).not.toContain('Requested')
    expect(text).not.toContain('undefined')
    expect(screen.queryByTestId('gnet-substitution-g1')).toBeNull()
  })

  it('renders partner-supplied type as text, not markup', () => {
    render(<GnetVehicleLine booking={booking({ gnet: gnetSnap({ requested_vehicle_type: '<img src=x onerror=alert(1)>' }) })} />)
    const line = screen.getByTestId('gnet-vehicle-line-g1')
    expect(line.querySelector('img')).toBeNull()
    expect(line.textContent).toContain('<img src=x onerror=alert(1)>')
  })
})

describe('GnetPartnerValue', () => {
  const partner = (over: Partial<NonNullable<AdminBookingGnet['partner']>> = {}) => ({
    id: 'p1', name: 'Acme Travel', account_number: 'A-100', review_state: 'reviewed' as const, is_service_record: false, ...over,
  })

  it('shows name and account number, and no flag for a reviewed partner', () => {
    render(<GnetPartnerValue booking={booking({ gnet: gnetSnap({ partner: partner() }) })} />)
    expect(screen.getByText('Acme Travel')).toBeDefined()
    const acct = screen.getByText('A-100')
    expect(acct.style.fontFamily).toContain('monospace')
    expect(screen.queryByTestId('gnet-new-partner-g1')).toBeNull()
    expect(screen.queryByText('Review in GNet partners')).toBeNull()
  })

  it('shows the New partner chip and the review link while in review', () => {
    render(<GnetPartnerValue booking={booking({ gnet: gnetSnap({ partner: partner({ review_state: 'to_review' }) }) })} />)
    expect(screen.getByTestId('gnet-new-partner-g1').textContent).toContain('New partner')
    const link = screen.getByText('Review in GNet partners').closest('a')
    expect(link?.getAttribute('href')).toBe('/admin/gnet/partners')
  })

  it('falls back to the account number when the name is empty', () => {
    render(<GnetPartnerValue booking={booking({ gnet: gnetSnap({ partner: partner({ name: '' }) }) })} />)
    expect(screen.getAllByText('A-100').length).toBeGreaterThanOrEqual(1)
  })

  it('renders partner text as text and wraps it', () => {
    render(<GnetPartnerValue booking={booking({ gnet: gnetSnap({ partner: partner({ name: '<b>Evil</b>'.repeat(10) }) }) })} />)
    expect(document.querySelector('b')).toBeNull()
  })

  it('renders nothing without a partner', () => {
    const { container } = render(<GnetPartnerValue booking={booking({ gnet: gnetSnap({ partner: null }) })} />)
    expect(container.textContent).toBe('')
  })
})

describe('GnetPriceMarker', () => {
  const noPrice = (over: Record<string, unknown> = {}) =>
    booking({ amount_eur: null, amount_czk: 0, created_at: '2026-12-14T11:59:30Z', gnet: gnetSnap({ price_calc_state: 'pending' }), ...over } as Partial<AdminBooking>)

  it('shows Calculating... while pending and under 2 minutes old', () => {
    render(<GnetPriceMarker booking={noPrice()} now={NOW} />)
    expect(screen.getByTestId('gnet-price-marker-g1').textContent).toContain('Calculating...')
  })

  it('shows Price not calculated when pending for 3 minutes', () => {
    render(<GnetPriceMarker booking={noPrice({ created_at: '2026-12-14T11:57:00Z' })} now={NOW} />)
    expect(screen.getByTestId('gnet-price-marker-g1').textContent).toContain('Price not calculated')
  })

  it('shows Price not calculated when the calculation failed', () => {
    render(<GnetPriceMarker booking={noPrice({ gnet: gnetSnap({ price_calc_state: 'failed' }) })} now={NOW} />)
    expect(screen.getByTestId('gnet-price-marker-g1').textContent).toContain('Price not calculated')
  })

  it('shows the helper sentence only when asked', () => {
    const b = noPrice({ gnet: gnetSnap({ price_calc_state: 'failed' }) })
    const { unmount } = render(<GnetPriceMarker booking={b} now={NOW} />)
    expect(screen.queryByText(/distance service did not answer/)).toBeNull()
    unmount()
    render(<GnetPriceMarker booking={b} now={NOW} withHelper />)
    expect(screen.getByText('The distance service did not answer. It is retried automatically. You can also enter the partner price below.')).toBeDefined()
  })

  it.each(['confirmed', 'assigned', 'en_route', 'on_location', 'on_board'])(
    'a %s booking without a price: says no price is calculated any more, not that the distance service is retried',
    (status) => {
      render(<GnetPriceMarker booking={noPrice({ status, gnet: gnetSnap({ price_calc_state: 'failed' }) })} now={NOW} withHelper />)
      expect(
        screen.getByText('No price is calculated automatically once a booking is confirmed. Enter the partner price below.'),
      ).toBeDefined()
      expect(screen.queryByText(/distance service|retried/)).toBeNull()
    },
  )

  it.each(['pending', 'unpaid'])('a %s booking whose calculation failed keeps the distance service sentence', (status) => {
    render(<GnetPriceMarker booking={noPrice({ status, gnet: gnetSnap({ price_calc_state: 'failed' }) })} now={NOW} withHelper />)
    expect(screen.getByText(/The distance service did not answer/)).toBeDefined()
  })

  it('renders nothing when a price exists', () => {
    const { container } = render(<GnetPriceMarker booking={booking({ amount_eur: 120, amount_czk: 0 } as Partial<AdminBooking>)} now={NOW} />)
    expect(container.textContent).toBe('')
  })

  it('renders nothing when amount_eur is absent from the fixture (strict null check)', () => {
    const b = booking({ amount_czk: 0 })
    delete (b as unknown as Record<string, unknown>).amount_eur
    const { container } = render(<GnetPriceMarker booking={b} now={NOW} />)
    expect(container.textContent).toBe('')
  })

  it('renders nothing for a site booking', () => {
    const { container } = render(<GnetPriceMarker booking={noPrice({ booking_source: 'online' })} now={NOW} />)
    expect(container.textContent).toBe('')
  })
})
