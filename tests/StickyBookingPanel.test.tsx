import { describe, it, expect, beforeEach, vi } from 'vitest'
import { screen } from '@testing-library/react'
import { renderWithIntl as render } from './helpers/renderWithIntl'
import userEvent from '@testing-library/user-event'
import { useBookingStore } from '@/lib/booking-store'
import type { PriceBreakdown, VehicleClass } from '@/types/booking'
import StickyBookingPanel from '@/components/booking/StickyBookingPanel'

// Mock RouteMap to avoid Google Maps in this test suite
const routeMapProps = vi.hoisted(() => ({ last: null as null | { stops?: Array<{ lat: number; lng: number }> } }))
vi.mock('@/components/booking/RouteMap', () => ({
  default: (props: { stops?: Array<{ lat: number; lng: number }> }) => {
    routeMapProps.last = props
    return <div data-testid="route-map-stub" />
  },
}))

// Mock MetaPixel so trackMetaEvent is observable
vi.mock('@/components/MetaPixel', () => ({
  trackMetaEvent: vi.fn(),
}))

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }),
}))

// Import trackMetaEvent AFTER mock is set up
import { trackMetaEvent } from '@/components/MetaPixel'

const mockPriceBreakdown: Record<VehicleClass, PriceBreakdown> = {
  business: { base: 84, extras: 0, total: 84, currency: 'EUR' },
  first_class: { base: 140, extras: 0, total: 140, currency: 'EUR' },
  business_van: { base: 120, extras: 0, total: 120, currency: 'EUR' },
}

function setupStoreWithVehicle() {
  sessionStorage.setItem('booking_deeplink', '1')
  useBookingStore.setState({
    tripType: 'transfer',
    vehicleClass: 'business',
    priceBreakdown: mockPriceBreakdown,
    origin: {
      address: 'Wenceslas Square, Prague',
      placeId: 'ChIJXXXXXXXXXXXXXXXXXXXX',
      lat: 50.0802,
      lng: 14.4280,
    },
    destination: {
      address: 'Prague Main Station',
      placeId: 'ChIJYYYYYYYYYYYYYYYYYYYY',
      lat: 50.0831,
      lng: 14.4357,
    },
    pickupDate: '2027-01-15',
    pickupTime: '10:00',
    stops: [],
    currentStep: 2,
    completedSteps: new Set([1]),
  })
}

