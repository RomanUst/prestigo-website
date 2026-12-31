import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { DriverCabinetCell } from '@/components/admin/DriverCabinetCell'
import { DriversTable } from '@/components/admin/DriversTable'
import { DriverForm, type Driver } from '@/components/admin/DriverForm'
import { DriverAssignmentSection } from '@/components/admin/DriverAssignmentSection'

// Phase 94 plan 94-04 (DCAB-03; UI-SPEC E16, D-03, D-06, D-18): the operator invites, disables and re-enables
// cabinet access from the admin drivers page. Phase 98 plan 98-10 (S4; D-01, D-04): the free-text vehicle fields are
// replaced by a default-vehicle picker; the old text is a read-only hint.

const DRIVER_ID = '11111111-1111-4111-8111-111111111111'

function makeDriver(over: Partial<Driver> = {}): Driver {
  return {
    id: DRIVER_ID,
    name: 'Ana Novak',
    email: 'ana@example.com',
    phone: '+420123456789',
    default_vehicle_id: null,
    vehicle_info: null,
    vehicle_plate: null,
    cabinet_enabled: false,
    cabinet_invited_at: null,
    created_at: '2026-01-01T00:00:00Z',
    ...over,
  }
}

const invited = () => makeDriver({ cabinet_enabled: true, cabinet_invited_at: '2026-11-01T00:00:00Z' })
const disabled = () => makeDriver({ cabinet_enabled: false, cabinet_invited_at: '2026-11-01T00:00:00Z' })

function jsonResponse(status: number, body: unknown) {
  return { ok: status >= 200 && status < 300, status, json: async () => body }
}

const E_ID = '55555555-5555-4555-8555-555555555555'
const S_ID = '66666666-6666-4666-8666-666666666666'
const OFF_ID = '77777777-7777-4777-8777-777777777777'

const FLEET = [
  { id: S_ID, make: 'Mercedes-Benz', model: 'S-Class', plate: '2CD 3456', vehicle_class: 'first_class', active: true },
  { id: E_ID, make: 'Mercedes-Benz', model: 'E-Class', plate: '1AB 2345', vehicle_class: 'business', active: true },
  { id: OFF_ID, make: 'Mercedes-Benz', model: 'V-Class', plate: '3EF 4567', vehicle_class: 'business_van', active: false },
]

/** Routes GET /api/admin/fleet to the given vehicles and every other call to the given answer. */
function routeFetch(vehicles: unknown[] | 'fail', other: { status: number; body: unknown } = { status: 200, body: {} }) {
  fetchMock.mockImplementation(async (url: string) => {
    if (url === '/api/admin/fleet') {
      return vehicles === 'fail' ? jsonResponse(500, { error: 'x' }) : jsonResponse(200, { vehicles })
    }
    return jsonResponse(other.status, other.body)
  })
}

let originalFetch: typeof fetch
let fetchMock: ReturnType<typeof vi.fn>

beforeEach(() => {
  originalFetch = global.fetch
  fetchMock = vi.fn()
  global.fetch = fetchMock as unknown as typeof fetch
})

afterEach(() => {
  global.fetch = originalFetch
  vi.useRealTimers()
  vi.clearAllMocks()
})

function lastBody(): unknown {
  const calls = fetchMock.mock.calls.filter((c) => (c[1] as { body?: string } | undefined)?.body !== undefined)
  const call = calls[calls.length - 1]
  return JSON.parse((call[1] as { body: string }).body)
}

