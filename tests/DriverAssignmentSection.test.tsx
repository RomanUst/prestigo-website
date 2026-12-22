import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { DriverAssignmentSection } from '@/components/admin/DriverAssignmentSection'
import { DriverPickerDialog } from '@/components/admin/DriverPickerDialog'

const DRIVER = '11111111-1111-1111-1111-111111111111'

const E_CLASS = {
  id: 'v-e1', make: 'Mercedes-Benz', model: 'E-Class', color: 'Black', plate: '1AB 2345',
  year: 2024, vehicle_class: 'business', active: true,
}
const S_CLASS = {
  id: 'v-s1', make: 'Mercedes-Benz', model: 'S-Class', color: 'Grey', plate: '3EF 4567',
  year: 2024, vehicle_class: 'first_class', active: true,
}

type Stub = {
  assignment: unknown
  booking?: { vehicle_class: string | null; booking_source: string | null; status?: string; driver_id?: string | null }
  drivers?: unknown[]
  vehicles?: unknown[]
  post?: { ok: boolean; status: number; json: () => Promise<unknown> }
  patch?: { ok: boolean; status: number; json: () => Promise<unknown> }
}

function fetchCalls(): Array<{ url: string; init: RequestInit }> {
  return (global.fetch as unknown as { mock: { calls: Array<[string, RequestInit?]> } }).mock.calls.map((c) => ({
    url: String(c[0]),
    init: c[1] ?? {},
  }))
}

// Routes the section's fetches by URL, so the order of the three loads does not matter.
function stubRoutes(stub: Stub) {
  const booking = stub.booking ?? { vehicle_class: 'business', booking_source: 'website' }
  global.fetch = vi.fn().mockImplementation((url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET'
    if (url.endsWith('/assign') && method === 'POST') {
      return Promise.resolve(stub.post ?? { ok: true, status: 201, json: async () => ({ booking_status: 'assigned' }) })
    }
    if (url.endsWith('/vehicle') && method === 'PATCH') {
      return Promise.resolve(stub.patch ?? { ok: true, status: 200, json: async () => ({ ok: true }) })
    }
    if (url.endsWith('/assignment')) {
      return Promise.resolve({ ok: true, json: async () => ({ assignment: stub.assignment, booking }) })
    }
    if (url === '/api/admin/drivers') return Promise.resolve({ ok: true, json: async () => ({ data: stub.drivers ?? [] }) })
    if (url === '/api/admin/fleet') return Promise.resolve({ ok: true, json: async () => ({ vehicles: stub.vehicles ?? [] }) })
    return Promise.resolve({ ok: false, json: async () => ({}) })
  }) as unknown as typeof fetch
}

function assignedRow(extra: Record<string, unknown> = {}) {
  return {
    id: 'a1',
    driver_id: DRIVER,
    status: 'accepted',
    trip_token: '',
    trip_progress: null,
    trip_note: null,
    trip_progress_updated_at: null,
    drivers: { name: 'Test Driver', email: 'driver@example.com' },
    vehicle_id: null,
    fleet_vehicles: null,
    ...extra,
  }
}

