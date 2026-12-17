import { describe, it, expect } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import { GnetAddressParts, GnetAirportLine } from '@/components/admin/gnet/GnetBookingBits'
import type { AdminLocationParts } from '@/components/admin/bookingTypes'

// Phase 96 (RECV-05, D-15): the address parts disclosure and the airport line of a partner leg.

const parts = (over: Partial<AdminLocationParts> = {}): AdminLocationParts => ({
  line: null,
  city: null,
  state: null,
  postcode: null,
  country: null,
  airportIata: null,
  airlineCode: null,
  flightNumber: null,
  landmark: null,
  ...over,
})

describe('GnetAddressParts', () => {
  it('renders a closed details element with Line, City, State, Postcode, Country and "-" for the missing State', () => {
    render(
      <GnetAddressParts
        bookingId="b1"
        leg="dropoff"
        parts={parts({ line: 'Main 1, Floor 2', city: 'Vienna', postcode: '1010', country: 'AT' })}
      />,
    )
    const el = screen.getByTestId('gnet-address-parts-b1-dropoff') as HTMLDetailsElement
    expect(el.tagName).toBe('DETAILS')
    expect(el.open).toBe(false)
    expect(within(el).getByText('Address parts')).toBeDefined()
    const terms = Array.from(el.querySelectorAll('dt')).map((n) => n.textContent)
    expect(terms).toEqual(['Line', 'City', 'State', 'Postcode', 'Country'])
    const values = Array.from(el.querySelectorAll('dd')).map((n) => n.textContent)
    expect(values).toEqual(['Main 1, Floor 2', 'Vienna', '-', '1010', 'AT'])
    const dash = el.querySelectorAll('dd')[2] as HTMLElement
    expect(dash.style.color).toBe('var(--admin-text-muted)')
  })

  it('has a summary of at least 44px, a 16px chevron and a reduced-motion rule', () => {
    const { container } = render(<GnetAddressParts bookingId="b1" leg="pickup" parts={parts({ line: 'A 1' })} />)
    const summary = container.querySelector('summary') as HTMLElement
    expect(summary.style.minHeight).toBe('44px')
    const chevron = summary.querySelector('svg') as SVGElement
    expect(chevron.getAttribute('width')).toBe('16')
    expect(container.querySelector('style')?.textContent).toContain('prefers-reduced-motion')
    expect(container.querySelector('style')?.textContent).toContain('rotate(90deg)')
  })

  it('adds Landmark only when present', () => {
    const { rerender } = render(<GnetAddressParts bookingId="b1" leg="stop-2" parts={parts({ line: 'A 1', landmark: 'Blue gate' })} />)
    const el = screen.getByTestId('gnet-address-parts-b1-stop-2')
    expect(within(el).getByText('Landmark')).toBeDefined()
    expect(within(el).getByText('Blue gate')).toBeDefined()
    rerender(<GnetAddressParts bookingId="b1" leg="stop-2" parts={parts({ line: 'A 1' })} />)
    expect(screen.queryByText('Landmark')).toBeNull()
  })

  it('renders nothing for null parts and for parts with every value empty', () => {
    const a = render(<GnetAddressParts bookingId="b1" leg="pickup" parts={null} />)
    expect(a.container.innerHTML).toBe('')
    const b = render(<GnetAddressParts bookingId="b1" leg="pickup" parts={parts({ line: '  ', airportIata: 'PRG' })} />)
    expect(b.container.innerHTML).toBe('')
  })

  it('renders a hostile part value as text and wraps long values', () => {
    const long = 'x'.repeat(300)
    render(<GnetAddressParts bookingId="b1" leg="pickup" parts={parts({ line: '<b>x</b>', city: long })} />)
    const el = screen.getByTestId('gnet-address-parts-b1-pickup')
    expect(el.querySelector('b')).toBeNull()
    expect(within(el).getByText('<b>x</b>')).toBeDefined()
    expect(within(el).getByText(long).style.overflowWrap).toBe('anywhere')
  })
})

describe('GnetAirportLine', () => {
  it('shows the caption Airport and PRG · LH 1234', () => {
    render(<GnetAirportLine bookingId="b1" leg="pickup" parts={parts({ airportIata: 'PRG', airlineCode: 'LH', flightNumber: '1234' })} />)
    const el = screen.getByTestId('gnet-airport-line-b1-pickup')
    expect(within(el).getByText('Airport')).toBeDefined()
    expect(within(el).getByText('PRG · LH 1234')).toBeDefined()
  })

  it('reads a code-only line as PRG and airline 00 as FBO', () => {
    const { rerender } = render(<GnetAirportLine bookingId="b1" leg="pickup" parts={parts({ airportIata: 'PRG' })} />)
    expect(screen.getByText('PRG')).toBeDefined()
    rerender(<GnetAirportLine bookingId="b1" leg="pickup" parts={parts({ airportIata: 'PRG', airlineCode: '00', flightNumber: '77' })} />)
    expect(screen.getByText('PRG · FBO 77')).toBeDefined()
  })

  it('skips a missing airline or flight number with its separator', () => {
    const { rerender } = render(<GnetAirportLine bookingId="b1" leg="pickup" parts={parts({ airportIata: 'PRG', flightNumber: '1234' })} />)
    expect(screen.getByText('PRG · 1234')).toBeDefined()
    rerender(<GnetAirportLine bookingId="b1" leg="pickup" parts={parts({ airportIata: 'PRG', airlineCode: 'LH' })} />)
    expect(screen.getByText('PRG · LH')).toBeDefined()
  })

  it('renders nothing without airport data or without parts', () => {
    const a = render(<GnetAirportLine bookingId="b1" leg="pickup" parts={parts({ line: 'A 1' })} />)
    expect(a.container.innerHTML).toBe('')
    const b = render(<GnetAirportLine bookingId="b1" leg="pickup" parts={null} />)
    expect(b.container.innerHTML).toBe('')
  })
})