describe('DriverCabinetCell status chip and buttons', () => {
  it('not invited: neutral chip and Invite only', () => {
    render(<DriverCabinetCell driver={makeDriver()} onChanged={vi.fn()} />)
    expect(screen.getByText('Not invited')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Invite' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Disable access' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Enable access' })).toBeNull()
  })

  it('invited: Invited chip, Resend invite and Disable access', () => {
    render(<DriverCabinetCell driver={invited()} onChanged={vi.fn()} />)
    expect(screen.getByText('Invited')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Resend invite' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Disable access' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Invite' })).toBeNull()
  })

  it('disabled: Disabled chip and Enable access only', () => {
    render(<DriverCabinetCell driver={disabled()} onChanged={vi.fn()} />)
    expect(screen.getByText('Disabled')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Enable access' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Resend invite' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Invite' })).toBeNull()
  })
})

describe('DriverCabinetCell invite', () => {
  it('posts { action: invite }, shows Sending while running, then the success line', async () => {
    let resolveFetch: (v: unknown) => void = () => {}
    fetchMock.mockReturnValue(new Promise((r) => { resolveFetch = r }))
    const onChanged = vi.fn()
    const user = userEvent.setup()
    render(<DriverCabinetCell driver={makeDriver()} onChanged={onChanged} />)

    await user.click(screen.getByRole('button', { name: 'Invite' }))
    expect(fetchMock).toHaveBeenCalledWith(
      `/api/admin/drivers/${DRIVER_ID}/cabinet`,
      expect.objectContaining({ method: 'POST' }),
    )
    expect(lastBody()).toEqual({ action: 'invite' })
    const busy = screen.getByRole('button', { name: 'Sending…' }) as HTMLButtonElement
    expect(busy.disabled).toBe(true)

    resolveFetch(jsonResponse(200, {
      driver: { id: DRIVER_ID, cabinet_enabled: true, cabinet_invited_at: '2026-11-25T10:00:00Z' },
      emailSent: true,
    }))
    await waitFor(() => expect(screen.getByText('Invitation sent to ana@example.com')).toBeTruthy())
    expect(onChanged).toHaveBeenCalledWith({ cabinet_enabled: true, cabinet_invited_at: '2026-11-25T10:00:00Z' })
  })

  it('the success line clears after 4 seconds', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    fetchMock.mockResolvedValue(jsonResponse(200, {
      driver: { id: DRIVER_ID, cabinet_enabled: true, cabinet_invited_at: '2026-11-25T10:00:00Z' },
      emailSent: true,
    }))
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    render(<DriverCabinetCell driver={makeDriver()} onChanged={vi.fn()} />)
    await user.click(screen.getByRole('button', { name: 'Invite' }))
    await waitFor(() => expect(screen.getByText('Invitation sent to ana@example.com')).toBeTruthy())
    await vi.advanceTimersByTimeAsync(4100)
    await waitFor(() => expect(screen.queryByText('Invitation sent to ana@example.com')).toBeNull())
  })

  it('a 502 shows the invite error in role=alert and still applies the set flag', async () => {
    fetchMock.mockResolvedValue(jsonResponse(502, {
      error: 'email_failed',
      driver: { id: DRIVER_ID, cabinet_enabled: true, cabinet_invited_at: '2026-11-25T10:00:00Z' },
    }))
    const onChanged = vi.fn()
    const user = userEvent.setup()
    render(<DriverCabinetCell driver={makeDriver()} onChanged={onChanged} />)
    await user.click(screen.getByRole('button', { name: 'Invite' }))
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toBe('Could not send the invitation. Try again.')
    expect(onChanged).toHaveBeenCalledWith({ cabinet_enabled: true, cabinet_invited_at: '2026-11-25T10:00:00Z' })
  })

  it('a network error shows the invite error', async () => {
    fetchMock.mockRejectedValue(new Error('offline'))
    const user = userEvent.setup()
    render(<DriverCabinetCell driver={makeDriver()} onChanged={vi.fn()} />)
    await user.click(screen.getByRole('button', { name: 'Invite' }))
    expect((await screen.findByRole('alert')).textContent).toBe('Could not send the invitation. Try again.')
  })
})

describe('DriverCabinetCell disable', () => {
  it('opens the modal with the driver name, focuses Keep access and posts nothing on Keep access', async () => {
    const user = userEvent.setup()
    render(<DriverCabinetCell driver={invited()} onChanged={vi.fn()} />)
    await user.click(screen.getByRole('button', { name: 'Disable access' }))

    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByText('Disable cabinet access')).toBeTruthy()
    expect(
      within(dialog).getByText(
        'Ana Novak is signed out on their next tap and stops receiving notifications. Rides already assigned, and the links in old emails, keep working. You can enable access again at any time.',
      ),
    ).toBeTruthy()
    const keep = within(dialog).getByRole('button', { name: 'Keep access' })
    expect(document.activeElement).toBe(keep)

    await user.click(keep)
    expect(fetchMock).not.toHaveBeenCalled()
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('confirming posts { action: disable }, locks both buttons while saving, then closes with the Disabled chip', async () => {
    let resolveFetch: (v: unknown) => void = () => {}
    fetchMock.mockReturnValue(new Promise((r) => { resolveFetch = r }))
    const onChanged = vi.fn()
    const user = userEvent.setup()
    const { rerender } = render(<DriverCabinetCell driver={invited()} onChanged={onChanged} />)
    await user.click(screen.getByRole('button', { name: 'Disable access' }))
    const dialog = screen.getByRole('dialog')
    await user.click(within(dialog).getByRole('button', { name: 'Disable access' }))

    expect(lastBody()).toEqual({ action: 'disable' })
    const saving = within(screen.getByRole('dialog')).getByRole('button', { name: 'Disabling…' }) as HTMLButtonElement
    expect(saving.disabled).toBe(true)
    expect((within(screen.getByRole('dialog')).getByRole('button', { name: 'Keep access' }) as HTMLButtonElement).disabled).toBe(true)

    // the modal cannot be dismissed while saving
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).not.toBeNull()

    resolveFetch(jsonResponse(200, {
      driver: { id: DRIVER_ID, cabinet_enabled: false, cabinet_invited_at: '2026-11-01T00:00:00Z' },
    }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(onChanged).toHaveBeenCalledWith({ cabinet_enabled: false, cabinet_invited_at: '2026-11-01T00:00:00Z' })

    rerender(<DriverCabinetCell driver={disabled()} onChanged={onChanged} />)
    expect(screen.getByText('Disabled')).toBeTruthy()
  })

  it('a failed disable shows the inline error and keeps the modal open', async () => {
    fetchMock.mockResolvedValue(jsonResponse(500, { error: 'DB update failed' }))
    const user = userEvent.setup()
    render(<DriverCabinetCell driver={invited()} onChanged={vi.fn()} />)
    await user.click(screen.getByRole('button', { name: 'Disable access' }))
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Disable access' }))
    const alert = await within(screen.getByRole('dialog')).findByRole('alert')
    expect(alert.textContent).toBe('Could not disable access. Try again.')
    expect((within(screen.getByRole('dialog')).getByRole('button', { name: 'Keep access' }) as HTMLButtonElement).disabled).toBe(false)
  })
})

describe('DriverCabinetCell enable', () => {
  it('posts { action: enable } and shows Access enabled.', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, {
      driver: { id: DRIVER_ID, cabinet_enabled: true, cabinet_invited_at: '2026-11-01T00:00:00Z' },
    }))
    const onChanged = vi.fn()
    const user = userEvent.setup()
    render(<DriverCabinetCell driver={disabled()} onChanged={onChanged} />)
    await user.click(screen.getByRole('button', { name: 'Enable access' }))
    expect(lastBody()).toEqual({ action: 'enable' })
    await waitFor(() => expect(screen.getByText('Access enabled.')).toBeTruthy())
    expect(onChanged).toHaveBeenCalledWith({ cabinet_enabled: true, cabinet_invited_at: '2026-11-01T00:00:00Z' })
  })

  it('shows the enable error on failure', async () => {
    fetchMock.mockResolvedValue(jsonResponse(500, { error: 'x' }))
    const user = userEvent.setup()
    render(<DriverCabinetCell driver={disabled()} onChanged={vi.fn()} />)
    await user.click(screen.getByRole('button', { name: 'Enable access' }))
    expect((await screen.findByRole('alert')).textContent).toBe('Could not enable access. Try again.')
  })
})

describe('DriversTable Default vehicle and Cabinet columns', () => {
  const other = '22222222-2222-4222-8222-222222222222'

  it('shows the short label, a muted dash or the old note, and keeps the Cabinet column; Edit and Delete stay', async () => {
    routeFetch(FLEET)
    render(
      <DriversTable
        drivers={[
          makeDriver({ default_vehicle_id: E_ID, cabinet_enabled: true, cabinet_invited_at: '2026-11-01T00:00:00Z' }),
          makeDriver({ id: other, name: 'Ben' }),
          makeDriver({ id: '88888888-8888-4888-8888-888888888888', name: 'Cora', vehicle_info: 'E-Class 1AB', vehicle_plate: '9ZZ 9999' }),
        ]}
        onEdit={vi.fn()}
        onDeleted={vi.fn()}
        onDriverChanged={vi.fn()}
      />,
    )
    expect(screen.getByRole('columnheader', { name: 'Default vehicle' })).toBeTruthy()
    expect(screen.getByRole('columnheader', { name: 'Cabinet' })).toBeTruthy()
    expect(screen.queryByRole('columnheader', { name: 'Plate' })).toBeNull()
    expect(screen.queryByRole('columnheader', { name: 'Vehicle Info' })).toBeNull()
    await waitFor(() => expect(screen.getByText('E-Class · 1AB 2345')).toBeTruthy())
    expect(screen.getByText('-')).toBeTruthy()
    expect(screen.getByText('Old: E-Class 1AB, 9ZZ 9999')).toBeTruthy()
    expect(screen.getByText('Invited')).toBeTruthy()
    expect(screen.getAllByText('Not invited')).toHaveLength(2)
    expect(screen.getAllByRole('button', { name: 'Edit driver' })).toHaveLength(3)
    expect(screen.getAllByRole('button', { name: 'Delete driver' })).toHaveLength(3)
  })

  it('falls back to the dash when the fleet cannot be read', async () => {
    routeFetch('fail')
    render(<DriversTable drivers={[makeDriver({ default_vehicle_id: E_ID })]} onEdit={vi.fn()} onDeleted={vi.fn()} onDriverChanged={vi.fn()} />)
    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    expect(screen.getByText('-')).toBeTruthy()
  })

  it('passes a cabinet change to onDriverChanged with the driver id', async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, {
      driver: { id: DRIVER_ID, cabinet_enabled: true, cabinet_invited_at: '2026-11-25T10:00:00Z' },
      emailSent: true,
    }))
    const onDriverChanged = vi.fn()
    const user = userEvent.setup()
    render(<DriversTable drivers={[makeDriver()]} onEdit={vi.fn()} onDeleted={vi.fn()} onDriverChanged={onDriverChanged} />)
    await user.click(screen.getByRole('button', { name: 'Invite' }))
    await waitFor(() =>
      expect(onDriverChanged).toHaveBeenCalledWith(DRIVER_ID, {
        cabinet_enabled: true,
        cabinet_invited_at: '2026-11-25T10:00:00Z',
      }),
    )
  })
})