describe('DriverAssignmentSection — Phase 53 prop evolution', () => {
  let originalFetch: typeof fetch

  beforeEach(() => {
    originalFetch = global.fetch
  })
  afterEach(() => {
    global.fetch = originalFetch
    vi.clearAllMocks()
  })

  it('returns null when bookingStatus is completed (D-01)', () => {
    const { container } = render(
      <DriverAssignmentSection bookingId="b1" bookingStatus="completed" />
    )
    expect(container.firstChild).toBeNull()
  })

  it('returns null when bookingStatus is cancelled (D-01)', () => {
    const { container } = render(
      <DriverAssignmentSection bookingId="b1" bookingStatus="cancelled" />
    )
    expect(container.firstChild).toBeNull()
  })

  it('returns null when bookingStatus is no_show (Phase 87 D-09: terminal)', () => {
    const { container } = render(
      <DriverAssignmentSection bookingId="b1" bookingStatus="no_show" />
    )
    expect(container.firstChild).toBeNull()
  })

  it('renders the Driver and vehicle section for confirmed bookings', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ drivers: [], assignment: null }),
    }) as unknown as typeof fetch
    render(<DriverAssignmentSection bookingId="b1" bookingStatus="confirmed" />)
    // CSS textTransform is not applied in jsdom — match case-insensitively
    await waitFor(() => expect(screen.getByText(/^driver and vehicle$/i)).toBeDefined())
    expect(screen.queryByText(/^driver$/i)).toBeNull()
  })

  it('renders the Driver and vehicle section for pending bookings', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ drivers: [], assignment: null }),
    }) as unknown as typeof fetch
    render(<DriverAssignmentSection bookingId="b1" bookingStatus="pending" />)
    await waitFor(() => expect(screen.getByText(/^driver and vehicle$/i)).toBeDefined())
  })

  it('shows Not assigned and an Assign driver button; the button opens the dialog (S6)', async () => {
    stubRoutes({ assignment: null })
    render(<DriverAssignmentSection bookingId="b1" bookingStatus="confirmed" />)
    expect(await screen.findByText('Not assigned')).toBeDefined()
    await userEvent.click(screen.getByRole('button', { name: 'Assign driver' }))
    expect(screen.getByRole('heading', { name: 'Assign driver' })).toBeDefined()
  })

  it('after a vehicle switch-off (assignment read answers null) the panel reads Not assigned and the dialog offers the released driver (98-20, WR-01)', async () => {
    stubRoutes({
      assignment: null,
      booking: { vehicle_class: 'business', booking_source: 'gnet', status: 'confirmed', driver_id: null },
      drivers: [{ id: DRIVER, name: 'Released Driver', active: true, phone: '+420111', default_vehicle_id: null }],
      vehicles: [E_CLASS],
    })
    render(<DriverAssignmentSection bookingId="b1" bookingStatus="confirmed" />)
    expect(await screen.findByText('Not assigned')).toBeDefined()
    expect(screen.queryByRole('button', { name: /Copy Trip Link/i })).toBeNull()
    expect(screen.queryByRole('button', { name: /Change vehicle/i })).toBeNull()
    expect(screen.queryByRole('button', { name: /Change driver/i })).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Assign driver' }))
    const dialog = screen.getByRole('dialog')
    await waitFor(() => expect(within(dialog).queryByText('Loading...')).toBeNull())
    expect(within(dialog).getByRole('option', { name: /Released Driver/ })).toBeDefined()
  })

  it('invokes onAssigned("assigned") after a successful POST through the dialog (D-06)', async () => {
    const onAssigned = vi.fn()
    stubRoutes({
      assignment: null,
      drivers: [{ id: DRIVER, name: 'Test Driver', active: true, phone: '+420111', default_vehicle_id: 'v-e1' }],
      vehicles: [E_CLASS],
      post: { ok: true, status: 201, json: async () => ({ assignment: { id: 'a1', driver_id: DRIVER }, booking_status: 'assigned' }) },
    })
    render(<DriverAssignmentSection bookingId="b1" bookingStatus="confirmed" onAssigned={onAssigned} />)
    await userEvent.click(await screen.findByRole('button', { name: 'Assign driver' }))
    const dialog = screen.getByRole('dialog')
    await waitFor(() => expect(within(dialog).queryByText('Loading...')).toBeNull())
    await userEvent.selectOptions(within(dialog).getByLabelText('Driver'), DRIVER)
    await userEvent.click(within(dialog).getByRole('button', { name: 'Assign driver' }))

    await waitFor(() => expect(onAssigned).toHaveBeenCalledWith('assigned'))
    expect(onAssigned).toHaveBeenCalledTimes(1)
    const post = fetchCalls().find((c) => c.url.endsWith('/assign'))
    expect(JSON.parse(post!.init.body as string)).toEqual({ driver_id: DRIVER, vehicle_id: 'v-e1' })
    // the dialog closed
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('does NOT invoke onAssigned when the POST fails, and keeps the dialog open with the error', async () => {
    const onAssigned = vi.fn()
    stubRoutes({
      assignment: null,
      drivers: [{ id: DRIVER, name: 'Test Driver', active: true, phone: '+420111', default_vehicle_id: 'v-e1' }],
      vehicles: [E_CLASS],
      post: { ok: false, status: 500, json: async () => ({ error: 'Server error' }) },
    })
    render(<DriverAssignmentSection bookingId="b1" bookingStatus="confirmed" onAssigned={onAssigned} />)
    await userEvent.click(await screen.findByRole('button', { name: 'Assign driver' }))
    const dialog = screen.getByRole('dialog')
    await waitFor(() => expect(within(dialog).queryByText('Loading...')).toBeNull())
    await userEvent.selectOptions(within(dialog).getByLabelText('Driver'), DRIVER)
    await userEvent.click(within(dialog).getByRole('button', { name: 'Assign driver' }))
    await within(dialog).findByText('Could not save. Check your connection and try again.')
    expect(onAssigned).not.toHaveBeenCalled()
  })

  it('renders Copy Trip Link in assigned mode and copies the trip URL (D-10b)', async () => {
    const driverId = '33333333-3333-3333-3333-333333333333'
    const tripToken = '44444444-4444-4444-4444-444444444444'
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        assignment: {
          id: 'a1',
          driver_id: driverId,
          status: 'pending',
          trip_token: tripToken,
          drivers: { name: 'Test Driver', email: 'driver@example.com' },
        },
      }),
    }) as unknown as typeof fetch

    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.assign(navigator, { clipboard: { writeText } })

    render(<DriverAssignmentSection bookingId="b1" bookingStatus="assigned" />)

    const copyBtn = await screen.findByRole('button', { name: /copy trip link/i })
    await userEvent.click(copyBtn)

    await waitFor(() => expect(writeText).toHaveBeenCalledWith(expect.stringMatching(/\/driver\/trip\//)))
    expect(writeText).toHaveBeenCalledWith(expect.stringContaining(tripToken))
    await waitFor(() => expect(screen.getByRole('button', { name: /copied!/i })).toBeDefined())
  })

  it('falls back to a selectable text field when clipboard copy fails (D-10b)', async () => {
    const driverId = '55555555-5555-5555-5555-555555555555'
    const tripToken = '66666666-6666-6666-6666-666666666666'
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        assignment: {
          id: 'a2',
          driver_id: driverId,
          status: 'pending',
          trip_token: tripToken,
          drivers: { name: 'Test Driver', email: 'driver@example.com' },
        },
      }),
    }) as unknown as typeof fetch

    const writeText = vi.fn().mockRejectedValue(new Error('denied'))
    Object.assign(navigator, { clipboard: { writeText } })

    render(<DriverAssignmentSection bookingId="b1" bookingStatus="assigned" />)

    const copyBtn = await screen.findByRole('button', { name: /copy trip link/i })
    await userEvent.click(copyBtn)

    await waitFor(() => expect(screen.getByText(/couldn.t copy/i)).toBeDefined())
    const input = screen.getByDisplayValue(new RegExp(`/driver/trip/${tripToken}`))
    expect(input).toBeDefined()
  })

  it('renders a labeled trip-progress badge distinct from the accept/decline badge when trip_progress is non-null (DTRIP-05)', async () => {
    const driverId = '77777777-7777-7777-7777-777777777777'
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        assignment: {
          id: 'a3',
          driver_id: driverId,
          status: 'accepted',
          trip_token: '',
          trip_progress: 'on_board',
          trip_note: null,
          trip_progress_updated_at: '2026-05-01T11:00:00Z',
          drivers: { name: 'Test Driver', email: 'driver@example.com' },
        },
      }),
    }) as unknown as typeof fetch

    render(<DriverAssignmentSection bookingId="b1" bookingStatus="assigned" />)

    await waitFor(() => expect(screen.getByText(/on board/i)).toBeDefined())
    // Distinct from the accept/decline StatusBadge, which renders the raw status
    expect(screen.getByText(/^accepted$/i)).toBeDefined()
    expect(screen.getByText(/^on board$/i)).toBeDefined()
  })

  it('renders the driver note text + an "Updated" line when trip_note is non-null (DTRIP-05/06)', async () => {
    const driverId = '99999999-9999-9999-9999-999999999999'
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        assignment: {
          id: 'a5',
          driver_id: driverId,
          status: 'accepted',
          trip_token: '',
          trip_progress: 'en_route',
          trip_note: 'Passenger running late',
          trip_progress_updated_at: '2026-05-01T11:00:00Z',
          drivers: { name: 'Test Driver', email: 'driver@example.com' },
        },
      }),
    }) as unknown as typeof fetch

    render(<DriverAssignmentSection bookingId="b1" bookingStatus="assigned" />)

    await waitFor(() => expect(screen.getByText(/passenger running late/i)).toBeDefined())
    expect(screen.getByText(/updated/i)).toBeDefined()
  })

  it('renders no note block when trip_note is null (DTRIP-05/06)', async () => {
    const driverId = '10101010-1010-1010-1010-101010101010'
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        assignment: {
          id: 'a6',
          driver_id: driverId,
          status: 'accepted',
          trip_token: '',
          trip_progress: 'en_route',
          trip_note: null,
          trip_progress_updated_at: null,
          drivers: { name: 'Test Driver', email: 'driver@example.com' },
        },
      }),
    }) as unknown as typeof fetch

    render(<DriverAssignmentSection bookingId="b1" bookingStatus="assigned" />)

    await waitFor(() => expect(screen.getByText(/en route/i)).toBeDefined())
    expect(screen.queryByText(/updated/i)).not.toBeInTheDocument()
  })

  it('renders no trip-progress badge when trip_progress is null (DTRIP-05)', async () => {
    const driverId = '88888888-8888-8888-8888-888888888888'
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        assignment: {
          id: 'a4',
          driver_id: driverId,
          status: 'pending',
          trip_token: '',
          trip_progress: null,
          trip_note: null,
          trip_progress_updated_at: null,
          drivers: { name: 'Test Driver', email: 'driver@example.com' },
        },
      }),
    }) as unknown as typeof fetch

    render(<DriverAssignmentSection bookingId="b1" bookingStatus="assigned" />)

    await waitFor(() => expect(screen.getByText(/^pending$/i)).toBeDefined())
    expect(screen.queryByText(/en route/i)).not.toBeInTheDocument()
    expect(screen.queryByText(/^arrived$/i)).not.toBeInTheDocument()
    expect(screen.queryByText(/on board/i)).not.toBeInTheDocument()
    expect(screen.queryByText(/^completed$/i)).not.toBeInTheDocument()
    expect(screen.queryByText(/no-show/i)).not.toBeInTheDocument()
  })
})

