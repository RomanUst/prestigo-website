import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, waitFor, within, fireEvent } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import FleetPage from '@/app/(internal)/admin/(dashboard)/fleet/page'
import FleetTable, { defaultForText } from '@/components/admin/fleet/FleetTable'
import type { FleetRow } from '@/components/admin/fleet/fleet-ui'

// Phase 98 plan 98-10 (S1, S2, S3; D-03, D-04, D-05): the Fleet page, the vehicle form and the switch-off dialog.
// All network calls are stubbed by URL and method; nothing here touches Supabase.

const IDS = {
  e1: '11111111-1111-4111-8111-111111111111',
  s1: '22222222-2222-4222-8222-222222222222',
  v1: '33333333-3333-4333-8333-333333333333',
  off: '44444444-4444-4444-8444-444444444444',
}

function vehicle(over: Partial<FleetRow> & { id: string }): FleetRow {
  return {
    make: 'Mercedes-Benz',
    model: 'E-Class',
    color: 'Black',
    plate: '1AB 2345',
    year: null,
    vehicle_class: 'business',
    active: true,
    defaultFor: [],
    futureTripCount: 0,
    ...over,
  }
}

const E_CLASS = vehicle({ id: IDS.e1, defaultFor: [{ id: 'd1', name: 'Ana Novak' }] })
const S_CLASS = vehicle({
  id: IDS.s1,
  model: 'S-Class',
  plate: '2CD 3456',
  vehicle_class: 'first_class',
  year: 2024,
  defaultFor: [
    { id: 'd2', name: 'Ben' },
    { id: 'd3', name: 'Cora' },
    { id: 'd4', name: 'Dan' },
  ],
  futureTripCount: 2,
})
const V_OFF = vehicle({ id: IDS.off, model: 'V-Class', plate: '3EF 4567', vehicle_class: 'business_van', active: false })

type Handler = (url: string, init?: RequestInit) => Response | Promise<Response>

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

let fetchMock: ReturnType<typeof vi.fn>
let fleetBody: { vehicles: FleetRow[] }
let driversBody: { data: Array<{ id: string; name: string; default_vehicle_id?: string | null }> }
let extra: Handler | null

beforeEach(() => {
  fleetBody = { vehicles: [V_OFF, S_CLASS, E_CLASS] }
  driversBody = {
    data: [
      { id: 'd1', name: 'Ana Novak', default_vehicle_id: IDS.e1 },
      { id: 'd5', name: 'Eva Kral', default_vehicle_id: IDS.s1 },
      { id: 'd6', name: 'Finn Roth', default_vehicle_id: null },
    ],
  }
  extra = null
  fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    const method = (init?.method ?? 'GET').toUpperCase()
    if (extra) {
      const hit = await extra(`${method} ${url}`, init)
      if (hit) return hit
    }
    if (method === 'GET' && url === '/api/admin/fleet') return json(fleetBody)
    if (method === 'GET' && url === '/api/admin/drivers') return json(driversBody)
    return json({ error: 'unexpected' }, 500)
  })
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

function calls(prefix: string): Array<[string, RequestInit | undefined]> {
  return fetchMock.mock.calls
    .filter(([input, init]) => `${((init as RequestInit | undefined)?.method ?? 'GET').toUpperCase()} ${String(input)}`.startsWith(prefix))
    .map(([input, init]) => [String(input), init as RequestInit | undefined])
}

async function renderTable() {
  const utils = render(<FleetTable />)
  await waitFor(() => expect(screen.queryByText('Loading...')).toBeNull())
  return utils
}

