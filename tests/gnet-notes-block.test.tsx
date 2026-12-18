import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, within, act } from '@testing-library/react'
import { GnetNotesBlock, hasGnetNotes, notesTextDigest } from '@/components/admin/gnet/GnetBookingBits'
import type { AdminBooking } from '@/components/admin/bookingTypes'

const mockFetch = vi.fn()

beforeEach(() => {
  vi.clearAllMocks()
  global.fetch = mockFetch as unknown as typeof fetch
})
afterEach(() => {
  vi.restoreAllMocks()
})

type Note = NonNullable<AdminBooking['reservation']>['notes'][number]
const note = (scope: string, over: Partial<Note> = {}): Note => ({
  scope,
  stopPosition: null,
  body: `${scope} body`,
  visibleToDriver: scope !== 'affiliate' && scope !== 'other',
  context: null,
  ...over,
})

const booking = (notes: Note[]) =>
  ({
    id: 'b1',
    booking_source: 'gnet',
    reservation: { passengers: [], nameSign: null, locationParts: { pickup: null, dropoff: null }, notes },
  }) as unknown as AdminBooking

const ok = { ok: true, json: async () => ({ success: true }) }

describe('GnetNotesBlock - the switch (tracer)', () => {
  it('shows the driver note switched on, sends one PATCH on click, disables while pending and announces the result', async () => {
    let resolve!: (v: unknown) => void
    mockFetch.mockReturnValue(new Promise((r) => { resolve = r }))
    render(<GnetNotesBlock booking={booking([note('driver')])} />)

    const sw = screen.getByTestId('gnet-note-switch-b1-driver') as HTMLInputElement
    expect(sw.checked).toBe(true)
    expect(sw.getAttribute('role')).toBe('switch')
    expect(sw.getAttribute('aria-checked')).toBe('true')
    expect(screen.getByLabelText('Show to driver')).toBe(sw)

    fireEvent.click(sw)
    expect(mockFetch).toHaveBeenCalledTimes(1)
    const [url, init] = mockFetch.mock.calls[0]
    expect(url).toBe('/api/admin/bookings/b1/notes')
    expect(init.method).toBe('PATCH')
    expect(JSON.parse(init.body)).toEqual({ scope: 'driver', visible_to_driver: false, body: 'driver body' })
    expect(sw.disabled).toBe(true)

    // a second toggle while pending is ignored
    fireEvent.click(sw)
    expect(mockFetch).toHaveBeenCalledTimes(1)

    await act(async () => { resolve(ok) })
    await waitFor(() => expect(sw.disabled).toBe(false))
    expect(sw.checked).toBe(false)
    expect(screen.getByTestId('gnet-notes-live-b1').textContent).toBe('Driver note is now hidden from the driver.')
    expect(screen.getByTestId('gnet-notes-live-b1').getAttribute('aria-live')).toBe('polite')
  })

  it('announces a switch back on as shown, and sends the stop position for a stop note', async () => {
    mockFetch.mockResolvedValue(ok)
    render(<GnetNotesBlock booking={booking([note('stop', { stopPosition: 2, visibleToDriver: false })])} />)
    fireEvent.click(screen.getByTestId('gnet-note-switch-b1-stop-2'))
    await waitFor(() =>
      expect(screen.getByTestId('gnet-notes-live-b1').textContent).toBe('Stop 2 note is now shown to the driver.'),
    )
    expect(JSON.parse(mockFetch.mock.calls[0][1].body)).toEqual({ scope: 'stop', stop_position: 2, visible_to_driver: true, body: 'stop body' })
  })
})

