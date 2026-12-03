import { describe, it, expect, vi, beforeEach } from 'vitest'
import { screen, waitFor, fireEvent } from '@testing-library/react'
import { renderWithIntl as render } from './helpers/renderWithIntl'
import userEvent from '@testing-library/user-event'
import VehicleCard from '@/components/booking/VehicleCard'
import { VEHICLE_CONFIG } from '@/types/booking'

// ---------------------------------------------------------------------------
// Mocks for Step3Vehicle integration tests
// ---------------------------------------------------------------------------
vi.mock('@/components/booking/StickyBookingPanel', () => ({
  default: () => <div data-testid="sticky-booking-panel-stub" />,
}))

vi.mock('@/components/booking/VehicleSlideshow', () => ({
  default: () => <div data-testid="vehicle-slideshow-stub" />,
}))

vi.mock('@/components/booking/RouteMap', () => ({
  default: () => <div data-testid="route-map-stub" />,
}))

vi.mock('@/components/MetaPixel', () => ({
  trackMetaEvent: vi.fn(),
}))

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }),
}))

const config = VEHICLE_CONFIG[0] // business class

function renderCard(overrides: Partial<Parameters<typeof VehicleCard>[0]> = {}) {
  const defaultProps = {
    config,
    isSelected: false,
    onSelect: () => {},
  }
  return render(<VehicleCard {...defaultProps} {...overrides} />)
}

describe('VehicleCard', () => {
  describe('BOOK-05: Card interaction', () => {
    it('clicking card calls onSelect', async () => {
      const user = userEvent.setup()
      const onSelect = vi.fn()
      renderCard({ onSelect })
      await user.click(screen.getByRole('button'))
      expect(onSelect).toHaveBeenCalledTimes(1)
    })

    it('card has aria-pressed="true" when isSelected', () => {
      renderCard({ isSelected: true })
      expect(screen.getByRole('button')).toHaveAttribute('aria-pressed', 'true')
    })

    it('card has aria-pressed="false" when not selected', () => {
      renderCard({ isSelected: false })
      expect(screen.getByRole('button')).toHaveAttribute('aria-pressed', 'false')
    })
  })

  describe('BOOK-05: Card content', () => {
    it('renders class label', () => {
      renderCard()
      expect(screen.getByText('Business')).toBeInTheDocument()
    })

    it('renders vehicle photo with class label in alt text', () => {
      renderCard()
      const img = screen.getByRole('img', { name: /prestigo\s+business/i })
      expect(img).toBeInTheDocument()
    })

    it('renders passenger and luggage capacity', () => {
      renderCard()
      const capacityValues = screen.getAllByText(String(config.maxPassengers))
      expect(capacityValues.length).toBeGreaterThanOrEqual(2) // pax + luggage both show 3
    })

    it('shows only the one-way price when no combinedPrice', () => {
      renderCard({ price: '€267' })
      expect(screen.getByText('€267')).toBeInTheDocument()
      expect(screen.queryByText(/one way/i)).toBeNull()
    })

    it('shows combined (both legs) headline with one-way caption for round trips', () => {
      renderCard({ price: '€267', combinedPrice: '€507' })
      expect(screen.getByText('€507')).toBeInTheDocument()
      expect(screen.getByText('€267 one way')).toBeInTheDocument()
    })
  })
})

// ---------------------------------------------------------------------------
// Step3Vehicle integration tests — layout, slideshow, StickyBookingPanel
// ---------------------------------------------------------------------------
import Step3Vehicle from '@/components/booking/steps/Step3Vehicle'
import { useBookingStore } from '@/lib/booking-store'
import type { PriceBreakdown, VehicleClass } from '@/types/booking'

vi.mock('react-day-picker', () => ({
  DayPicker: () => <div data-testid="day-picker-stub" />,
}))

const mockPrices: Record<VehicleClass, PriceBreakdown> = {
  business: { base: 84, extras: 0, total: 84, currency: 'EUR' },
  first_class: { base: 140, extras: 0, total: 140, currency: 'EUR' },
  business_van: { base: 120, extras: 0, total: 120, currency: 'EUR' },
}

function setupStore() {
  sessionStorage.setItem('booking_deeplink', '1')
  useBookingStore.setState({
    tripType: 'transfer',
    vehicleClass: 'business',
    priceBreakdown: mockPrices,
    roundTripPriceBreakdown: null,
    returnDiscountPercent: 15,
    quoteMode: false,
    origin: { address: 'Prague', placeId: 'abc', lat: 50.08, lng: 14.43 },
    destination: { address: 'Airport', placeId: 'def', lat: 50.10, lng: 14.26 },
    pickupDate: '2027-01-15',
    pickupTime: '10:00',
    currentStep: 2,
    completedSteps: new Set([1]),
  })
}