describe('Fleet page (S1)', () => {
  it('renders the heading, the subtitle and the table', async () => {
    render(<FleetPage />)
    expect(screen.getByRole('heading', { level: 1, name: 'Fleet' })).toBeTruthy()
    expect(screen.getByText('The cars you drive. Pick a default car on each driver, and a car for every trip.')).toBeTruthy()
    await waitFor(() => expect(screen.getByTestId(`fleet-row-${IDS.e1}`)).toBeTruthy())
  })

  it('shows a Loading... row inside the table until the list arrives', async () => {
    let release: (r: Response) => void = () => {}
    extra = (key) =>
      key === 'GET /api/admin/fleet' ? new Promise<Response>((resolve) => (release = resolve)) : (undefined as never)
    render(<FleetTable />)
    const loading = screen.getByText('Loading...')
    expect(loading.closest('table')).not.toBeNull()
    release(json(fleetBody))
    await waitFor(() => expect(screen.queryByText('Loading...')).toBeNull())
  })

  it('has the five column headers and a hidden Actions header', async () => {
    await renderTable()
    for (const name of ['Vehicle', 'Plate', 'Colour', 'Class', 'Default for', 'Actions']) {
      expect(screen.getByRole('columnheader', { name })).toBeTruthy()
    }
  })

  it('lists active vehicles first, a Switched off chip on off rows, class labels and driver names', async () => {
    await renderTable()
    const rowIds = screen.getAllByTestId(/^fleet-row-/).map((r) => r.getAttribute('data-testid'))
    expect(rowIds).toEqual([`fleet-row-${IDS.e1}`, `fleet-row-${IDS.s1}`, `fleet-row-${IDS.off}`])

    const off = screen.getByTestId(`fleet-row-${IDS.off}`)
    expect(within(off).getByText('Switched off')).toBeTruthy()
    expect(within(off).getByText('Business Van')).toBeTruthy()
    expect(within(off).getByRole('button', { name: /Switch on/ })).toBeTruthy()
    expect(within(off).getByRole('button', { name: /Edit vehicle/ })).toBeTruthy()

    const e = screen.getByTestId(`fleet-row-${IDS.e1}`)
    expect(within(e).queryByText('Switched off')).toBeNull()
    expect(within(e).getByText('Ana Novak')).toBeTruthy()
    expect(within(e).getByText('Business')).toBeTruthy()
    // A vehicle with no year shows nothing in place of the year; one with a year shows it.
    expect(within(e).queryByText('2024')).toBeNull()
    expect(within(screen.getByTestId(`fleet-row-${IDS.s1}`)).getByText('2024')).toBeTruthy()
  })

  it('shows two names and +N with a title listing all', async () => {
    await renderTable()
    const cell = screen.getByText('Ben, Cora +1')
    expect(cell.getAttribute('title')).toBe('Ben, Cora, Dan')
    expect(defaultForText([])).toBe('')
    expect(defaultForText(['A'])).toBe('A')
    expect(defaultForText(['A', 'B'])).toBe('A, B')
    expect(defaultForText(['A', 'B', 'C', 'D'])).toBe('A, B +2')
  })

  it('shows a muted dash when no driver has the vehicle as default', async () => {
    fleetBody = { vehicles: [vehicle({ id: IDS.e1 })] }
    await renderTable()
    const cells = within(screen.getByTestId(`fleet-row-${IDS.e1}`)).getAllByRole('cell')
    expect(cells[4].textContent).toBe('-')
  })

  it('keeps the table inside a bordered scrolling wrapper (375px: the page does not scroll sideways)', async () => {
    await renderTable()
    const wrapper = screen.getByRole('table').parentElement as HTMLElement
    expect(wrapper.style.overflowX).toBe('auto')
    expect(wrapper.style.border).toContain('1px solid')
  })

  it('wraps long make and model text instead of widening the page', async () => {
    fleetBody = { vehicles: [vehicle({ id: IDS.e1, make: 'M'.repeat(50), model: 'X'.repeat(50) })] }
    await renderTable()
    const cell = within(screen.getByTestId(`fleet-row-${IDS.e1}`)).getAllByRole('cell')[0]
    expect(cell.style.overflowWrap).toBe('anywhere')
  })

  it('renders the empty box with the Add vehicle button inside', async () => {
    fleetBody = { vehicles: [] }
    await renderTable()
    const heading = screen.getByText('No vehicles yet')
    expect(screen.getByText('Add your cars here first. Then pick a default car on each driver card and a car for every trip.')).toBeTruthy()
    const box = heading.closest('td') as HTMLElement
    expect(within(box).getByRole('button', { name: 'Add vehicle' })).toBeTruthy()
  })

  it('shows the load error with Refresh fleet, and retries', async () => {
    fetchMock.mockImplementationOnce(async () => json({ error: 'x' }, 500))
    const user = userEvent.setup()
    render(<FleetTable />)
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain('Could not load the fleet. Refresh to retry.')
    await user.click(screen.getByRole('button', { name: 'Refresh fleet' }))
    await waitFor(() => expect(screen.getByTestId(`fleet-row-${IDS.e1}`)).toBeTruthy())
    expect(screen.queryByText('Could not load the fleet. Refresh to retry.')).toBeNull()
  })
})