describe('GnetNotesBlock - order, captions, defaults', () => {
  it('renders notes given out of order as trip, pickup, drop-off, stop 1, stop 2, driver, other, affiliate', () => {
    render(
      <GnetNotesBlock
        booking={booking([
          note('affiliate'),
          note('other', { context: 'DISPATCH' }),
          note('driver'),
          note('stop', { stopPosition: 2 }),
          note('dropoff'),
          note('stop', { stopPosition: 1 }),
          note('pickup'),
          note('trip'),
        ])}
      />,
    )
    const ids = within(screen.getByTestId('gnet-notes-b1'))
      .getAllByTestId(/^gnet-note-b1-/)
      .map((el) => el.getAttribute('data-testid'))
    expect(ids).toEqual([
      'gnet-note-b1-trip',
      'gnet-note-b1-pickup',
      'gnet-note-b1-dropoff',
      'gnet-note-b1-stop-1',
      'gnet-note-b1-stop-2',
      'gnet-note-b1-driver',
      'gnet-note-b1-other',
      'gnet-note-b1-affiliate',
    ])
    expect(screen.getByText('Trip note')).toBeDefined()
    expect(screen.getByText('Drop-off note')).toBeDefined()
    expect(screen.getByText('Stop 1 note')).toBeDefined()
  })

  it('the affiliate row has no switch, shows Office only and the never-shown line', () => {
    render(<GnetNotesBlock booking={booking([note('affiliate'), note('trip')])} />)
    const row = screen.getByTestId('gnet-note-b1-affiliate')
    expect(row.querySelector('input')).toBeNull()
    expect(within(row).getByText('Office only')).toBeDefined()
    expect(within(row).getByText('Never shown to the driver.')).toBeDefined()
    expect(screen.queryByTestId('gnet-note-switch-b1-affiliate')).toBeNull()
    expect(screen.getByTestId('gnet-note-switch-b1-trip')).toBeDefined()
  })

  it('an affiliate note stays without a switch even if the server row says visible', () => {
    render(<GnetNotesBlock booking={booking([note('affiliate', { visibleToDriver: true })])} />)
    expect(screen.getByTestId('gnet-note-b1-affiliate').querySelector('input')).toBeNull()
  })

  it('captions an unrecognised note with its context in monospace, with the switch off', () => {
    render(<GnetNotesBlock booking={booking([note('other', { context: 'DISPATCH' })])} />)
    const row = screen.getByTestId('gnet-note-b1-other')
    expect(row.textContent).toContain('Other note (DISPATCH)')
    const mono = within(row).getByText('DISPATCH')
    expect(mono.getAttribute('style')).toContain('monospace')
    expect((screen.getByTestId('gnet-note-switch-b1-other') as HTMLInputElement).checked).toBe(false)
  })

  it('captions a context-less unrecognised note as no context', () => {
    render(<GnetNotesBlock booking={booking([note('other')])} />)
    expect(screen.getByTestId('gnet-note-b1-other').textContent).toContain('Other note (no context)')
  })

  it('renders a note body as text, never as markup', () => {
    const { container } = render(<GnetNotesBlock booking={booking([note('trip', { body: '<script>x</script>' })])} />)
    expect(container.querySelector('script')).toBeNull()
    expect(within(screen.getByTestId('gnet-note-b1-trip')).getByText('<script>x</script>')).toBeDefined()
  })

  it('the name sign is not a row and zero notes render nothing', () => {
    const { container } = render(<GnetNotesBlock booking={booking([note('name_sign')])} />)
    expect(container.innerHTML).toBe('')
    expect(hasGnetNotes(booking([note('name_sign')]))).toBe(false)
    expect(hasGnetNotes(booking([]))).toBe(false)
    expect(hasGnetNotes(booking([note('trip')]))).toBe(true)
  })
})

describe('GnetNotesBlock - failure', () => {
  it('reverts the switch on a failed PATCH, re-enables it and shows the alert under that row only', async () => {
    mockFetch.mockResolvedValue({ ok: false, status: 500, json: async () => ({}) })
    render(<GnetNotesBlock booking={booking([note('trip'), note('driver')])} />)
    const sw = screen.getByTestId('gnet-note-switch-b1-driver') as HTMLInputElement
    fireEvent.click(sw)
    await waitFor(() => expect(screen.getByRole('alert')).toBeDefined())

    expect(sw.checked).toBe(true)
    expect(sw.disabled).toBe(false)
    const alert = screen.getByRole('alert')
    expect(alert.textContent).toBe('Could not change visibility. Try again.')
    expect(sw.getAttribute('aria-describedby')).toBe(alert.id)
    expect(within(screen.getByTestId('gnet-note-b1-driver')).getByRole('alert')).toBe(alert)
    expect(within(screen.getByTestId('gnet-note-b1-trip')).queryByRole('alert')).toBeNull()
    expect((screen.getByTestId('gnet-note-switch-b1-trip') as HTMLInputElement).checked).toBe(true)
    expect(screen.getByTestId('gnet-notes-live-b1').textContent).toBe('')
  })

  it('reverts on a network error too, and a retry can succeed', async () => {
    mockFetch.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(ok)
    render(<GnetNotesBlock booking={booking([note('driver')])} />)
    const sw = screen.getByTestId('gnet-note-switch-b1-driver') as HTMLInputElement
    fireEvent.click(sw)
    await waitFor(() => expect(screen.getByRole('alert')).toBeDefined())
    expect(sw.checked).toBe(true)

    fireEvent.click(sw)
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
    expect(sw.checked).toBe(false)
  })
})