describe('DriverAssignmentSection - vehicle row and change modes (Phase 98 S6)', () => {
  let originalFetch: typeof fetch
  beforeEach(() => {
    originalFetch = global.fetch
  })
  afterEach(() => {
    global.fetch = originalFetch
    vi.clearAllMocks()
  })

  it('shows Change driver and no Reassign button', async () => {
    stubRoutes({ assignment: assignedRow() })
    render(<DriverAssignmentSection bookingId="b1" bookingStatus="assigned" />)
    expect(await screen.findByRole('button', { name: 'Change driver' })).toBeDefined()
    expect(screen.queryByRole('button', { name: /reassign/i })).toBeNull()
  })

  it('shows the full vehicle label, no chip for the booked class and Change vehicle', async () => {
    stubRoutes({ assignment: assignedRow({ vehicle_id: 'v-e1', fleet_vehicles: E_CLASS }) })
    render(<DriverAssignmentSection bookingId="b1" bookingStatus="assigned" />)
    expect(await screen.findByText('Mercedes-Benz E-Class, Black, 1AB 2345')).toBeDefined()
    expect(screen.queryByText('Upgrade')).toBeNull()
    expect(screen.queryByText('No vehicle')).toBeNull()
    expect(screen.getByRole('button', { name: 'Change vehicle' })).toBeDefined()
  })

  it('shows the Upgrade chip for a business booking on an S-Class', async () => {
    stubRoutes({ assignment: assignedRow({ vehicle_id: 'v-s1', fleet_vehicles: S_CLASS }) })
    render(<DriverAssignmentSection bookingId="b1" bookingStatus="assigned" />)
    expect(await screen.findByText('Mercedes-Benz S-Class, Grey, 3EF 4567')).toBeDefined()
    expect(screen.getByText('Upgrade')).toBeDefined()
  })

  it('no vehicle on a site booking: amber chip, Vehicle not chosen. and Choose vehicle, no GNet helper', async () => {
    stubRoutes({ assignment: assignedRow() })
    render(<DriverAssignmentSection bookingId="b1" bookingStatus="assigned" />)
    expect(await screen.findByText('No vehicle')).toBeDefined()
    expect(screen.getByText('Vehicle not chosen.')).toBeDefined()
    expect(screen.getByRole('button', { name: 'Choose vehicle' })).toBeDefined()
    expect(screen.queryByText(/GNet has no vehicle details/)).toBeNull()
  })

  it('a partner trip assigned before this phase shows the GNet helper line, and Choose vehicle opens the dialog', async () => {
    stubRoutes({
      assignment: assignedRow(),
      booking: { vehicle_class: 'business', booking_source: 'gnet' },
      vehicles: [E_CLASS],
    })
    render(<DriverAssignmentSection bookingId="b1" bookingStatus="assigned" />)
    expect(
      await screen.findByText('GNet has no vehicle details for this trip. Choose a vehicle to send them.'),
    ).toBeDefined()
    await userEvent.click(screen.getByRole('button', { name: 'Choose vehicle' }))
    expect(screen.getByRole('heading', { name: 'Change vehicle' })).toBeDefined()
  })

  it('Change vehicle PATCHes /vehicle, never calls /assign, refreshes the section and keeps the status quiet', async () => {
    const onAssigned = vi.fn()
    stubRoutes({
      assignment: assignedRow({ vehicle_id: 'v-e1', fleet_vehicles: E_CLASS }),
      vehicles: [E_CLASS, S_CLASS],
    })
    render(<DriverAssignmentSection bookingId="b1" bookingStatus="assigned" onAssigned={onAssigned} />)
    await userEvent.click(await screen.findByRole('button', { name: 'Change vehicle' }))
    const dialog = screen.getByRole('dialog')
    await waitFor(() => expect(within(dialog).queryByText('Loading...')).toBeNull())
    await userEvent.selectOptions(within(dialog).getByLabelText('Vehicle', { selector: 'select' }), 'v-s1')
    const before = fetchCalls().filter((c) => c.url.endsWith('/assignment')).length
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save vehicle' }))

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    const calls = fetchCalls()
    expect(calls.some((c) => c.url.endsWith('/assign'))).toBe(false)
    const patch = calls.find((c) => c.url.endsWith('/vehicle'))
    expect(patch?.init.method).toBe('PATCH')
    expect(JSON.parse(patch!.init.body as string)).toEqual({ vehicle_id: 'v-s1' })
    // the assignment was read again
    expect(calls.filter((c) => c.url.endsWith('/assignment')).length).toBe(before + 1)
    expect(onAssigned).not.toHaveBeenCalled()
  })

  it('Change driver: keeps the vehicle by default and POSTs the new driver with the kept vehicle id', async () => {
    const onAssigned = vi.fn()
    stubRoutes({
      assignment: assignedRow({ vehicle_id: 'v-e1', fleet_vehicles: E_CLASS }),
      drivers: [
        { id: DRIVER, name: 'Test Driver', active: true, phone: '+420111' },
        { id: 'other-driver', name: 'Other Driver', active: true, phone: '+420222' },
      ],
      vehicles: [E_CLASS],
      post: { ok: true, status: 201, json: async () => ({ booking_status: 'en_route' }) },
    })
    render(<DriverAssignmentSection bookingId="b1" bookingStatus="en_route" onAssigned={onAssigned} />)
    await userEvent.click(await screen.findByRole('button', { name: 'Change driver' }))
    const dialog = screen.getByRole('dialog')
    await waitFor(() => expect(within(dialog).queryByText('Loading...')).toBeNull())
    await userEvent.selectOptions(within(dialog).getByLabelText('Driver'), 'other-driver')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Change driver' }))
    await waitFor(() => expect(onAssigned).toHaveBeenCalledWith('en_route'))
    const post = fetchCalls().find((c) => c.url.endsWith('/assign'))
    expect(JSON.parse(post!.init.body as string)).toEqual({ driver_id: 'other-driver', vehicle_id: 'v-e1' })
  })
})