describe('Vehicle form (S2)', () => {
  async function openAdd() {
    const user = userEvent.setup()
    await renderTable()
    await user.click(screen.getAllByRole('button', { name: 'Add vehicle' })[0])
    const dialog = await screen.findByRole('dialog')
    return { user, dialog }
  }

  async function fillValid(user: ReturnType<typeof userEvent.setup>) {
    await user.type(screen.getByLabelText('Make'), 'Mercedes-Benz')
    await user.type(screen.getByLabelText('Model'), 'V-Class')
    await user.type(screen.getByLabelText('Colour'), 'Grey')
    await user.type(screen.getByLabelText('Plate'), '  4gh 5678')
    await user.selectOptions(screen.getByLabelText('Class'), 'business_van')
  }

  it('opens the Add vehicle modal with the labels, placeholders and helpers of the contract', async () => {
    const { dialog } = await openAdd()
    expect(within(dialog).getByRole('heading', { name: 'Add vehicle' })).toBeTruthy()
    for (const label of ['Make', 'Model', 'Colour', 'Plate', 'Year', 'Class']) {
      expect(within(dialog).getByLabelText(label)).toBeTruthy()
    }
    expect((screen.getByLabelText('Make') as HTMLInputElement).placeholder).toBe('Mercedes-Benz')
    expect((screen.getByLabelText('Plate') as HTMLInputElement).placeholder).toBe('1AB 2345')
    expect(screen.getByText('Shown to the client in the reminder emails and sent to the partner.')).toBeTruthy()
    expect(screen.getByText('Optional. Sent to the partner when filled in.')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Discard changes' })).toBeTruthy()
    expect((screen.getByLabelText('Make') as HTMLInputElement).maxLength).toBe(50)
    expect((screen.getByLabelText('Colour') as HTMLInputElement).maxLength).toBe(30)
    expect((screen.getByLabelText('Plate') as HTMLInputElement).maxLength).toBe(16)
    const options = within(screen.getByLabelText('Class')).getAllByRole('option').map((o) => o.textContent)
    expect(options).toEqual(['Choose a class', 'Business', 'First Class', 'Business Van'])
  })

  it('normalises the plate on blur', async () => {
    const { user } = await openAdd()
    const plate = screen.getByLabelText('Plate') as HTMLInputElement
    await user.type(plate, '  1ab 2345')
    await user.tab()
    expect(plate.value).toBe('1AB 2345')
  })

  it('shows the required messages under each field after submit and sends nothing', async () => {
    const { user, dialog } = await openAdd()
    await user.click(within(dialog).getByRole('button', { name: 'Add vehicle' }))
    expect(await screen.findByText('Make is required.')).toBeTruthy()
    expect(screen.getByText('Model is required.')).toBeTruthy()
    expect(screen.getByText('Colour is required.')).toBeTruthy()
    expect(screen.getByText('Plate is required.')).toBeTruthy()
    expect(screen.getByText('Choose a class.')).toBeTruthy()
    expect(calls('POST')).toHaveLength(0)
  })

  it('refuses a plate with bad characters and a year out of range', async () => {
    const { user } = await openAdd()
    await user.type(screen.getByLabelText('Plate'), 'AB#12')
    await user.tab()
    expect(screen.getByText('Use letters, digits, spaces and hyphens, up to 16 characters.')).toBeTruthy()
    await user.type(screen.getByLabelText('Year'), '1980')
    await user.tab()
    expect(screen.getByText(/^Enter a four-digit year from 1990 to \d{4}\.$/)).toBeTruthy()
  })

  it('accepts digits only in the year field', async () => {
    const { user } = await openAdd()
    const year = screen.getByLabelText('Year') as HTMLInputElement
    await user.type(year, '20a2b4')
    expect(year.value).toBe('2024')
  })

  it('lists the drivers as checkboxes with the current default of another car', async () => {
    const { dialog } = await openAdd()
    await within(dialog).findByLabelText('Finn Roth')
    expect(within(dialog).getByText('Default for drivers')).toBeTruthy()
    expect(within(dialog).getByLabelText('Ana Novak currently E-Class · 1AB 2345')).toBeTruthy()
    expect(within(dialog).queryByText('Saving replaces the current default of these drivers.')).toBeNull()
    fireEvent.click(within(dialog).getByLabelText('Eva Kral currently S-Class · 2CD 3456'))
    expect(within(dialog).getByText('Saving replaces the current default of these drivers.')).toBeTruthy()
  })

  it('shows No active drivers. and leaves default_driver_ids out of the body when the roster is empty', async () => {
    driversBody = { data: [] }
    let body: Record<string, unknown> | null = null
    extra = (key, init) => {
      if (key === 'POST /api/admin/fleet') {
        body = JSON.parse(String(init?.body))
        return json({ vehicle: vehicle({ id: IDS.v1, model: 'V-Class' }), defaultFor: [] }, 201)
      }
      return undefined as never
    }
    const { user, dialog } = await openAdd()
    expect(await within(dialog).findByText('No active drivers.')).toBeTruthy()
    await fillValid(user)
    await user.click(within(dialog).getByRole('button', { name: 'Add vehicle' }))
    await waitFor(() => expect(body).not.toBeNull())
    expect(body).not.toHaveProperty('default_driver_ids')
  })

  it('saves a vehicle with no year: closes the modal, inserts the row without a refetch, year left out as null', async () => {
    let body: Record<string, unknown> | null = null
    extra = (key, init) => {
      if (key === 'POST /api/admin/fleet') {
        body = JSON.parse(String(init?.body))
        return json(
          {
            vehicle: vehicle({ id: IDS.v1, model: 'V-Class', plate: '4GH 5678', color: 'Grey', vehicle_class: 'business_van' }),
            defaultFor: [{ id: 'd6', name: 'Finn Roth' }],
          },
          201,
        )
      }
      return undefined as never
    }
    const { user, dialog } = await openAdd()
    await fillValid(user)
    await user.click(await within(dialog).findByLabelText('Finn Roth'))
    await user.click(within(dialog).getByRole('button', { name: 'Add vehicle' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())

    expect(body).toMatchObject({
      make: 'Mercedes-Benz',
      model: 'V-Class',
      color: 'Grey',
      plate: '4GH 5678',
      year: null,
      vehicle_class: 'business_van',
      default_driver_ids: ['d6'],
    })
    const row = screen.getByTestId(`fleet-row-${IDS.v1}`)
    expect(within(row).getByText('Finn Roth')).toBeTruthy()
    // No refetch of the list.
    expect(calls('GET /api/admin/fleet')).toHaveLength(1)
  })

  it('removes a ticked driver from the Default for list of the other vehicle', async () => {
    extra = (key) =>
      key === 'POST /api/admin/fleet'
        ? json({ vehicle: vehicle({ id: IDS.v1, model: 'V-Class', plate: '4GH 5678' }), defaultFor: [{ id: 'd1', name: 'Ana Novak' }] }, 201)
        : (undefined as never)
    const { user, dialog } = await openAdd()
    await fillValid(user)
    await user.click(await within(dialog).findByLabelText('Ana Novak currently E-Class · 1AB 2345'))
    await user.click(within(dialog).getByRole('button', { name: 'Add vehicle' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    const eRow = screen.getByTestId(`fleet-row-${IDS.e1}`)
    expect(within(eRow).queryByText('Ana Novak')).toBeNull()
    expect(within(screen.getByTestId(`fleet-row-${IDS.v1}`)).getByText('Ana Novak')).toBeTruthy()
  })

  it('shows the duplicate plate error under the plate field and keeps the input', async () => {
    extra = (key) => (key === 'POST /api/admin/fleet' ? json({ error: 'duplicate_plate' }, 409) : (undefined as never))
    const { user, dialog } = await openAdd()
    await fillValid(user)
    await user.click(within(dialog).getByRole('button', { name: 'Add vehicle' }))
    const message = await screen.findByText('A vehicle with this plate already exists.')
    expect(message.id).toBe('fleet-plate-error')
    expect(screen.getByLabelText('Plate').getAttribute('aria-describedby')).toContain('fleet-plate-error')
    expect((screen.getByLabelText('Make') as HTMLInputElement).value).toBe('Mercedes-Benz')
    expect(screen.getByRole('dialog')).toBeTruthy()
  })

  it('shows the save error above the buttons with the input kept', async () => {
    extra = (key) => (key === 'POST /api/admin/fleet' ? json({ error: 'DB insert failed' }, 500) : (undefined as never))
    const { user, dialog } = await openAdd()
    await fillValid(user)
    await user.click(within(dialog).getByRole('button', { name: 'Add vehicle' }))
    expect((await screen.findByText('Could not save the vehicle. Check your connection and try again.')).getAttribute('role')).toBe('alert')
    expect((screen.getByLabelText('Model') as HTMLInputElement).value).toBe('V-Class')
  })

  it('reads Saving... and cannot be dismissed while the request is pending; a second click sends nothing', async () => {
    let release: (r: Response) => void = () => {}
    extra = (key) =>
      key === 'POST /api/admin/fleet' ? new Promise<Response>((resolve) => (release = resolve)) : (undefined as never)
    const { user, dialog } = await openAdd()
    await fillValid(user)
    const submit = within(dialog).getByRole('button', { name: 'Add vehicle' })
    await user.click(submit)
    await waitFor(() => expect(within(dialog).getByRole('button', { name: 'Saving...' })).toBeTruthy())
    await user.click(within(dialog).getByRole('button', { name: 'Saving...' }))
    fireEvent.keyDown(document, { key: 'Escape' })
    fireEvent.click(screen.getByRole('dialog'))
    expect(screen.getByRole('dialog')).toBeTruthy()
    expect(calls('POST /api/admin/fleet')).toHaveLength(1)
    release(json({ vehicle: vehicle({ id: IDS.v1, model: 'V-Class', plate: '4GH 5678' }), defaultFor: [] }, 201))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('warns when the vehicle was saved but the default drivers could not be linked', async () => {
    extra = (key) =>
      key === 'POST /api/admin/fleet'
        ? json({ vehicle: vehicle({ id: IDS.v1, model: 'V-Class', plate: '4GH 5678' }), defaultFor: [], warning: 'default_drivers_failed' }, 201)
        : (undefined as never)
    const { user, dialog } = await openAdd()
    await fillValid(user)
    await user.click(within(dialog).getByRole('button', { name: 'Add vehicle' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(screen.getByRole('status').textContent).toContain('default drivers could not be linked')
    expect(screen.getByTestId(`fleet-row-${IDS.v1}`)).toBeTruthy()
  })

  it('edit: a vehicle on future trips has the class locked with the helper and the partner warning', async () => {
    const user = userEvent.setup()
    await renderTable()
    const row = screen.getByTestId(`fleet-row-${IDS.s1}`)
    await user.click(within(row).getByRole('button', { name: /Edit vehicle/ }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByRole('heading', { name: 'Edit vehicle' })).toBeTruthy()
    const cls = within(dialog).getByLabelText('Class') as HTMLSelectElement
    expect(cls.disabled).toBe(true)
    expect(cls.value).toBe('first_class')
    expect(within(dialog).getByText('The class cannot change while the vehicle is on future trips. Move those trips to another vehicle first.')).toBeTruthy()
    expect(within(dialog).getByText('Partners already told about this car keep the old details until the trip is next updated.')).toBeTruthy()
    expect(within(dialog).getByRole('button', { name: 'Save changes' })).toBeTruthy()
  })

  it('edit: a vehicle on no trip has an enabled class and no partner warning; save sends a PATCH with the class', async () => {
    let seen: { url: string; body: Record<string, unknown> } | null = null
    extra = (key, init) => {
      if (key === `PATCH /api/admin/fleet/${IDS.e1}`) {
        seen = { url: key, body: JSON.parse(String(init?.body)) }
        return json({ vehicle: { ...E_CLASS, color: 'White' }, defaultFor: [{ id: 'd1', name: 'Ana Novak' }] })
      }
      return undefined as never
    }
    const user = userEvent.setup()
    await renderTable()
    await user.click(within(screen.getByTestId(`fleet-row-${IDS.e1}`)).getByRole('button', { name: /Edit vehicle/ }))
    const dialog = await screen.findByRole('dialog')
    expect((within(dialog).getByLabelText('Class') as HTMLSelectElement).disabled).toBe(false)
    expect(within(dialog).queryByText(/Partners already told/)).toBeNull()
    const colour = within(dialog).getByLabelText('Colour')
    await user.clear(colour)
    await user.type(colour, 'White')
    await within(dialog).findByLabelText('Finn Roth')
    await user.click(within(dialog).getByRole('button', { name: 'Save changes' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(seen).not.toBeNull()
    expect(seen!.body).toMatchObject({ color: 'White', vehicle_class: 'business', default_driver_ids: ['d1'] })
    expect(within(screen.getByTestId(`fleet-row-${IDS.e1}`)).getByText('White')).toBeTruthy()
    // The trip count of the row survives the save (the PATCH answer does not carry it).
    expect(calls('GET /api/admin/fleet')).toHaveLength(1)
  })

  it('edit: the locked class is not sent in the PATCH body', async () => {
    let body: Record<string, unknown> | null = null
    extra = (key, init) => {
      if (key === `PATCH /api/admin/fleet/${IDS.s1}`) {
        body = JSON.parse(String(init?.body))
        return json({ vehicle: S_CLASS, defaultFor: S_CLASS.defaultFor })
      }
      return undefined as never
    }
    const user = userEvent.setup()
    await renderTable()
    await user.click(within(screen.getByTestId(`fleet-row-${IDS.s1}`)).getByRole('button', { name: /Edit vehicle/ }))
    const dialog = await screen.findByRole('dialog')
    await within(dialog).findByLabelText('Finn Roth')
    await user.click(within(dialog).getByRole('button', { name: 'Save changes' }))
    await waitFor(() => expect(body).not.toBeNull())
    expect(body).not.toHaveProperty('vehicle_class')
  })

  it('edit: a switched-off vehicle does not offer default drivers', async () => {
    const user = userEvent.setup()
    await renderTable()
    await user.click(within(screen.getByTestId(`fleet-row-${IDS.off}`)).getByRole('button', { name: /Edit vehicle/ }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).queryByText('Default for drivers')).toBeNull()
  })
})

describe('Switch on (S1)', () => {
  it('sends {active:true} at once, flips the row and announces it', async () => {
    let body: Record<string, unknown> | null = null
    extra = (key, init) => {
      if (key === `PATCH /api/admin/fleet/${IDS.off}`) {
        body = JSON.parse(String(init?.body))
        return json({ vehicle: { ...V_OFF, active: true }, defaultFor: [] })
      }
      return undefined as never
    }
    const user = userEvent.setup()
    await renderTable()
    await user.click(within(screen.getByTestId(`fleet-row-${IDS.off}`)).getByRole('button', { name: /Switch on/ }))
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe('Vehicle switched on.'))
    expect(body).toEqual({ active: true })
    const row = screen.getByTestId(`fleet-row-${IDS.off}`)
    expect(within(row).queryByText('Switched off')).toBeNull()
    expect(within(row).queryByRole('button', { name: /Switch on/ })).toBeNull()
  })

  it('shows the error and keeps the row off when the request fails', async () => {
    extra = (key) => (key === `PATCH /api/admin/fleet/${IDS.off}` ? json({ error: 'x' }, 500) : (undefined as never))
    const user = userEvent.setup()
    await renderTable()
    await user.click(within(screen.getByTestId(`fleet-row-${IDS.off}`)).getByRole('button', { name: /Switch on/ }))
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe('Could not switch the vehicle on. Try again.'))
    expect(within(screen.getByTestId(`fleet-row-${IDS.off}`)).getByText('Switched off')).toBeTruthy()
  })
})

describe('Switch-off dialog (S3, D-05)', () => {
  const TRIP_GNET = {
    bookingId: 'b1',
    reference: 'GN-1001',
    pickupDate: '2026-12-24',
    pickupTime: '10:30:00',
    driverName: 'Ana Novak',
    source: 'gnet',
    result: 'back_to_confirmed',
  }
  const TRIP_SITE = {
    bookingId: 'b2',
    reference: 'PR-2002',
    pickupDate: '2026-12-25',
    pickupTime: '08:15:00',
    driverName: 'Ben',
    source: 'site',
    result: 'status_unchanged',
  }

  function stubPreview(preview: unknown, status = 200) {
    extra = (key, init) => {
      if (key === `GET /api/admin/fleet/${IDS.e1}/trips`) return json(preview, status)
      if (key === `PATCH /api/admin/fleet/${IDS.e1}` && patchHandler) return patchHandler(init)
      return undefined as never
    }
  }

  let patchHandler: ((init?: RequestInit) => Response | Promise<Response>) | null = null
  beforeEach(() => {
    patchHandler = null
  })

  async function openSwitchOff() {
    const user = userEvent.setup()
    await renderTable()
    await user.click(within(screen.getByTestId(`fleet-row-${IDS.e1}`)).getByRole('button', { name: /^Switch off / }))
    const dialog = await screen.findByRole('dialog')
    return { user, dialog }
  }

  it('opens "Switch off {Short label}?" with the loading line and the confirm button disabled until the list loads', async () => {
    let release: (r: Response) => void = () => {}
    extra = (key) =>
      key === `GET /api/admin/fleet/${IDS.e1}/trips` ? new Promise<Response>((resolve) => (release = resolve)) : (undefined as never)
    const { dialog } = await openSwitchOff()
    expect(within(dialog).getByRole('heading', { name: 'Switch off E-Class · 1AB 2345?' })).toBeTruthy()
    expect(within(dialog).getByText('Checking trips that use this vehicle...')).toBeTruthy()
    expect((within(dialog).getByRole('button', { name: 'Switch off' }) as HTMLButtonElement).disabled).toBe(true)
    release(json({ trips: [], started: [], defaultDrivers: [] }))
    await waitFor(() => expect(within(dialog).queryByText('Checking trips that use this vehicle...')).toBeNull())
    expect((within(dialog).getByRole('button', { name: 'Switch off' }) as HTMLButtonElement).disabled).toBe(false)
  })

  it('no trips: the short body, no table, buttons Keep vehicle and Switch off', async () => {
    stubPreview({ trips: [], started: [], defaultDrivers: [] })
    const { dialog } = await openSwitchOff()
    expect(await within(dialog).findByText('The vehicle will no longer be offered when you assign a trip. Finished trips keep it.')).toBeTruthy()
    expect(within(dialog).queryByRole('table')).toBeNull()
    expect(within(dialog).getByRole('button', { name: 'Keep vehicle' })).toBeTruthy()
    expect(within(dialog).getByRole('button', { name: 'Switch off' })).toBeTruthy()
  })

  it('two trips: count line, consequence, partner note, table rows with results and the GNet chip, default line', async () => {
    stubPreview({ trips: [TRIP_GNET, TRIP_SITE], started: [], defaultDrivers: ['Ana Novak', 'Eva Kral'] })
    const { dialog } = await openSwitchOff()
    expect(await within(dialog).findByText('2 trips use this vehicle and have not started.')).toBeTruthy()
    expect(within(dialog).getByText(/^If you switch it off, each trip loses its driver and vehicle/)).toBeTruthy()
    expect(within(dialog).getByText('Partner trips: nothing is sent to GNet now. The next assignment sends the new driver and vehicle.')).toBeTruthy()
    expect(within(dialog).getByText('Default vehicle is cleared for: Ana Novak, Eva Kral.')).toBeTruthy()

    const table = within(dialog).getByRole('table')
    expect(within(table).getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['Reference', 'Pickup', 'Driver', 'Result'])
    const rows = within(table).getAllByRole('row').slice(1)
    expect(rows).toHaveLength(2)
    expect(within(rows[0]).getByText('GN-1001')).toBeTruthy()
    expect(within(rows[0]).getByText('2026-12-24 10:30')).toBeTruthy()
    expect(rows[0].textContent).toContain('Driver and vehicle removed, back to Confirmed')
    expect(within(rows[0]).getByText('GNet')).toBeTruthy()
    expect(rows[1].textContent).toContain('Driver and vehicle removed, status unchanged')
    expect(within(rows[1]).queryByText('GNet')).toBeNull()
    expect(within(dialog).getByRole('button', { name: 'Switch off and release 2 trips' })).toBeTruthy()
  })

  it('backstop: a pending or unpaid trip shows "status unchanged" while an Assigned trip shows "back to Confirmed"', async () => {
    stubPreview({
      trips: [
        { ...TRIP_SITE, bookingId: 'p1', reference: 'PR-PENDING', result: 'status_unchanged' },
        { ...TRIP_SITE, bookingId: 'p2', reference: 'PR-ASSIGNED', result: 'back_to_confirmed' },
      ],
      started: [],
      defaultDrivers: [],
    })
    const { dialog } = await openSwitchOff()
    const pendingRow = (await within(dialog).findByText('PR-PENDING')).closest('tr') as HTMLElement
    const assignedRow = within(dialog).getByText('PR-ASSIGNED').closest('tr') as HTMLElement
    expect(pendingRow.textContent).toContain('Driver and vehicle removed, status unchanged')
    expect(pendingRow.textContent).not.toContain('back to Confirmed')
    expect(assignedRow.textContent).toContain('Driver and vehicle removed, back to Confirmed')
  })

  it('one trip: singular count line and button', async () => {
    stubPreview({ trips: [TRIP_SITE], started: [], defaultDrivers: [] })
    const { dialog } = await openSwitchOff()
    expect(await within(dialog).findByText('1 trip uses this vehicle and has not started.')).toBeTruthy()
    expect(within(dialog).getByRole('button', { name: 'Switch off and release 1 trip' })).toBeTruthy()
    // No GNet trip listed: no partner note.
    expect(within(dialog).queryByText(/Partner trips: nothing is sent to GNet now/)).toBeNull()
  })

  it('started trips are flagged and never listed as released', async () => {
    stubPreview({ trips: [], started: ['PR-9001', 'PR-9002'], defaultDrivers: [] })
    const { dialog } = await openSwitchOff()
    expect(await within(dialog).findByText('On the road now, not changed: PR-9001, PR-9002. Check them by hand.')).toBeTruthy()
  })

  it('caps the trip list at 280px with its own scroll and a sticky header row', async () => {
    stubPreview({ trips: [TRIP_GNET], started: [], defaultDrivers: [] })
    const { dialog } = await openSwitchOff()
    const table = await within(dialog).findByRole('table')
    const scroller = table.parentElement as HTMLElement
    expect(scroller.style.maxHeight).toBe('280px')
    expect(scroller.style.overflow).toBe('auto')
    expect(within(table).getAllByRole('columnheader')[0].style.position).toBe('sticky')
  })

  it('a failed preview shows the alert and keeps confirm disabled', async () => {
    stubPreview({ error: 'x' }, 500)
    const { dialog } = await openSwitchOff()
    const alert = await within(dialog).findByRole('alert')
    expect(alert.textContent).toBe('Could not load the trips. Close this dialog and try again.')
    expect((within(dialog).getByRole('button', { name: 'Switch off' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('confirm sends exactly one PATCH {active:false, confirm:true}, ignores a second click, then marks the row off and announces', async () => {
    stubPreview({ trips: [TRIP_GNET, TRIP_SITE], started: [], defaultDrivers: ['Ana Novak'] })
    let release: (r: Response) => void = () => {}
    let body: Record<string, unknown> | null = null
    patchHandler = (init) => {
      body = JSON.parse(String(init?.body))
      return new Promise<Response>((resolve) => (release = resolve))
    }
    const { user, dialog } = await openSwitchOff()
    const confirmButton = await within(dialog).findByRole('button', { name: 'Switch off and release 2 trips' })
    await user.click(confirmButton)
    await waitFor(() => expect(within(dialog).getByRole('button', { name: 'Switching off...' })).toBeTruthy())
    const pendingButton = within(dialog).getByRole('button', { name: 'Switching off...' }) as HTMLButtonElement
    expect(pendingButton.disabled).toBe(true)
    expect((within(dialog).getByRole('button', { name: 'Keep vehicle' }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(pendingButton)
    // Pending: Esc and a click on the scrim do not dismiss the dialog.
    fireEvent.keyDown(document, { key: 'Escape' })
    fireEvent.click(screen.getByRole('dialog'))
    expect(screen.getByRole('dialog')).toBeTruthy()

    release(json({ ok: true, released: 2, started: [], clearedDefaults: 1 }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(calls(`PATCH /api/admin/fleet/${IDS.e1}`)).toHaveLength(1)
    expect(body).toEqual({ active: false, confirm: true })

    const row = screen.getByTestId(`fleet-row-${IDS.e1}`)
    expect(within(row).getByText('Switched off')).toBeTruthy()
    expect(within(row).getByRole('button', { name: /Switch on/ })).toBeTruthy()
    // The server cleared the defaults of the vehicle.
    expect(within(row).queryByText('Ana Novak')).toBeNull()
    expect(screen.getByRole('status').textContent).toBe('Vehicle switched off. 2 trips went back to the office.')
  })

  it('announces the singular and the empty result', async () => {
    const { switchOffMessage } = await import('@/components/admin/fleet/FleetSwitchOffDialog')
    expect(switchOffMessage(1)).toBe('Vehicle switched off. 1 trip went back to the office.')
    expect(switchOffMessage(0)).toBe('Vehicle switched off.')
    expect(switchOffMessage(3)).toBe('Vehicle switched off. 3 trips went back to the office.')
  })

  it('a failed release shows the release error and re-enables both buttons', async () => {
    stubPreview({ trips: [TRIP_SITE], started: [], defaultDrivers: [] })
    patchHandler = () => json({ error: 'switch_off_failed' }, 409)
    const { user, dialog } = await openSwitchOff()
    await user.click(await within(dialog).findByRole('button', { name: 'Switch off and release 1 trip' }))
    const alert = await within(dialog).findByRole('alert')
    expect(alert.textContent).toBe('Could not switch the vehicle off. Nothing was changed. Try again.')
    expect((within(dialog).getByRole('button', { name: 'Keep vehicle' }) as HTMLButtonElement).disabled).toBe(false)
    expect((within(dialog).getByRole('button', { name: 'Switch off and release 1 trip' }) as HTMLButtonElement).disabled).toBe(false)
    // The row did not change.
    expect(within(screen.getByTestId(`fleet-row-${IDS.e1}`)).queryByText('Switched off')).toBeNull()
  })

  it('Keep vehicle closes the dialog without a PATCH', async () => {
    stubPreview({ trips: [TRIP_SITE], started: [], defaultDrivers: [] })
    const { user, dialog } = await openSwitchOff()
    await user.click(within(dialog).getByRole('button', { name: 'Keep vehicle' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(calls('PATCH')).toHaveLength(0)
  })
})