describe('GnetNotesBlock - the partner changed the note (409, CR-01)', () => {
  const CHANGED = 'The partner changed this note. Close and reopen the booking to read the new text.'

  it('sends the body the office sees, in the PATCH', async () => {
    mockFetch.mockResolvedValue(ok)
    render(<GnetNotesBlock booking={booking([note('pickup', { body: 'Meet at gate 4' })])} />)
    fireEvent.click(screen.getByTestId('gnet-note-switch-b1-pickup'))
    await waitFor(() => expect(mockFetch).toHaveBeenCalled())
    expect(JSON.parse(mockFetch.mock.calls[0][1].body).body).toBe('Meet at gate 4')
  })

  it('a 409 reverts the switch, re-enables it, shows the changed-note message and announces nothing', async () => {
    mockFetch.mockResolvedValue({ ok: false, status: 409, json: async () => ({ error: 'note_changed' }) })
    render(<GnetNotesBlock booking={booking([note('trip'), note('driver')])} />)
    const sw = screen.getByTestId('gnet-note-switch-b1-driver') as HTMLInputElement
    fireEvent.click(sw)
    await waitFor(() => expect(screen.getByRole('alert')).toBeDefined())

    expect(sw.checked).toBe(true)
    expect(sw.disabled).toBe(false)
    const alert = screen.getByRole('alert')
    expect(alert.textContent).toBe(CHANGED)
    expect(sw.getAttribute('aria-describedby')).toBe(alert.id)
    expect(within(screen.getByTestId('gnet-note-b1-driver')).getByRole('alert')).toBe(alert)
    expect(within(screen.getByTestId('gnet-note-b1-trip')).queryByRole('alert')).toBeNull()
    expect(screen.getByTestId('gnet-notes-live-b1').textContent).toBe('')
  })

  it('another failure keeps the generic message, and a later try clears the changed message', async () => {
    mockFetch
      .mockResolvedValueOnce({ ok: false, status: 409, json: async () => ({}) })
      .mockResolvedValueOnce({ ok: false, status: 500, json: async () => ({}) })
      .mockResolvedValueOnce(ok)
    render(<GnetNotesBlock booking={booking([note('driver')])} />)
    const sw = screen.getByTestId('gnet-note-switch-b1-driver') as HTMLInputElement
    fireEvent.click(sw)
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe(CHANGED))
    fireEvent.click(sw)
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('Could not change visibility. Try again.'))
    fireEvent.click(sw)
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
  })
})


describe('notesTextDigest', () => {
  const base = [note('trip'), note('stop', { stopPosition: 1 }), note('other', { context: 'DISPATCH' })]

  it('is a stable short hex string', () => {
    const d = notesTextDigest(base)
    expect(d).toMatch(/^[0-9a-f]{1,8}$/)
    expect(notesTextDigest(base)).toBe(d)
    expect(notesTextDigest([])).toMatch(/^[0-9a-f]{1,8}$/)
  })

  it('changes when a body, a context, a scope, a stop position or the order changes', () => {
    const d = notesTextDigest(base)
    expect(notesTextDigest([note('trip', { body: 'other text' }), base[1], base[2]])).not.toBe(d)
    expect(notesTextDigest([base[0], base[1], note('other', { context: 'OTHER' })])).not.toBe(d)
    expect(notesTextDigest([note('pickup'), base[1], base[2]])).not.toBe(d)
    expect(notesTextDigest([base[0], note('stop', { stopPosition: 2 }), base[2]])).not.toBe(d)
    expect(notesTextDigest([base[1], base[0], base[2]])).not.toBe(d)
    expect(notesTextDigest(base.slice(0, 2))).not.toBe(d)
  })

  it('does not change when only the visibility changes', () => {
    const flipped = base.map((n) => ({ ...n, visibleToDriver: !n.visibleToDriver }))
    expect(notesTextDigest(flipped)).toBe(notesTextDigest(base))
  })

  it('does not collide when text moves across a field boundary', () => {
    expect(notesTextDigest([note('trip', { body: 'ab', context: 'c' })])).not.toBe(
      notesTextDigest([note('trip', { body: 'a', context: 'bc' })]),
    )
  })
})

describe('GnetNotesBlock - onVisibilityChange', () => {
  it('is called once after a 200 with the scope, the stop position and the new state', async () => {
    mockFetch.mockResolvedValue(ok)
    const onVisibilityChange = vi.fn()
    render(
      <GnetNotesBlock
        booking={booking([note('stop', { stopPosition: 2, visibleToDriver: false })])}
        onVisibilityChange={onVisibilityChange}
      />,
    )
    fireEvent.click(screen.getByTestId('gnet-note-switch-b1-stop-2'))
    await waitFor(() => expect(onVisibilityChange).toHaveBeenCalledTimes(1))
    expect(onVisibilityChange).toHaveBeenCalledWith({ scope: 'stop', stopPosition: 2, visible: true })
  })

  it('is not called after a failure or a 409', async () => {
    const onVisibilityChange = vi.fn()
    mockFetch
      .mockResolvedValueOnce({ ok: false, status: 500, json: async () => ({}) })
      .mockResolvedValueOnce({ ok: false, status: 409, json: async () => ({}) })
    render(<GnetNotesBlock booking={booking([note('driver')])} onVisibilityChange={onVisibilityChange} />)
    const sw = screen.getByTestId('gnet-note-switch-b1-driver')
    fireEvent.click(sw)
    await waitFor(() => expect(screen.getByRole('alert')).toBeDefined())
    fireEvent.click(sw)
    await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/partner changed/))
    expect(onVisibilityChange).not.toHaveBeenCalled()
  })

  it('works without the callback', async () => {
    mockFetch.mockResolvedValue(ok)
    render(<GnetNotesBlock booking={booking([note('driver')])} />)
    fireEvent.click(screen.getByTestId('gnet-note-switch-b1-driver'))
    await waitFor(() => expect(screen.getByTestId('gnet-notes-live-b1').textContent).not.toBe(''))
  })
})