describe('Step3Vehicle', () => {
  beforeEach(() => {
    setupStore()
    // Mock fetch for price API
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      json: () => Promise.resolve({
        prices: mockPrices,
        returnLegPrices: null,
        returnDiscountPercent: 15,
        distanceKm: 30,
        quoteMode: false,
      }),
    }))
  })

  describe('BOOK-04/BOOK-05: Desktop layout — two-column', () => {
    it('renders StickyBookingPanel stub in desktop layout', () => {
      render(<Step3Vehicle />)
      expect(screen.getByTestId('sticky-booking-panel-stub')).toBeInTheDocument()
    })

    it('renders VehicleSlideshow stub in desktop layout', () => {
      render(<Step3Vehicle />)
      expect(screen.getAllByTestId('vehicle-slideshow-stub').length).toBeGreaterThanOrEqual(1)
    })

    it('renders section heading "Choose your vehicle"', () => {
      render(<Step3Vehicle />)
      expect(screen.getByText('Choose your vehicle')).toBeInTheDocument()
    })
  })
})

describe('Phase 91 D-06: Step3Vehicle sends the per-stop wait to the quote', () => {
  it('forwards intermediates with waitMinutes and skips stops without a place', async () => {
    setupStore()
    useBookingStore.setState({
      stops: [
        { id: 's1', place: { address: 'Karlstejn', placeId: 'k', lat: 49.94, lng: 14.19 }, waitMinutes: 45 },
        { id: 's2', place: null, waitMinutes: 30 },
      ],
    })
    const fetchMock = vi.fn().mockResolvedValue({
      json: () => Promise.resolve({ prices: mockPrices, returnLegPrices: null, distanceKm: 30, quoteMode: false }),
    })
    vi.stubGlobal('fetch', fetchMock)
    render(<Step3Vehicle />)
    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    const call = fetchMock.mock.calls.find((c) => c[0] === '/api/calculate-price')
    expect(call).toBeTruthy()
    const body = JSON.parse((call as [string, { body: string }])[1].body)
    expect(body.intermediates).toEqual([{ lat: 49.94, lng: 14.19, waitMinutes: 45 }])
  })
})

describe('Phase 91 D-05: classes that cannot price the waiting are disabled', () => {
  function stubQuote(waitingUnavailable: string[]) {
    const fetchMock = vi.fn().mockResolvedValue({
      json: () =>
        Promise.resolve({ prices: mockPrices, returnLegPrices: null, distanceKm: 30, quoteMode: false, waitingUnavailable }),
    })
    vi.stubGlobal('fetch', fetchMock)
    return fetchMock
  }

  it('renders the unavailable class disabled with the note, and the others stay clickable', async () => {
    setupStore()
    stubQuote(['first_class'])
    render(<Step3Vehicle />)
    const wrappers = await screen.findAllByTestId('vehicle-card-unavailable-first_class')
    expect(wrappers.length).toBeGreaterThanOrEqual(1)
    const disabled = wrappers[0].querySelector('[aria-disabled="true"]')
    expect(disabled).not.toBeNull()
    expect(screen.getAllByText(/Paid waiting isn't offered for this class/).length).toBeGreaterThanOrEqual(1)
    expect(screen.queryByTestId('vehicle-card-unavailable-business')).toBeNull()
  })

  it('does not select a disabled class even when its button is clicked', async () => {
    setupStore()
    useBookingStore.setState({ vehicleClass: 'business' })
    stubQuote(['first_class'])
    render(<Step3Vehicle />)
    const wrappers = await screen.findAllByTestId('vehicle-card-unavailable-first_class')
    const button = wrappers[0].querySelector('button') as HTMLButtonElement
    button.click()
    expect(useBookingStore.getState().vehicleClass).toBe('business')
  })

  it('unselects a selected class that becomes unavailable', async () => {
    setupStore()
    useBookingStore.setState({ vehicleClass: 'first_class' })
    stubQuote(['first_class'])
    render(<Step3Vehicle />)
    await waitFor(() => expect(useBookingStore.getState().vehicleClass).not.toBe('first_class'))
  })

  it('shows no disabled card when waitingUnavailable is empty', async () => {
    setupStore()
    stubQuote([])
    render(<Step3Vehicle />)
    await waitFor(() => expect(screen.getAllByText('€84').length).toBeGreaterThan(0))
    expect(screen.queryByTestId(/vehicle-card-unavailable/)).toBeNull()
  })
})

// UAT gap (Phase 91): step 2 had its own route editor that knew neither the stops nor the landing of an airport pickup.
describe('Step3Vehicle route bar returns to step 1 to edit the trip', () => {
  it('a click on the route bar goes back to step 1 and keeps stops, landing and pickup untouched', async () => {
    setupStore()
    const stop = { id: 's1', place: { address: 'Plzen', placeId: 'p', lat: 49.74, lng: 13.37 }, waitMinutes: 15 }
    useBookingStore.setState({
      currentStep: 2,
      stops: [stop],
      landingDate: '2027-06-10',
      landingTime: '14:00',
      pickupOffsetMin: 30,
      pickupDate: '2027-06-10',
      pickupTime: '14:30',
    })
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      json: () => Promise.resolve({ prices: mockPrices, returnLegPrices: null, distanceKm: 30, quoteMode: false }),
    }))
    render(<Step3Vehicle />)
    const fromSegment = screen.getAllByRole('button').find((b) => /^from/i.test(b.textContent ?? ''))
    expect(fromSegment).toBeTruthy()
    fireEvent.click(fromSegment as HTMLElement)
    const s = useBookingStore.getState()
    expect(s.currentStep).toBe(1)
    expect(s.stops).toEqual([stop])
    expect([s.landingDate, s.landingTime, s.pickupDate, s.pickupTime]).toEqual(['2027-06-10', '14:00', '2027-06-10', '14:30'])
    // no second editor on this step
    expect(screen.queryByText(/update search/i)).not.toBeInTheDocument()
  })
})