describe('DriverForm Default vehicle (S4)', () => {
  async function renderForm(driver?: Driver | null, onSaved = vi.fn()) {
    const user = userEvent.setup()
    render(<DriverForm driver={driver} onSaved={onSaved} onClose={vi.fn()} />)
    return { user, onSaved }
  }

  it('shows a Default vehicle select with No default vehicle first and active vehicles by class then make; no old inputs remain', async () => {
    routeFetch(FLEET)
    await renderForm()
    const select = (await screen.findByLabelText('Default vehicle')) as HTMLSelectElement
    await waitFor(() => expect(select.disabled).toBe(false))
    expect(within(select).getAllByRole('option').map((o) => o.textContent)).toEqual([
      'No default vehicle',
      'E-Class · 1AB 2345 · Business',
      'S-Class · 2CD 3456 · First Class',
    ])
    expect(screen.getByText('Pre-filled when you assign this driver. You can pick another car for each trip.')).toBeTruthy()
    expect(screen.queryByLabelText('Vehicle Info')).toBeNull()
    expect(screen.queryByLabelText('Plate')).toBeNull()
    expect(screen.queryByText('Shown to the driver on every ride. Leave empty to show Pending.')).toBeNull()
    expect(document.querySelector('#driver-vehicle-info, #driver-plate, [name="vehicle_info"], [name="vehicle_plate"]')).toBeNull()
  })

  it('create: sends default_vehicle_id of the picked vehicle and no vehicle_info or vehicle_plate key', async () => {
    routeFetch(FLEET, { status: 201, body: { data: [makeDriver({ default_vehicle_id: S_ID })] } })
    const { user, onSaved } = await renderForm()
    const select = (await screen.findByLabelText('Default vehicle')) as HTMLSelectElement
    await waitFor(() => expect(select.disabled).toBe(false))
    await user.type(screen.getByLabelText('Name'), 'Ana Novak')
    await user.type(screen.getByLabelText('Email'), 'ana@example.com')
    await user.selectOptions(select, S_ID)
    await user.click(screen.getByRole('button', { name: 'Add Driver' }))
    await waitFor(() => expect(onSaved).toHaveBeenCalled())
    const body = lastBody() as Record<string, unknown>
    expect(body.default_vehicle_id).toBe(S_ID)
    expect(body).not.toHaveProperty('vehicle_info')
    expect(body).not.toHaveProperty('vehicle_plate')
  })

  it('edit: sends null when the default is cleared', async () => {
    routeFetch(FLEET, { status: 200, body: { data: [makeDriver()] } })
    const { user } = await renderForm(makeDriver({ default_vehicle_id: E_ID }))
    const select = (await screen.findByLabelText('Default vehicle')) as HTMLSelectElement
    await waitFor(() => expect(select.value).toBe(E_ID))
    await user.selectOptions(select, '')
    await user.click(screen.getByRole('button', { name: 'Save Changes' }))
    await waitFor(() => expect(lastBody()).toHaveProperty('default_vehicle_id'))
    const body = lastBody() as Record<string, unknown>
    expect(body.default_vehicle_id).toBeNull()
    expect(body).not.toHaveProperty('vehicle_info')
    expect(body).not.toHaveProperty('vehicle_plate')
  })

  it('shows the old note as a muted hint while no default is set; picking a vehicle hides it', async () => {
    routeFetch(FLEET)
    const { user } = await renderForm(makeDriver({ vehicle_info: 'E-Class 1AB', vehicle_plate: '1AB 2345' }))
    const select = (await screen.findByLabelText('Default vehicle')) as HTMLSelectElement
    await waitFor(() => expect(select.disabled).toBe(false))
    expect(
      screen.getByText('Old note on this card: E-Class 1AB, 1AB 2345. It is not shown anywhere any more. Pick the vehicle from the list.'),
    ).toBeTruthy()
    await user.selectOptions(select, E_ID)
    expect(screen.queryByText(/Old note on this card/)).toBeNull()
  })

  it('shows no hint when the card has no old text, or when a default is already set', async () => {
    routeFetch(FLEET)
    const first = render(<DriverForm driver={makeDriver()} onSaved={vi.fn()} onClose={vi.fn()} />)
    await waitFor(() => expect((screen.getByLabelText('Default vehicle') as HTMLSelectElement).disabled).toBe(false))
    expect(screen.queryByText(/Old note on this card/)).toBeNull()
    first.unmount()
    render(<DriverForm driver={makeDriver({ default_vehicle_id: E_ID, vehicle_info: 'old' })} onSaved={vi.fn()} onClose={vi.fn()} />)
    await waitFor(() => expect((screen.getByLabelText('Default vehicle') as HTMLSelectElement).disabled).toBe(false))
    expect(screen.queryByText(/Old note on this card/)).toBeNull()
  })

  it('an empty fleet disables the select, reads No vehicles yet and links to Fleet', async () => {
    routeFetch([])
    await renderForm()
    const link = await screen.findByRole('link', { name: 'Add a vehicle in Fleet' })
    expect(link.getAttribute('href')).toBe('/admin/fleet')
    const select = screen.getByLabelText('Default vehicle') as HTMLSelectElement
    expect(select.disabled).toBe(true)
    expect(within(select).getAllByRole('option').map((o) => o.textContent)).toEqual(['No vehicles yet'])
  })

  it('a default that was switched off reads as No default vehicle', async () => {
    routeFetch(FLEET)
    await renderForm(makeDriver({ default_vehicle_id: OFF_ID }))
    const select = (await screen.findByLabelText('Default vehicle')) as HTMLSelectElement
    await waitFor(() => expect(select.disabled).toBe(false))
    expect(select.value).toBe('')
  })

  it('a failed fleet read keeps the select disabled and leaves default_vehicle_id out of the save body', async () => {
    routeFetch('fail', { status: 200, body: { data: [makeDriver({ default_vehicle_id: E_ID })] } })
    const { user } = await renderForm(makeDriver({ default_vehicle_id: E_ID }))
    expect(await screen.findByText('Could not load the fleet. Refresh to retry.')).toBeTruthy()
    expect((screen.getByLabelText('Default vehicle') as HTMLSelectElement).disabled).toBe(true)
    await user.click(screen.getByRole('button', { name: 'Save Changes' }))
    await waitFor(() => expect(fetchMock.mock.calls.some((c) => (c[1] as { method?: string } | undefined)?.method === 'PATCH')).toBe(true))
    expect(lastBody()).not.toHaveProperty('default_vehicle_id')
  })

  it('never renders stored vehicle text as markup', async () => {
    routeFetch(FLEET)
    await renderForm(makeDriver({ vehicle_info: '<img src=x onerror=alert(1)>' }))
    await screen.findByText(/Old note on this card: <img src=x onerror=alert\(1\)>/)
    expect(document.querySelector('img')).toBeNull()
  })
})

