// Phase 98 plan 12 (D-18, D-27): the free waiting minutes at pickup (partner trips) card on the Settings page.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, act } from '@testing-library/react'
import fs from 'fs'
import path from 'path'
import PickupFreeWaitSettings from '@/components/admin/PickupFreeWaitSettings'

function stubFetch(ok = true, status = ok ? 200 : 500, body: unknown = {}) {
  const fetchMock = vi.fn().mockResolvedValue({ ok, status, json: () => Promise.resolve(body) })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

const cityInput = () => screen.getByTestId('free-wait-city') as HTMLInputElement
const airportInput = () => screen.getByTestId('free-wait-airport') as HTMLInputElement

async function blurWith(input: HTMLInputElement, value: string) {
  await act(async () => {
    fireEvent.change(input, { target: { value } })
    fireEvent.blur(input)
    await vi.advanceTimersByTimeAsync(0)
  })
}

const RANGE = 'Enter a whole number from 0 to 240.'
const CROSS = 'Airport free minutes must be at least the city free minutes.'

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('PickupFreeWaitSettings', () => {
  it('renders the title, the helper and the two labelled fields from the props', () => {
    stubFetch()
    render(<PickupFreeWaitSettings initialCityMin={20} initialAirportMin={75} />)
    expect(screen.getByText('Free waiting at pickup (partner trips)')).toBeDefined()
    expect(
      screen.getByText(
        'After these free minutes, waiting at pickup is charged to the partner, counted from the scheduled pickup time. Waiting at stops has no free minutes. This is separate from the no-show waiting time above.',
      ),
    ).toBeDefined()
    expect(cityInput().value).toBe('20')
    expect(airportInput().value).toBe('75')
    expect(screen.getByLabelText('City pickup (minutes)')).toBe(cityInput())
    expect(screen.getByLabelText('Airport meet (minutes)')).toBe(airportInput())
    expect(cityInput().type).toBe('number')
    expect(cityInput().getAttribute('inputmode')).toBe('numeric')
  })

  it('falls back to 15 and 60 when the props are missing', () => {
    stubFetch()
    render(<PickupFreeWaitSettings {...({} as { initialCityMin: number; initialAirportMin: number })} />)
    expect(cityInput().value).toBe('15')
    expect(airportInput().value).toBe('60')
  })

  it("blur on the city input with 20 PATCHes only pickup_free_wait_city_min and shows 'Saved'", async () => {
    const fetchMock = stubFetch()
    render(<PickupFreeWaitSettings initialCityMin={15} initialAirportMin={60} />)
    await blurWith(cityInput(), '20')
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('/api/admin/settings')
    expect((init as RequestInit).method).toBe('PATCH')
    expect(JSON.parse((init as RequestInit).body as string)).toEqual({ pickup_free_wait_city_min: 20 })
    expect(screen.getByText('Saved')).toBeDefined()
  })

  it('blur on the airport input PATCHes only pickup_free_wait_airport_min', async () => {
    const fetchMock = stubFetch()
    render(<PickupFreeWaitSettings initialCityMin={15} initialAirportMin={60} />)
    await blurWith(airportInput(), '90')
    expect(JSON.parse((fetchMock.mock.calls[0][1] as RequestInit).body as string)).toEqual({ pickup_free_wait_airport_min: 90 })
  })

  it('accepts the bounds 0 and 240', async () => {
    const fetchMock = stubFetch()
    render(<PickupFreeWaitSettings initialCityMin={15} initialAirportMin={60} />)
    await blurWith(cityInput(), '0')
    await blurWith(airportInput(), '240')
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(screen.queryByText(RANGE)).toBeNull()
  })

  it.each(['241', '2.5', '', '-5', '1e2'])('rejects %j: inline range error and no request', async (value) => {
    const fetchMock = stubFetch()
    render(<PickupFreeWaitSettings initialCityMin={15} initialAirportMin={60} />)
    await blurWith(cityInput(), value)
    const msg = screen.getByText(RANGE)
    expect(msg.getAttribute('style') ?? '').toContain('var(--status-danger-fg)')
    expect(cityInput().getAttribute('aria-invalid')).toBe('true')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('an airport value below the city value is refused with the cross error and nothing is sent', async () => {
    const fetchMock = stubFetch()
    render(<PickupFreeWaitSettings initialCityMin={15} initialAirportMin={60} />)
    await blurWith(airportInput(), '10')
    expect(screen.getByText(CROSS)).toBeDefined()
    expect(airportInput().getAttribute('aria-invalid')).toBe('true')
    expect(fetchMock).not.toHaveBeenCalled()
    // the error clears as soon as the operator edits again
    await act(async () => {
      fireEvent.change(airportInput(), { target: { value: '30' } })
    })
    expect(screen.queryByText(CROSS)).toBeNull()
  })

  it('a city value above the airport value is refused the same way', async () => {
    const fetchMock = stubFetch()
    render(<PickupFreeWaitSettings initialCityMin={15} initialAirportMin={60} />)
    await blurWith(cityInput(), '90')
    expect(screen.getByText(CROSS)).toBeDefined()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('shows the cross error when the server refuses the order with pickup_airport_below_city', async () => {
    stubFetch(false, 422, { error: 'pickup_airport_below_city' })
    render(<PickupFreeWaitSettings initialCityMin={15} initialAirportMin={60} />)
    await blurWith(cityInput(), '30')
    expect(screen.getByText(CROSS)).toBeDefined()
    expect(screen.queryByText('Failed to save — try again')).toBeNull()
  })

  it('an unchanged value sends nothing', async () => {
    const fetchMock = stubFetch()
    render(<PickupFreeWaitSettings initialCityMin={15} initialAirportMin={60} />)
    await blurWith(cityInput(), '15')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("a failed save shows 'Failed to save — try again' and reverts the input", async () => {
    stubFetch(false)
    render(<PickupFreeWaitSettings initialCityMin={15} initialAirportMin={60} />)
    await blurWith(cityInput(), '20')
    const msg = screen.getByText('Failed to save — try again')
    expect(msg.getAttribute('style') ?? '').toContain('var(--status-danger-fg)')
    expect(cityInput().value).toBe('15')
  })

  it('a network error reverts the same way', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')))
    render(<PickupFreeWaitSettings initialCityMin={15} initialAirportMin={60} />)
    await blurWith(airportInput(), '90')
    expect(screen.getByText('Failed to save — try again')).toBeDefined()
    expect(airportInput().value).toBe('60')
  })

  it('uses 44px inputs capped at 160px, tokens only and no uppercase typography', () => {
    stubFetch()
    render(<PickupFreeWaitSettings initialCityMin={15} initialAirportMin={60} />)
    expect(cityInput().style.minHeight).toBe('44px')
    expect(cityInput().style.maxWidth).toBe('160px')
    expect(cityInput().getAttribute('style') ?? '').toContain('var(--admin-input-bg)')
    expect(screen.getByText('City pickup (minutes)').style.textTransform).toBe('')
  })
})

describe('Settings page wiring', () => {
  const page = fs.readFileSync(
    path.resolve(__dirname, '..', 'app/(internal)/admin/(dashboard)/settings/page.tsx'),
    'utf8',
  )

  it('renders PickupFreeWaitSettings right after NoShowWaitSettings with both values from the settings payload', () => {
    expect(page).toContain("import PickupFreeWaitSettings from '@/components/admin/PickupFreeWaitSettings'")
    expect(page).toContain('initialCityMin={data.pickup_free_wait_city_min}')
    expect(page).toContain('initialAirportMin={data.pickup_free_wait_airport_min}')
    const noShow = page.indexOf('<NoShowWaitSettings')
    const pickup = page.indexOf('<PickupFreeWaitSettings')
    expect(noShow).toBeGreaterThan(-1)
    expect(pickup).toBeGreaterThan(noShow)
    expect(pickup).toBeLessThan(page.indexOf('<CardFlowSettings'))
  })
})