describe('StickyBookingPanel', () => {
  beforeEach(() => {
    setupStoreWithVehicle()
    vi.stubGlobal('gtag', vi.fn())
    vi.mocked(trackMetaEvent).mockClear()
  })

  describe('TRACK-02: Analytics on CTA click', () => {
    it('calls window.gtag with "begin_checkout" when SELECT CTA is clicked', async () => {
      const user = userEvent.setup()
      render(<StickyBookingPanel />)

      // The CTA must contain "SELECT" text (e.g. "SELECT BUSINESS")
      const cta = screen.getByRole('button', { name: /select/i })
      await user.click(cta)

      const gtagFn = window.gtag as ReturnType<typeof vi.fn>
      const beginCheckoutCalls = gtagFn.mock.calls.filter(
        (call: unknown[]) => call[0] === 'event' && call[1] === 'begin_checkout'
      )
      expect(beginCheckoutCalls).toHaveLength(1)
    })

    it('calls trackMetaEvent with "InitiateCheckout" when SELECT CTA is clicked', async () => {
      const user = userEvent.setup()
      render(<StickyBookingPanel />)

      const cta = screen.getByRole('button', { name: /select/i })
      await user.click(cta)

      expect(trackMetaEvent).toHaveBeenCalledWith(
        'InitiateCheckout',
        expect.objectContaining({ currency: expect.any(String) })
      )
    })
  })

  describe('Phase 91: stops on the map', () => {
    it('passes only the stops that have a place to the map, in order', () => {
      useBookingStore.setState({
        stops: [
          { id: 's1', place: { address: 'Karlovy Vary', placeId: 'p1', lat: 50.23, lng: 12.87 }, waitMinutes: 15 },
          { id: 's2', place: null, waitMinutes: 0 },
          { id: 's3', place: { address: 'Plzen', placeId: 'p3', lat: 49.74, lng: 13.37 }, waitMinutes: 0 },
        ],
      })
      render(<StickyBookingPanel />)
      expect(routeMapProps.last?.stops).toEqual([
        { lat: 50.23, lng: 12.87 },
        { lat: 49.74, lng: 13.37 },
      ])
    })

    it('passes an empty list without stops', () => {
      useBookingStore.setState({ stops: [] })
      render(<StickyBookingPanel />)
      expect(routeMapProps.last?.stops).toEqual([])
    })
  })

  describe('Round-trip combined total (desktop panel)', () => {
    const roundTripBreakdown: Record<VehicleClass, PriceBreakdown> = {
      business: { base: 76, extras: 0, total: 76, currency: 'EUR' },
      first_class: { base: 126, extras: 0, total: 126, currency: 'EUR' },
      business_van: { base: 108, extras: 0, total: 108, currency: 'EUR' },
    }

    it('shows Outbound + Return + Combined breakdown for round trips', () => {
      useBookingStore.setState({
        tripType: 'round_trip',
        roundTripPriceBreakdown: roundTripBreakdown,
        returnDiscountPercent: 10,
      })
      render(<StickyBookingPanel />)
      // Outbound 84 + return 76 = combined 160
      expect(screen.getByText('Outbound')).toBeInTheDocument()
      expect(screen.getByText('Combined')).toBeInTheDocument()
      expect(screen.getByText('€84')).toBeInTheDocument()
      expect(screen.getByText('€76')).toBeInTheDocument()
      expect(screen.getByText('€160')).toBeInTheDocument()
    })

    it('begin_checkout value includes the return leg for round trips', async () => {
      const user = userEvent.setup()
      useBookingStore.setState({
        tripType: 'round_trip',
        roundTripPriceBreakdown: roundTripBreakdown,
        returnDiscountPercent: 10,
      })
      render(<StickyBookingPanel />)
      await user.click(screen.getByRole('button', { name: /select/i }))
      const gtagFn = window.gtag as ReturnType<typeof vi.fn>
      const call = gtagFn.mock.calls.find(
        (c: unknown[]) => c[0] === 'event' && c[1] === 'begin_checkout'
      )
      expect(call?.[2]).toMatchObject({ value: 160 })
    })
  })
})

// Owner decision 2026-11-12: the client sees one total; the waiting amount is never listed on its own.
describe('StickyBookingPanel shows no waiting breakdown', () => {
  it('shows only the price when the quote carries a waiting amount', () => {
    setupStoreWithVehicle()
    useBookingStore.setState({
      priceBreakdown: { ...mockPriceBreakdown, business: { base: 98, extras: 0, total: 98, currency: 'EUR', waitingEur: 14 } },
    })
    render(<StickyBookingPanel />)
    expect(screen.queryByText(/Waiting at stops/)).not.toBeInTheDocument()
    expect(screen.getByText('€98')).toBeInTheDocument()
  })
})

describe('StickyBookingPanel: price on request', () => {
  it('shows "Price on request" and the 2-hour note instead of "All fees included" in quote mode', () => {
    setupStoreWithVehicle()
    useBookingStore.setState({ priceBreakdown: null, quoteMode: true })
    render(<StickyBookingPanel />)
    expect(screen.getByTestId('sticky-price-on-request')).toHaveTextContent('Price on request')
    expect(screen.getByText(/fixed price within 2 hours/i)).toBeInTheDocument()
    expect(screen.queryByText('All fees included')).toBeNull()
  })

  it('keeps the price and "All fees included" when the trip is priced', () => {
    setupStoreWithVehicle()
    useBookingStore.setState({ quoteMode: false })
    render(<StickyBookingPanel />)
    expect(screen.queryByTestId('sticky-price-on-request')).toBeNull()
    expect(screen.getByText('All fees included')).toBeInTheDocument()
  })
})