describe('DriverAssignmentSection cabinet hint (D-18)', () => {
  const cabinetId = '33333333-3333-4333-8333-333333333333'
  const plainId = '44444444-4444-4444-8444-444444444444'

  async function renderWithDrivers() {
    fetchMock.mockImplementation((url: string) => {
      if (url.endsWith('/assignment')) {
        return Promise.resolve({ ok: true, json: async () => ({ assignment: null, booking: { vehicle_class: 'business', booking_source: 'website' } }) })
      }
      if (url === '/api/admin/drivers') {
        return Promise.resolve({
          ok: true,
          json: async () => ({
            data: [
              { id: cabinetId, name: 'Cabinet Carl', cabinet_enabled: true },
              { id: plainId, name: 'Plain Pete', cabinet_enabled: false },
            ],
          }),
        })
      }
      return Promise.resolve({ ok: true, json: async () => ({ vehicles: [] }) })
    })
    const user = userEvent.setup()
    render(<DriverAssignmentSection bookingId="b1" bookingStatus="confirmed" />)
    // Phase 98: the driver select lives in the assign dialog
    await user.click(await screen.findByRole('button', { name: 'Assign driver' }))
    const select = (await screen.findByLabelText('Driver')) as HTMLSelectElement
    await waitFor(() => expect(within(select).getByText('Cabinet Carl')).toBeTruthy())
    return { user, select }
  }

  it('shows no hint before a driver is chosen', async () => {
    await renderWithDrivers()
    expect(screen.queryByText(/Cabinet driver:/)).toBeNull()
    expect(screen.queryByText(/No cabinet:/)).toBeNull()
  })

  it('tells the operator a cabinet driver gets the Open in cabinet email and a notification', async () => {
    const { user, select } = await renderWithDrivers()
    await user.selectOptions(select, cabinetId)
    expect(screen.getByText('Cabinet driver: gets an Open in cabinet email and a notification.')).toBeTruthy()
  })

  it('tells the operator a driver without a cabinet gets the Accept and Decline email', async () => {
    const { user, select } = await renderWithDrivers()
    await user.selectOptions(select, plainId)
    expect(screen.getByText('No cabinet: gets the email with Accept and Decline buttons.')).toBeTruthy()
  })
})