describe('Price on request: hourly is priced by hours, an unpriced trip says "Price on request"', () => {
  it('sends tripType hourly for an hourly booking (no destination), transfer for a round trip', async () => {
    setupStore()
    useBookingStore.setState({ tripType: 'hourly', destination: null, hours: 3, stops: [] })
    const fetchMock = vi.fn().mockResolvedValue({
      json: () => Promise.resolve({ prices: mockPrices, returnLegPrices: null, distanceKm: null, quoteMode: false }),
    })
    vi.stubGlobal('fetch', fetchMock)
    const { unmount } = render(<Step3Vehicle />)
    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    const body = JSON.parse((fetchMock.mock.calls[0] as [string, { body: string }])[1].body)
    expect(body.tripType).toBe('hourly')
    expect(body.hours).toBe(3)
    unmount()

    fetchMock.mockClear()
    useBookingStore.setState({ tripType: 'round_trip' })
    render(<Step3Vehicle />)
    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    expect(JSON.parse((fetchMock.mock.calls[0] as [string, { body: string }])[1].body).tripType).toBe('transfer')
  })

  it('shows "Price on request" on every card when the server answers quoteMode', async () => {
    setupStore()
    useBookingStore.setState({ vehicleClass: null, priceBreakdown: null, stops: [] })
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      json: () => Promise.resolve({ prices: null, returnLegPrices: null, distanceKm: null, quoteMode: true }),
    }))
    render(<Step3Vehicle />)
    await waitFor(() => expect(screen.getAllByText('Price on request').length).toBeGreaterThanOrEqual(3))
  })

  it('VehicleCard prefers a real price over the on-request label', () => {
    renderCard({ price: '€84', onRequest: true })
    expect(screen.getByText('€84')).toBeInTheDocument()
    expect(screen.queryByText('Price on request')).toBeNull()
  })

  it('shows a shimmer while the price is loading, then replaces it with the answer', async () => {
    setupStore()
    useBookingStore.setState({ vehicleClass: null, priceBreakdown: null, stops: [] })
    let resolve!: (v: unknown) => void
    vi.stubGlobal('fetch', vi.fn().mockReturnValue(new Promise((r) => { resolve = r })))
    render(<Step3Vehicle />)
    expect(screen.getAllByTestId('vehicle-price-loading').length).toBeGreaterThanOrEqual(3)
    resolve({ json: () => Promise.resolve({ prices: null, returnLegPrices: null, distanceKm: null, quoteMode: true }) })
    await waitFor(() => expect(screen.queryByTestId('vehicle-price-loading')).toBeNull())
    expect(screen.getAllByText('Price on request').length).toBeGreaterThanOrEqual(3)
  })

  it('VehicleCard never shows the shimmer once a price is known', () => {
    renderCard({ price: '€84', loading: true })
    expect(screen.queryByTestId('vehicle-price-loading')).toBeNull()
  })

  it('hourly never sends a stale destination left from an earlier transfer, and the route bar shows the duration', async () => {
    setupStore()
    useBookingStore.setState({ tripType: 'hourly', hours: 4, stops: [] })
    const fetchMock = vi.fn().mockResolvedValue({
      json: () => Promise.resolve({ prices: null, returnLegPrices: null, distanceKm: null, quoteMode: true }),
    })
    vi.stubGlobal('fetch', fetchMock)
    render(<Step3Vehicle />)
    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    const body = JSON.parse((fetchMock.mock.calls[0] as [string, { body: string }])[1].body)
    expect(body.destination).toBeNull()
    expect(screen.getByText('Duration')).toBeInTheDocument()
    expect(screen.getByText('4 hours')).toBeInTheDocument()
  })
})