// Phase 100 plan 28 (S8, A-06, D-09): the mismatch of a test booking, and the flag handed to the dialog.
describe('DriverAssignmentSection - test booking (A-06)', () => {
  let originalFetch: typeof fetch
  beforeEach(() => {
    originalFetch = global.fetch
  })
  afterEach(() => {
    global.fetch = originalFetch
    vi.clearAllMocks()
  })

  const SENTENCE = 'This driver gets no notices about this TEST reservation. Change the driver to a test driver.'
  const REAL = { id: DRIVER, name: 'Test Driver', active: true, phone: '+420111', default_vehicle_id: null, is_test: false }
  const TESTER = { id: 'd-tina', name: 'Tina Tester', active: true, phone: '+420222', default_vehicle_id: null, is_test: true }

  // The drivers list is what the mismatch is read from, so every case waits until the dialog data has arrived.
  async function renderSection(stub: Stub, bookingIsTest: boolean | undefined) {
    stubRoutes(stub)
    render(<DriverAssignmentSection bookingId="b1" bookingStatus="assigned" bookingIsTest={bookingIsTest} />)
    await screen.findByRole('button', { name: 'Change driver' })
    await userEvent.click(screen.getByRole('button', { name: 'Change driver' }))
    const dialog = screen.getByRole('dialog')
    await waitFor(() => expect(within(dialog).queryByText('Loading...')).toBeNull())
    return dialog
  }

  it.each([
    ['a driver marked not test', REAL],
    ['a driver row without the field (before migration 121)', { ...REAL, is_test: undefined }],
    ['a switched-off driver who is not test', { ...REAL, active: false }],
  ])('a test booking with %s shows the chip and the sentence', async (_name, row) => {
    const dialog = await renderSection({ assignment: assignedRow(), drivers: [row, TESTER] }, true)
    expect(screen.getByText('Not a test driver')).toBeTruthy()
    const line = screen.getByTestId('assignment-test-mismatch')
    expect(line.textContent).toBe(SENTENCE)
    expect(line.getAttribute('role')).toBeNull()
    // the chip follows the driver's name; nothing is blocked
    const chip = screen.getByText('Not a test driver')
    const name = screen.getByText('Test Driver', { selector: 'span' })
    expect(name.compareDocumentPosition(chip) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    const sectionButtons = screen
      .getAllByRole('button', { name: 'Change driver' })
      .filter((b) => !dialog.contains(b)) as HTMLButtonElement[]
    expect(sectionButtons.map((b) => b.disabled)).toEqual([false])
  })

  it.each([
    ['a test booking with a test driver', { ...REAL, is_test: true }, true],
    ['a real booking with a real driver', REAL, false],
    ['a real booking with a test driver', { ...REAL, is_test: true }, false],
    ['a booking without the flag', REAL, undefined],
  ])('%s shows no chip and no sentence', async (_name, row, bookingIsTest) => {
    await renderSection({ assignment: assignedRow(), drivers: [row] }, bookingIsTest)
    expect(screen.queryByTestId('assignment-test-mismatch')).toBeNull()
    expect(screen.queryByText('Not a test driver')).toBeNull()
  })

  it('shows nothing for a driver who is not in the loaded list', async () => {
    await renderSection({ assignment: assignedRow(), drivers: [TESTER] }, true)
    expect(screen.queryByTestId('assignment-test-mismatch')).toBeNull()
  })

  it.each([
    ['still loading', () => new Promise(() => {})],
    ['failed', () => Promise.resolve({ ok: false, json: async () => ({}) })],
  ])('shows nothing while the drivers list is %s', async (_name, answer) => {
    stubRoutes({ assignment: assignedRow() })
    const routed = global.fetch
    global.fetch = vi.fn().mockImplementation((url: string, init?: RequestInit) =>
      url === '/api/admin/drivers' ? answer() : routed(url, init),
    ) as unknown as typeof fetch
    render(<DriverAssignmentSection bookingId="b1" bookingStatus="assigned" bookingIsTest />)
    await screen.findByRole('button', { name: 'Change driver' })
    expect(screen.queryByTestId('assignment-test-mismatch')).toBeNull()
    expect(screen.queryByText('Not a test driver')).toBeNull()
  })

  it('passes the flag to the dialog: a test booking is offered test drivers only', async () => {
    const dialog = await renderSection({ assignment: assignedRow(), drivers: [REAL, TESTER] }, true)
    expect(within(dialog).getByRole('option', { name: 'Tina Tester' })).toBeTruthy()
    expect(within(dialog).queryByRole('option', { name: 'Test Driver' })).toBeNull()
    expect(within(dialog).getByText('Test booking: only drivers marked Test driver are listed.')).toBeTruthy()
  })

  it('makes the same three requests as before, none with a query', async () => {
    stubRoutes({ assignment: assignedRow(), drivers: [REAL] })
    render(<DriverAssignmentSection bookingId="b1" bookingStatus="assigned" bookingIsTest />)
    await screen.findByTestId('assignment-test-mismatch')
    expect(fetchCalls().map((c) => c.url).sort()).toEqual([
      '/api/admin/bookings/b1/assignment',
      '/api/admin/drivers',
      '/api/admin/fleet',
    ])
  })

  it('the board picker hands the flag of its booking to the section', async () => {
    stubRoutes({ assignment: null, drivers: [REAL, TESTER] })
    render(
      <DriverPickerDialog
        booking={{ id: 'b1', booking_reference: 'PRE-TEST', status: 'confirmed', is_test: true }}
        onClose={() => {}}
        onAssigned={() => {}}
      />,
    )
    await userEvent.click(await screen.findByRole('button', { name: 'Assign driver' }))
    const select = (await screen.findByLabelText('Driver')) as HTMLSelectElement
    await waitFor(() => expect(within(select).queryByText('Loading...')).toBeNull())
    expect(Array.from(select.options).map((o) => o.value).filter(Boolean)).toEqual(['d-tina'])
  })
})

// Phase 100 plan 41 (UWR-07): the section tells the dialog that the driver list was never read.
describe('DriverAssignmentSection - the driver list could not be read', () => {
  let originalFetch: typeof fetch
  beforeEach(() => {
    originalFetch = global.fetch
  })
  afterEach(() => {
    global.fetch = originalFetch
    vi.clearAllMocks()
  })

  const FAILED = 'Could not load the drivers. Close this window and open the booking again.'

  async function openAssignDialog(answer: () => Promise<unknown>) {
    stubRoutes({ assignment: null })
    const routed = global.fetch
    global.fetch = vi.fn().mockImplementation((url: string, init?: RequestInit) =>
      url === '/api/admin/drivers' ? answer() : routed(url, init),
    ) as unknown as typeof fetch
    render(<DriverAssignmentSection bookingId="b1" bookingStatus="confirmed" bookingIsTest />)
    await userEvent.click(await screen.findByRole('button', { name: 'Assign driver' }))
    const dialog = screen.getByRole('dialog')
    await waitFor(() => expect(within(dialog).queryByText('Loading...')).toBeNull())
    return dialog
  }

  it.each([
    ['answers 500', () => Promise.resolve({ ok: false, status: 500, json: async () => ({}) })],
    ['throws', () => Promise.reject(new Error('offline'))],
    ['answers 200 with a body that is not JSON', () => Promise.resolve({ ok: true, json: () => Promise.reject(new Error('bad')) })],
  ])('the drivers request %s: the dialog says the list could not be loaded', async (_name, answer) => {
    const dialog = await openAssignDialog(answer)
    expect(within(dialog).getByText(FAILED)).toBeTruthy()
    expect(within(dialog).getByRole('option', { name: 'Drivers unavailable' })).toBeTruthy()
    expect(within(dialog).queryByText('No driver is marked Test driver.')).toBeNull()
  })

  it('the drivers request answers 200 with no test driver: the dialog says nobody is marked', async () => {
    const dialog = await openAssignDialog(() => Promise.resolve({ ok: true, json: async () => ({ data: [] }) }))
    expect(within(dialog).queryByText(FAILED)).toBeNull()
    expect(within(dialog).getByText('No driver is marked Test driver.')).toBeTruthy()
  })
})

// Phase 100 plan 41 (UIN-05): the section reads the drivers again when the dialog says its list is old.
describe('DriverAssignmentSection - a fresh driver list after a refusal by the rule', () => {
  let originalFetch: typeof fetch
  beforeEach(() => {
    originalFetch = global.fetch
  })
  afterEach(() => {
    global.fetch = originalFetch
    vi.clearAllMocks()
  })

  const REFUSAL = 'This driver is a test driver and cannot take a real booking.'
  const ANN = { id: 'd-ann', name: 'Ann', active: true, phone: '+420111', default_vehicle_id: null }
  const BOB = { id: 'd-bob', name: 'Bob', active: true, phone: '+420222', default_vehicle_id: null }
  const list = (data: unknown[]) => () => Promise.resolve({ ok: true, json: async () => ({ data }) })

  // The first read of the drivers answers Ann and Bob; `second` answers every later one.
  async function refusedAssignment(second: () => Promise<unknown>) {
    stubRoutes({
      assignment: null,
      vehicles: [E_CLASS],
      post: { ok: false, status: 422, json: async () => ({ error: 'test_driver_not_allowed' }) },
    })
    const routed = global.fetch
    let reads = 0
    global.fetch = vi.fn().mockImplementation((url: string, init?: RequestInit) => {
      if (url !== '/api/admin/drivers') return routed(url, init)
      reads += 1
      return reads === 1 ? list([ANN, BOB])() : second()
    }) as unknown as typeof fetch
    render(<DriverAssignmentSection bookingId="b1" bookingStatus="confirmed" />)
    await userEvent.click(await screen.findByRole('button', { name: 'Assign driver' }))
    const dialog = screen.getByRole('dialog')
    await waitFor(() => expect(within(dialog).queryByText('Loading...')).toBeNull())
    await userEvent.selectOptions(within(dialog).getByLabelText('Driver'), 'd-ann')
    await userEvent.click(within(dialog).getByRole('radio', { name: 'Choose another vehicle' }))
    await userEvent.selectOptions(within(dialog).getByLabelText('Vehicle', { selector: 'select' }), 'v-e1')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Assign driver' }))
    await within(dialog).findByText(REFUSAL)
    await waitFor(() => expect(reads).toBe(2))
    return dialog
  }

  function offered(dialog: HTMLElement) {
    const select = within(dialog).getByLabelText('Driver') as HTMLSelectElement
    return { select, ids: Array.from(select.options).map((o) => o.value).filter(Boolean) }
  }

  it('reads the drivers again and keeps the dialog, its vehicle choice and its error line', async () => {
    const dialog = await refusedAssignment(list([{ ...ANN, is_test: true }, BOB]))
    await waitFor(() => expect(offered(dialog).ids).toEqual(['d-bob']))
    expect(offered(dialog).select.value).toBe('')
    expect(screen.getByRole('dialog')).toBe(dialog)
    expect(within(dialog).getByText(REFUSAL)).toBeTruthy()
    expect((within(dialog).getByLabelText('Vehicle', { selector: 'select' }) as HTMLSelectElement).value).toBe('v-e1')
    expect((within(dialog).getByRole('button', { name: 'Assign driver' }) as HTMLButtonElement).disabled).toBe(true)
    // only the drivers are read again
    expect(fetchCalls().filter((c) => c.url.endsWith('/assign'))).toHaveLength(1)
  })

  it.each([
    ['answers 500', () => Promise.resolve({ ok: false, status: 500, json: async () => ({}) })],
    ['throws', () => Promise.reject(new Error('offline'))],
  ])('a second read that %s keeps the list that was on screen', async (_name, second) => {
    const dialog = await refusedAssignment(second)
    expect(offered(dialog).ids).toEqual(['d-ann', 'd-bob'])
    expect(offered(dialog).select.value).toBe('d-ann')
    expect(offered(dialog).select.disabled).toBe(false)
    expect(within(dialog).queryByText('Drivers unavailable')).toBeNull()
    expect(within(dialog).queryByText(/Could not load the drivers/)).toBeNull()
  })
})