describe('DriverForm Test driver switch (S7)', () => {
  const HELPER =
    'A test driver can take only TEST reservations and gets their notices on his own phone and mailbox. Real drivers are never put on a TEST reservation.'

  async function renderForm(driver: Driver | null, onSaved = vi.fn(), onClose = vi.fn()) {
    const user = userEvent.setup()
    render(<DriverForm driver={driver} onSaved={onSaved} onClose={onClose} />)
    await waitFor(() => expect((screen.getByLabelText('Default vehicle') as HTMLSelectElement).disabled).toBe(false))
    return { user, onSaved, onClose }
  }

  const theSwitch = () => screen.getByRole('switch', { name: 'Test driver' }) as HTMLInputElement

  it('is a labelled native switch after Default vehicle, with the helper, in a 44px row', async () => {
    routeFetch(FLEET)
    await renderForm(makeDriver())
    const toggle = theSwitch()
    expect(toggle.id).toBe('driver-is-test')
    expect(toggle.type).toBe('checkbox')
    expect(toggle.getAttribute('aria-checked')).toBe('false')
    expect(toggle.getAttribute('aria-describedby')).toBe('driver-is-test-help')
    expect(document.getElementById('driver-is-test-help')?.textContent).toBe(HELPER)
    expect((toggle.parentElement as HTMLElement).style.minHeight).toBe('44px')
    const select = screen.getByLabelText('Default vehicle')
    expect(select.compareDocumentPosition(toggle) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('a driver without the field renders the switch off; a test driver renders it on', async () => {
    routeFetch(FLEET)
    const first = render(<DriverForm driver={makeDriver()} onSaved={vi.fn()} onClose={vi.fn()} />)
    expect(theSwitch().checked).toBe(false)
    first.unmount()
    render(<DriverForm driver={makeDriver({ is_test: true })} onSaved={vi.fn()} onClose={vi.fn()} />)
    expect(theSwitch().checked).toBe(true)
    expect(theSwitch().getAttribute('aria-checked')).toBe('true')
  })

  it('sends no is_test key when the switch is unchanged, also after switching it twice', async () => {
    routeFetch(FLEET, { status: 200, body: { data: [makeDriver()] } })
    const { user, onSaved } = await renderForm(makeDriver())
    await user.click(theSwitch())
    await user.click(theSwitch())
    await user.click(screen.getByRole('button', { name: 'Save Changes' }))
    await waitFor(() => expect(onSaved).toHaveBeenCalled())
    expect(lastBody()).not.toHaveProperty('is_test')
  })

  it('sends is_test true when switched on and false when switched off, only on save', async () => {
    routeFetch(FLEET, { status: 200, body: { data: [makeDriver({ is_test: true })] } })
    const on = await renderForm(makeDriver())
    await on.user.click(theSwitch())
    expect(fetchMock.mock.calls.filter((c) => c[1] !== undefined)).toHaveLength(0)
    await on.user.click(screen.getByRole('button', { name: 'Save Changes' }))
    await waitFor(() => expect(on.onSaved).toHaveBeenCalled())
    expect((lastBody() as Record<string, unknown>).is_test).toBe(true)
  })

  it('switching a test driver off sends is_test false', async () => {
    routeFetch(FLEET, { status: 200, body: { data: [makeDriver()] } })
    const { user, onSaved } = await renderForm(makeDriver({ is_test: true }))
    await user.click(theSwitch())
    await user.click(screen.getByRole('button', { name: 'Save Changes' }))
    await waitFor(() => expect(onSaved).toHaveBeenCalled())
    expect((lastBody() as Record<string, unknown>).is_test).toBe(false)
  })

  it('create: a new driver switched on is sent with is_test true', async () => {
    routeFetch(FLEET, { status: 201, body: { data: [makeDriver({ is_test: true })] } })
    const { user, onSaved } = await renderForm(null)
    await user.type(screen.getByLabelText('Name'), 'Ana Novak')
    await user.type(screen.getByLabelText('Email'), 'ana@example.com')
    await user.click(theSwitch())
    await user.click(screen.getByRole('button', { name: 'Add Driver' }))
    await waitFor(() => expect(onSaved).toHaveBeenCalled())
    expect((lastBody() as Record<string, unknown>).is_test).toBe(true)
  })

  it.each([
    ['driver_has_real_trips', false, 'This driver has trips that are not test. Finish or reassign them first.'],
    ['driver_has_test_trips', true, 'This driver is on TEST reservations. Reassign them first.'],
  ])('a 422 %s shows its sentence under the switch and returns it to the stored state', async (code, stored, sentence) => {
    routeFetch(FLEET, { status: 422, body: { error: code, message: 'server words' } })
    const { user, onSaved, onClose } = await renderForm(makeDriver({ is_test: stored }))
    await user.click(theSwitch())
    expect(theSwitch().checked).toBe(!stored)
    await user.click(screen.getByRole('button', { name: 'Save Changes' }))
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toBe(sentence)
    expect(alert.id).toBe('driver-is-test-error')
    expect(theSwitch().getAttribute('aria-describedby')).toBe('driver-is-test-help driver-is-test-error')
    expect(theSwitch().checked).toBe(stored)
    expect(onSaved).not.toHaveBeenCalled()
    expect(onClose).not.toHaveBeenCalled()
    expect(screen.queryByText(code)).toBeNull()

    // pressing the switch again clears the refusal
    await user.click(theSwitch())
    expect(screen.queryByRole('alert')).toBeNull()
  })
})

describe('DriversTable account deletion mark (Phase 105)', () => {
  it('shows the day of the request, in Prague, at that driver only', () => {
    routeFetch(FLEET)
    const other = '22222222-2222-4222-8222-222222222222'
    render(
      <DriversTable
        drivers={[makeDriver({ deletion_requested_at: '2026-12-30T23:30:00Z' }), makeDriver({ id: other, name: 'Ben' })]}
        onEdit={vi.fn()}
        onDeleted={vi.fn()}
        onDriverChanged={vi.fn()}
      />,
    )
    expect(screen.getByTestId(`driver-deletion-${DRIVER_ID}`).textContent).toBe('Asked to delete account, 31 Dec 2026')
    expect(screen.queryByTestId(`driver-deletion-${other}`)).toBeNull()
  })
})

describe('DriversTable delete (migration 128)', () => {
  const deletes = () => fetchMock.mock.calls.filter(([, init]) => init?.method === 'DELETE').map(([url]) => url)
  async function open(status: number, body: unknown) {
    routeFetch(FLEET, { status, body })
    const onDeleted = vi.fn()
    const user = userEvent.setup()
    render(<DriversTable drivers={[makeDriver()]} onEdit={vi.fn()} onDeleted={onDeleted} onDriverChanged={vi.fn()} />)
    await user.click(screen.getByRole('button', { name: 'Delete driver' }))
    const dialog = within(screen.getByRole('dialog'))
    return { user, onDeleted, dialog, yes: dialog.getByRole('button', { name: 'Delete driver' }) }
  }

  it('says what goes and what stays, and deletes nothing on Keep driver', async () => {
    const { user, dialog, onDeleted } = await open(200, { ok: true })
    expect(dialog.getByText(/Ana Novak are deleted for good\. Finished rides stay/)).toBeTruthy()
    const keep = dialog.getByRole('button', { name: 'Keep driver' })
    expect(document.activeElement).toBe(keep)
    await user.click(keep)
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(deletes()).toEqual([])
    expect(onDeleted).not.toHaveBeenCalled()
  })

  it('takes the driver off the list after the deletion', async () => {
    const { user, yes, onDeleted } = await open(200, { ok: true })
    await user.click(yes)
    await waitFor(() => expect(onDeleted).toHaveBeenCalledWith(DRIVER_ID))
    expect(deletes()).toEqual([`/api/admin/drivers/${DRIVER_ID}`])
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it.each([
    [409, { error: 'This driver still has open rides: PR-1.' }, 'This driver still has open rides: PR-1.'],
    [500, { error: 'DB delete failed' }, 'Could not delete the driver. Try again.'],
  ])('keeps the driver and says why on %i', async (status, body, text) => {
    const { user, yes, dialog, onDeleted } = await open(status, body)
    await user.click(yes)
    expect((await dialog.findByRole('alert')).textContent).toBe(text)
    expect(onDeleted).not.toHaveBeenCalled()
  })
})

describe('DriversTable Test driver chip (S7)', () => {
  const realId = '22222222-2222-4222-8222-222222222222'
  const plainId = '88888888-8888-4888-8888-888888888888'

  it('shows the neutral chip after the name of a test driver only', async () => {
    routeFetch(FLEET)
    render(
      <DriversTable
        drivers={[
          makeDriver({ is_test: true }),
          makeDriver({ id: realId, name: 'Ben', is_test: false }),
          makeDriver({ id: plainId, name: 'Cora' }),
        ]}
        onEdit={vi.fn()}
        onDeleted={vi.fn()}
        onDriverChanged={vi.fn()}
      />,
    )
    const chip = screen.getByTestId(`driver-test-${DRIVER_ID}`)
    expect(chip.textContent).toBe('Test driver')
    const cell = chip.closest('td') as HTMLTableCellElement
    expect(cell.textContent).toBe('Ana NovakTest driver')
    expect(cell.cellIndex).toBe(0)
    expect((chip.firstElementChild as HTMLElement).style.backgroundColor).toBe('var(--status-neutral-bg)')
    expect(screen.queryByTestId(`driver-test-${realId}`)).toBeNull()
    expect(screen.queryByTestId(`driver-test-${plainId}`)).toBeNull()
    expect(screen.getAllByText('Test driver')).toHaveLength(1)
    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
  })
})
