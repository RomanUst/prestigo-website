import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, waitFor, within, fireEvent } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import {
  AssignDriverDialog,
  assignRefusalMessage,
  type AssignDialogDriver,
  type AssignDriverDialogProps,
} from '@/components/admin/AssignDriverDialog'
import { VEHICLE_CLASSES, isVehicleAllowedForBooking, type FleetVehicleRow, type VehicleClass } from '@/lib/fleet'

// Phase 98 plan 11 (S5): the assign / change driver / change vehicle dialog.

function vehicle(id: string, cls: VehicleClass, model: string, plate: string, active = true): FleetVehicleRow {
  return { id, make: 'Mercedes-Benz', model, color: 'Black', plate, year: 2024, vehicle_class: cls, active }
}

const E1 = vehicle('v-e1', 'business', 'E-Class', '1AB 2345')
const E2 = vehicle('v-e2', 'business', 'E-Class', '2CD 3456')
const S1 = vehicle('v-s1', 'first_class', 'S-Class', '3EF 4567')
const V1 = vehicle('v-v1', 'business_van', 'V-Class', '4GH 5678')
const OFF = vehicle('v-off', 'business', 'E-Class', '9ZZ 9999', false)
const VEHICLES = [E1, E2, S1, V1, OFF]

function driver(id: string, name: string, extra: Partial<AssignDialogDriver> = {}): AssignDialogDriver {
  return { id, name, cabinet_enabled: false, phone: '+420111222333', default_vehicle_id: null, ...extra }
}

const ANNA = driver('d-anna', 'Anna', { default_vehicle_id: 'v-e1', cabinet_enabled: true })
const BORIS = driver('d-boris', 'Boris', { default_vehicle_id: 'v-s1' })
const CARL = driver('d-carl', 'Carl') // no default
const DANA = driver('d-dana', 'Dana', { default_vehicle_id: 'v-off' }) // default switched off
const ERIK = driver('d-erik', 'Erik', { phone: '  ' }) // no phone
const DRIVERS = [ANNA, BORIS, CARL, DANA, ERIK]

function setup(over: Partial<AssignDriverDialogProps> = {}) {
  const onClose = vi.fn()
  const onSaved = vi.fn()
  const props: AssignDriverDialogProps = {
    mode: 'assign',
    bookingId: 'b1',
    booking: { vehicleClass: 'business', bookingSource: 'website' },
    current: null,
    drivers: DRIVERS,
    vehicles: VEHICLES,
    onClose,
    onSaved,
    ...over,
  }
  const view = render(<AssignDriverDialog {...props} />)
  return { onClose, onSaved, ...view }
}

let fetchMock: ReturnType<typeof vi.fn>
let originalFetch: typeof fetch

beforeEach(() => {
  originalFetch = global.fetch
  fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 201, json: async () => ({ booking_status: 'assigned' }) })
  global.fetch = fetchMock as unknown as typeof fetch
})
afterEach(() => {
  global.fetch = originalFetch
  vi.clearAllMocks()
})

function driverSelect() {
  return screen.getByLabelText('Driver') as HTMLSelectElement
}
function primary(name: RegExp | string) {
  return screen.getByRole('button', { name }) as HTMLButtonElement
}
function lastBody(): Record<string, unknown> {
  const call = fetchMock.mock.calls[fetchMock.mock.calls.length - 1]
  return JSON.parse((call[1] as { body: string }).body)
}

describe('AssignDriverDialog - assign mode', () => {
  it('is titled Assign driver and starts with the primary disabled', () => {
    setup()
    expect(screen.getByRole('heading', { name: 'Assign driver' })).toBeTruthy()
    expect(primary('Assign driver').disabled).toBe(true)
    expect(screen.getByRole('button', { name: 'Close without assigning' })).toBeTruthy()
  })

  it('preselects the default vehicle when it is active and allowed, and POSTs it', async () => {
    const user = userEvent.setup()
    const { onSaved } = setup()
    await user.selectOptions(driverSelect(), 'd-anna')
    const radio = screen.getByRole('radio', { name: /Use Anna's default vehicle \(E-Class · 1AB 2345\)/ }) as HTMLInputElement
    expect(radio.checked).toBe(true)
    await user.click(primary('Assign driver'))
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith('assigned'))
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0][0]).toBe('/api/admin/bookings/b1/assign')
    expect((fetchMock.mock.calls[0][1] as { method: string }).method).toBe('POST')
    expect(lastBody()).toEqual({ driver_id: 'd-anna', vehicle_id: 'v-e1' })
  })

  it('shows the cabinet line for the chosen driver', async () => {
    const user = userEvent.setup()
    setup()
    await user.selectOptions(driverSelect(), 'd-anna')
    expect(screen.getByText('Cabinet driver: gets an Open in cabinet email and a notification.')).toBeTruthy()
    await user.selectOptions(driverSelect(), 'd-boris')
    expect(screen.getByText('No cabinet: gets the email with Accept and Decline buttons.')).toBeTruthy()
  })

  it('site booking: No vehicle yet is offered and POSTs vehicle_id null', async () => {
    const user = userEvent.setup()
    const { onSaved } = setup()
    await user.selectOptions(driverSelect(), 'd-carl')
    const none = screen.getByRole('radio', { name: 'No vehicle yet' }) as HTMLInputElement
    expect(none.checked).toBe(true)
    await user.click(primary('Assign driver'))
    await waitFor(() => expect(onSaved).toHaveBeenCalled())
    expect(lastBody()).toEqual({ driver_id: 'd-carl', vehicle_id: null })
  })

  it('shows a disabled default option with its reason for a driver without a default and for a switched off one', async () => {
    const user = userEvent.setup()
    setup()
    await user.selectOptions(driverSelect(), 'd-carl')
    expect((screen.getByRole('radio', { name: /Use Carl's default vehicle/ }) as HTMLInputElement).disabled).toBe(true)
    expect(screen.getByText('Carl has no default vehicle.')).toBeTruthy()
    await user.selectOptions(driverSelect(), 'd-dana')
    expect(screen.getByText("Dana's default vehicle is switched off.")).toBeTruthy()
  })

  it('shows the lower-class reason when the default is a lower class than the booking', async () => {
    const user = userEvent.setup()
    const lower = driver('d-low', 'Lena', { default_vehicle_id: 'v-e1' })
    setup({ booking: { vehicleClass: 'first_class', bookingSource: 'website' }, drivers: [lower] })
    await user.selectOptions(driverSelect(), 'd-low')
    expect(screen.getByText("Lena's default vehicle is a lower class than this booking.")).toBeTruthy()
    expect((screen.getByRole('radio', { name: /Use Lena's default vehicle/ }) as HTMLInputElement).disabled).toBe(true)
  })

  it('upgrade default: shows the neutral upgrade line (site booking has no waiting sentence)', async () => {
    const user = userEvent.setup()
    setup()
    await user.selectOptions(driverSelect(), 'd-boris')
    expect(screen.getByText('Upgrade: booked as Business, runs in a First Class vehicle.')).toBeTruthy()
    expect(screen.queryByText(/Waiting is charged/)).toBeNull()
  })
})

describe('AssignDriverDialog - partner booking', () => {
  const partner = { vehicleClass: 'business', bookingSource: 'gnet' }

  it('offers no No vehicle yet radio and says a vehicle is required', () => {
    setup({ booking: partner })
    expect(screen.queryByRole('radio', { name: 'No vehicle yet' })).toBeNull()
    expect(screen.getByText('A partner booking cannot be assigned without a vehicle.')).toBeTruthy()
  })

  it('disables a driver without a phone with the suffix', () => {
    setup({ booking: partner })
    const opt = within(driverSelect()).getByText('Erik (no phone number)') as HTMLOptionElement
    expect(opt.disabled).toBe(true)
  })

  it('keeps the primary disabled until a vehicle is chosen, then POSTs it', async () => {
    const user = userEvent.setup()
    const { onSaved } = setup({ booking: partner })
    await user.selectOptions(driverSelect(), 'd-carl')
    // no default: the select is shown, nothing chosen yet
    expect(primary('Assign driver').disabled).toBe(true)
    await user.selectOptions(screen.getByLabelText('Vehicle', { selector: 'select' }), 'v-e2')
    expect(primary('Assign driver').disabled).toBe(false)
    await user.click(primary('Assign driver'))
    await waitFor(() => expect(onSaved).toHaveBeenCalled())
    expect(lastBody()).toEqual({ driver_id: 'd-carl', vehicle_id: 'v-e2' })
  })

  it('upgrade line carries the waiting sentence at the booked rate', async () => {
    const user = userEvent.setup()
    setup({ booking: partner })
    await user.selectOptions(driverSelect(), 'd-boris')
    expect(
      screen.getByText(
        'Upgrade: booked as Business, runs in a First Class vehicle. Waiting is charged at the Business rate.',
      ),
    ).toBeTruthy()
  })
})

describe('AssignDriverDialog - the vehicle picker', () => {
  it('groups the same class first then the upgrades, and never lists a lower class or an inactive vehicle', async () => {
    const user = userEvent.setup()
    setup()
    await user.selectOptions(driverSelect(), 'd-carl')
    await user.click(screen.getByRole('radio', { name: 'Choose another vehicle' }))
    const select = screen.getByLabelText('Vehicle', { selector: 'select' }) as HTMLSelectElement
    const groups = Array.from(select.querySelectorAll('optgroup')).map((g) => g.label)
    expect(groups).toEqual(['Business (same class)', 'Upgrade to First Class', 'Upgrade to Business Van'])
    const ids = Array.from(select.querySelectorAll('option')).map((o) => o.value).filter(Boolean)
    expect(ids).toEqual(['v-e1', 'v-e2', 'v-s1', 'v-v1'])
    expect(ids).not.toContain('v-off')
    expect(screen.getByText('A Business trip can take a Business, First Class or Business Van vehicle.')).toBeTruthy()
  })

  it('a first class booking lists only first class vehicles', async () => {
    const user = userEvent.setup()
    setup({ booking: { vehicleClass: 'first_class', bookingSource: 'website' } })
    await user.selectOptions(driverSelect(), 'd-carl')
    await user.click(screen.getByRole('radio', { name: 'Choose another vehicle' }))
    const select = screen.getByLabelText('Vehicle', { selector: 'select' }) as HTMLSelectElement
    expect(Array.from(select.querySelectorAll('option')).map((o) => o.value).filter(Boolean)).toEqual(['v-s1'])
    expect(screen.getByText('A First Class trip takes First Class vehicles only.')).toBeTruthy()
  })

  // Backstop truth: the picker offers exactly what the server rule accepts, for all nine class pairs.
  const PAIRS: Array<[VehicleClass, VehicleClass]> = VEHICLE_CLASSES.flatMap((b) =>
    VEHICLE_CLASSES.map((v): [VehicleClass, VehicleClass] => [b, v]),
  )
  it.each(PAIRS)('class parity: booking %s with a %s vehicle matches isVehicleAllowedForBooking', async (booked, cls) => {
    const user = userEvent.setup()
    const only = vehicle('only', cls, 'Model', '1XX 1111')
    setup({ booking: { vehicleClass: booked, bookingSource: 'website' }, vehicles: [only], drivers: [CARL] })
    await user.selectOptions(driverSelect(), 'd-carl')
    await user.click(screen.getByRole('radio', { name: 'Choose another vehicle' }))
    const offered = screen.queryByLabelText('Vehicle', { selector: 'select' }) !== null
    expect(offered).toBe(isVehicleAllowedForBooking(booked, cls))
    if (!isVehicleAllowedForBooking(booked, cls)) {
      expect(screen.getByText(/No active vehicle fits this booking class\./)).toBeTruthy()
      expect(screen.getByRole('link', { name: 'Add a vehicle in Fleet' }).getAttribute('href')).toBe('/admin/fleet')
    }
  })

  it('empty: a partner booking cannot be submitted when no vehicle fits', async () => {
    const user = userEvent.setup()
    setup({ booking: { vehicleClass: 'business', bookingSource: 'gnet' }, vehicles: [OFF] })
    await user.selectOptions(driverSelect(), 'd-carl')
    expect(screen.getByText(/No active vehicle fits this booking class\./)).toBeTruthy()
    expect(primary('Assign driver').disabled).toBe(true)
  })

  it('zero-one-many: a single allowed vehicle that is not the default is not preselected', async () => {
    const user = userEvent.setup()
    setup({ booking: { vehicleClass: 'business', bookingSource: 'gnet' }, vehicles: [E1], drivers: [CARL] })
    await user.selectOptions(driverSelect(), 'd-carl')
    const select = screen.getByLabelText('Vehicle', { selector: 'select' }) as HTMLSelectElement
    expect(select.value).toBe('')
    expect(primary('Assign driver').disabled).toBe(true)
  })
})

describe('AssignDriverDialog - loading, errors and submit', () => {
  it('loading: the selects read Loading... and the primary stays disabled', () => {
    setup({ loading: true })
    expect(within(driverSelect()).getByText('Loading...')).toBeTruthy()
    expect(primary('Assign driver').disabled).toBe(true)
  })

  it.each([
    ['vehicle_required', 'Choose a vehicle. A partner booking cannot be assigned without one.'],
    ['vehicle_inactive', 'This vehicle is switched off. Choose another.'],
    [
      'vehicle_class_not_allowed',
      'This vehicle is a lower class than the booking. Only the booked class or an upgrade is allowed.',
    ],
    [
      'driver_phone_missing',
      'This driver has no phone number. Add it on the driver card before assigning a partner trip.',
    ],
    ['test_driver_required', 'This is a test booking. Choose a driver marked Test driver.'],
    ['test_driver_not_allowed', 'This driver is a test driver and cannot take a real booking.'],
    [
      'test_driver_rule',
      'A TEST booking takes only a test driver, and a real booking never does. Reload the page and choose again.',
    ],
    // Phase 104 (O-2): the demo driver and the demo rides of the store review go only with each other.
    [
      'demo_driver_rule',
      'The demo driver takes only the three demo rides for store review, and no other driver takes them. Choose another driver.',
    ],
    ['something_else', 'Could not save. Check your connection and try again.'],
  ])('a 422 %s shows its sentence and re-enables the buttons', async (code, text) => {
    const user = userEvent.setup()
    fetchMock.mockResolvedValue({ ok: false, status: 422, json: async () => ({ error: code }) })
    const { onSaved } = setup()
    await user.selectOptions(driverSelect(), 'd-anna')
    await user.click(primary('Assign driver'))
    const alert = await screen.findByText(text, { selector: '[role="alert"]' })
    expect(alert).toBeTruthy()
    expect(onSaved).not.toHaveBeenCalled()
    expect(primary('Assign driver').disabled).toBe(false)
    expect((screen.getByRole('button', { name: 'Close without assigning' }) as HTMLButtonElement).disabled).toBe(false)
  })

  it('a network failure shows the generic line and re-enables the buttons', async () => {
    const user = userEvent.setup()
    fetchMock.mockRejectedValue(new Error('offline'))
    setup()
    await user.selectOptions(driverSelect(), 'd-anna')
    await user.click(primary('Assign driver'))
    await screen.findByText('Could not save. Check your connection and try again.')
    expect(primary('Assign driver').disabled).toBe(false)
  })

  it('assignRefusalMessage maps every known code', () => {
    expect(assignRefusalMessage('vehicle_required')).toMatch(/^Choose a vehicle/)
    expect(assignRefusalMessage(undefined)).toBe('Could not save. Check your connection and try again.')
  })

  it('pending: shows Assigning..., ignores a second click and cannot be dismissed', async () => {
    const user = userEvent.setup()
    fetchMock.mockReturnValue(new Promise(() => {}))
    const { onClose } = setup()
    await user.selectOptions(driverSelect(), 'd-anna')
    const btn = primary('Assign driver')
    await user.click(btn)
    expect(screen.getByRole('button', { name: 'Assigning...' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Assigning...' }))
    fireEvent.submit(btn.closest('form') as HTMLFormElement)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    fireEvent.keyDown(document, { key: 'Escape' })
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(onClose).not.toHaveBeenCalled()
  })
})

describe('AssignDriverDialog - change driver', () => {
  const current = { driverId: 'd-anna', driverName: 'Anna', vehicleId: 'v-e1', vehicle: E1 }

  it('leaves the current driver out and preselects Keep the current vehicle', () => {
    setup({ mode: 'change_driver', current })
    expect(screen.getByRole('heading', { name: 'Change driver' })).toBeTruthy()
    expect(within(driverSelect()).queryByText('Anna')).toBeNull()
    expect(within(driverSelect()).getByText('Boris')).toBeTruthy()
    const keep = screen.getByRole('radio', { name: 'Keep the current vehicle (E-Class · 1AB 2345)' }) as HTMLInputElement
    expect(keep.checked).toBe(true)
    expect(screen.getByRole('button', { name: 'Keep current setup' })).toBeTruthy()
  })

  it('submitting right after choosing the driver sends the kept vehicle id', async () => {
    const user = userEvent.setup()
    const { onSaved } = setup({ mode: 'change_driver', current })
    await user.selectOptions(driverSelect(), 'd-boris')
    await user.click(primary('Change driver'))
    await waitFor(() => expect(onSaved).toHaveBeenCalled())
    expect(fetchMock.mock.calls[0][0]).toBe('/api/admin/bookings/b1/assign')
    expect(lastBody()).toEqual({ driver_id: 'd-boris', vehicle_id: 'v-e1' })
  })

  it('the default option follows the driver select at once and can be chosen', async () => {
    const user = userEvent.setup()
    const { onSaved } = setup({ mode: 'change_driver', current })
    await user.selectOptions(driverSelect(), 'd-carl')
    expect(screen.getByText('Carl has no default vehicle.')).toBeTruthy()
    await user.selectOptions(driverSelect(), 'd-boris')
    expect(screen.queryByText('Carl has no default vehicle.')).toBeNull()
    await user.click(screen.getByRole('radio', { name: /Use Boris's default vehicle \(S-Class · 3EF 4567\)/ }))
    await user.click(primary('Change driver'))
    await waitFor(() => expect(onSaved).toHaveBeenCalled())
    expect(lastBody()).toEqual({ driver_id: 'd-boris', vehicle_id: 'v-s1' })
  })

  it('a chosen default that stops being usable after a driver change falls back to Keep', async () => {
    const user = userEvent.setup()
    setup({ mode: 'change_driver', current })
    await user.selectOptions(driverSelect(), 'd-boris')
    await user.click(screen.getByRole('radio', { name: /Use Boris's default vehicle/ }))
    await user.selectOptions(driverSelect(), 'd-carl')
    expect((screen.getByRole('radio', { name: /Keep the current vehicle/ }) as HTMLInputElement).checked).toBe(true)
  })

  it('a switched-off current vehicle is not offered as Keep and never sent (site booking, new driver without a usable default)', async () => {
    const user = userEvent.setup()
    const { onSaved } = setup({
      mode: 'change_driver',
      current: { driverId: 'd-anna', driverName: 'Anna', vehicleId: 'v-off', vehicle: OFF },
    })
    expect(screen.queryByRole('radio', { name: /Keep the current vehicle/ })).toBeNull()
    await user.selectOptions(driverSelect(), 'd-carl')
    expect(screen.getByText('Carl has no default vehicle.')).toBeTruthy()
    expect((screen.getByRole('radio', { name: /No vehicle yet/ }) as HTMLInputElement).checked).toBe(true)
    await user.click(primary('Change driver'))
    await waitFor(() => expect(onSaved).toHaveBeenCalled())
    expect(lastBody().vehicle_id ?? null).toBeNull()
    expect(JSON.stringify(lastBody())).not.toContain('v-off')
  })

  it('a switched-off current vehicle with a usable new default falls to that default, never to the dead car', async () => {
    const user = userEvent.setup()
    const { onSaved } = setup({
      mode: 'change_driver',
      current: { driverId: 'd-carl', driverName: 'Carl', vehicleId: 'v-off', vehicle: OFF },
    })
    await user.selectOptions(driverSelect(), 'd-boris')
    expect(screen.queryByRole('radio', { name: /Keep the current vehicle/ })).toBeNull()
    await user.click(primary('Change driver'))
    await waitFor(() => expect(onSaved).toHaveBeenCalled())
    expect(lastBody()).toEqual({ driver_id: 'd-boris', vehicle_id: 'v-s1' })
  })

  it('a partner booking with a switched-off current vehicle starts on Choose another vehicle with the primary disabled', async () => {
    const user = userEvent.setup()
    setup({
      mode: 'change_driver',
      booking: { vehicleClass: 'business', bookingSource: 'gnet' },
      current: { driverId: 'd-anna', driverName: 'Anna', vehicleId: 'v-off', vehicle: OFF },
    })
    await user.selectOptions(driverSelect(), 'd-carl')
    expect(screen.queryByRole('radio', { name: /Keep the current vehicle/ })).toBeNull()
    expect((screen.getByRole('radio', { name: /Choose another vehicle/ }) as HTMLInputElement).checked).toBe(true)
    expect(primary('Change driver').disabled).toBe(true)
  })

  it('a booking without a vehicle offers no Keep radio', () => {
    setup({ mode: 'change_driver', current: { driverId: 'd-anna', vehicleId: null, vehicle: null } })
    expect(screen.queryByRole('radio', { name: /Keep the current vehicle/ })).toBeNull()
  })
})

describe('AssignDriverDialog - change vehicle', () => {
  const current = { driverId: 'd-anna', driverName: 'Anna', vehicleId: 'v-e1', vehicle: E1 }

  it('shows the driver as text, the select with the current vehicle and the helper', () => {
    setup({ mode: 'change_vehicle', current })
    expect(screen.getByRole('heading', { name: 'Change vehicle' })).toBeTruthy()
    expect(screen.queryByLabelText('Driver')).toBeNull()
    expect(screen.getByText('Anna')).toBeTruthy()
    expect(screen.queryByRole('radio')).toBeNull()
    expect((screen.getByLabelText('Vehicle', { selector: 'select' }) as HTMLSelectElement).value).toBe('v-e1')
    expect(
      screen.getByText('The driver sees the new vehicle on the trip sheet. Cabinet drivers also get a notification.'),
    ).toBeTruthy()
    expect(screen.queryByText('GNet receives the new vehicle with the next update.')).toBeNull()
    expect(screen.getByRole('button', { name: 'Keep current setup' })).toBeTruthy()
  })

  it('a partner booking adds the GNet helper line', () => {
    setup({ mode: 'change_vehicle', current, booking: { vehicleClass: 'business', bookingSource: 'gnet' } })
    expect(screen.getByText('GNet receives the new vehicle with the next update.')).toBeTruthy()
  })

  it('PATCHes /vehicle and never calls the assign route', async () => {
    const user = userEvent.setup()
    fetchMock.mockResolvedValue({ ok: true, status: 200, json: async () => ({ ok: true }) })
    const { onSaved } = setup({ mode: 'change_vehicle', current })
    await user.selectOptions(screen.getByLabelText('Vehicle', { selector: 'select' }), 'v-s1')
    expect(screen.getByText('Upgrade: booked as Business, runs in a First Class vehicle.')).toBeTruthy()
    await user.click(primary('Save vehicle'))
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(undefined))
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0][0]).toBe('/api/admin/bookings/b1/vehicle')
    expect((fetchMock.mock.calls[0][1] as { method: string }).method).toBe('PATCH')
    expect(lastBody()).toEqual({ vehicle_id: 'v-s1' })
    expect(fetchMock.mock.calls.some((c) => String(c[0]).endsWith('/assign'))).toBe(false)
  })

  it('shows the refusal sentence from the vehicle route', async () => {
    const user = userEvent.setup()
    fetchMock.mockResolvedValue({ ok: false, status: 422, json: async () => ({ error: 'vehicle_inactive' }) })
    setup({ mode: 'change_vehicle', current })
    await user.selectOptions(screen.getByLabelText('Vehicle', { selector: 'select' }), 'v-e2')
    await user.click(primary('Save vehicle'))
    await screen.findByText('This vehicle is switched off. Choose another.')
  })
})

// Phase 100 plan 28 (S8, D-09, T13): the dialog offers only the drivers the server accepts.
describe('AssignDriverDialog - the Test driver rule', () => {
  const TESTER = driver('d-tina', 'Tina', { is_test: true, default_vehicle_id: 'v-e1' })
  const TESTER_2 = driver('d-tom', 'Tom', { is_test: true })
  const REAL = driver('d-rita', 'Rita', { is_test: false })
  const MIXED = [ANNA, TESTER, REAL, TESTER_2]
  const HINT = 'Test booking: only drivers marked Test driver are listed.'
  const NONE_LINE = 'No driver is marked Test driver.'

  function optionValues() {
    return Array.from(driverSelect().options)
      .map((o) => o.value)
      .filter(Boolean)
  }

  it('T13: a test booking lists the test drivers only, with the hint', () => {
    setup({ bookingIsTest: true, drivers: MIXED })
    expect(optionValues()).toEqual(['d-tina', 'd-tom'])
    expect(screen.getByText(HINT)).toBeTruthy()
    expect(screen.queryByText(NONE_LINE)).toBeNull()
    expect(driverSelect().disabled).toBe(false)
  })

  it('T13: any other booking lists no test driver and shows no hint', () => {
    setup({ drivers: MIXED })
    // a driver row without the field (before migration 121) counts as not a test driver
    expect(optionValues()).toEqual(['d-anna', 'd-rita'])
    expect(screen.queryByText(HINT)).toBeNull()
    expect(screen.queryByText(NONE_LINE)).toBeNull()
  })

  it('a test booking can be assigned to a test driver', async () => {
    const user = userEvent.setup()
    const { onSaved } = setup({ bookingIsTest: true, drivers: MIXED })
    await user.selectOptions(driverSelect(), 'd-tina')
    await user.click(primary('Assign driver'))
    await waitFor(() => expect(onSaved).toHaveBeenCalled())
    expect(lastBody()).toEqual({ driver_id: 'd-tina', vehicle_id: 'v-e1' })
  })

  it('empty state: no test driver disables the select, links to Drivers and keeps the primary disabled', () => {
    setup({ bookingIsTest: true, drivers: DRIVERS })
    const select = driverSelect()
    expect(select.disabled).toBe(true)
    expect(Array.from(select.options).map((o) => o.textContent)).toEqual(['No test driver'])
    expect(select.options[0].disabled).toBe(true)
    expect(screen.getByText(NONE_LINE)).toBeTruthy()
    const link = screen.getByRole('link', { name: 'Open Drivers' })
    expect(link.getAttribute('href')).toBe('/admin/drivers')
    expect(link.style.minHeight).toBe('44px')
    expect(primary('Assign driver').disabled).toBe(true)
  })

  it('change driver: the current driver is left out of the test drivers', () => {
    setup({
      mode: 'change_driver',
      bookingIsTest: true,
      drivers: MIXED,
      current: { driverId: 'd-tina', driverName: 'Tina', vehicleId: null, vehicle: null },
    })
    expect(optionValues()).toEqual(['d-tom'])
  })

  it('change driver: when the only test driver already has the trip, nobody is offered and no false line shows', () => {
    setup({
      mode: 'change_driver',
      bookingIsTest: true,
      drivers: [ANNA, TESTER],
      current: { driverId: 'd-tina', driverName: 'Tina', vehicleId: null, vehicle: null },
    })
    expect(driverSelect().disabled).toBe(true)
    expect(within(driverSelect()).getByText('No test driver')).toBeTruthy()
    expect(screen.queryByText(NONE_LINE)).toBeNull()
    expect(primary('Change driver').disabled).toBe(true)
  })

  it('loading: a test booking says nothing about missing test drivers yet', () => {
    setup({ bookingIsTest: true, drivers: [], loading: true })
    expect(within(driverSelect()).getByText('Loading...')).toBeTruthy()
    expect(screen.queryByText(NONE_LINE)).toBeNull()
    expect(screen.queryByRole('link', { name: 'Open Drivers' })).toBeNull()
  })

  it('change vehicle: no driver list, so no hint and no empty state', () => {
    setup({
      mode: 'change_vehicle',
      bookingIsTest: true,
      drivers: DRIVERS,
      current: { driverId: 'd-anna', driverName: 'Anna', vehicleId: 'v-e1', vehicle: E1 },
    })
    expect(screen.getByText('Anna')).toBeTruthy()
    expect(screen.queryByText(HINT)).toBeNull()
    expect(screen.queryByText(NONE_LINE)).toBeNull()
    expect(primary('Save vehicle').disabled).toBe(false)
  })
})

// Phase 100 plan 41 (UWR-07): an empty list that was never read is not "nobody is marked".
describe('AssignDriverDialog - the driver list could not be read', () => {
  const FAILED = 'Could not load the drivers. Close this window and open the booking again.'
  const NONE_LINE = 'No driver is marked Test driver.'
  const current = { driverId: 'd-anna', driverName: 'Anna', vehicleId: 'v-e1', vehicle: E1 }

  function expectUnavailableSelect() {
    const select = driverSelect()
    expect(select.disabled).toBe(true)
    expect(Array.from(select.options).map((o) => o.textContent)).toEqual(['Drivers unavailable'])
    expect(select.options[0].disabled).toBe(true)
    const line = screen.getByText(FAILED)
    expect(line.getAttribute('role')).toBeNull()
    expect(line.getAttribute('aria-live')).toBeNull()
    expect(select.getAttribute('aria-describedby')?.split(' ')).toContain(line.id)
    expect(screen.queryByText(NONE_LINE)).toBeNull()
    expect(screen.queryByRole('link', { name: 'Open Drivers' })).toBeNull()
  }

  it('a test booking says the drivers could not be loaded, never that no driver is marked', () => {
    setup({ bookingIsTest: true, drivers: [], driversUnavailable: true })
    expectUnavailableSelect()
    expect(screen.queryByText('No test driver')).toBeNull()
    expect(primary('Assign driver').disabled).toBe(true)
  })

  it('a real booking says the same', () => {
    setup({ drivers: [], driversUnavailable: true })
    expectUnavailableSelect()
    expect(screen.queryByText('No active drivers')).toBeNull()
    expect(primary('Assign driver').disabled).toBe(true)
  })

  it('cannot send an assignment without a driver', () => {
    setup({ drivers: [], driversUnavailable: true })
    fireEvent.submit(primary('Assign driver').closest('form') as HTMLFormElement)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('a read list without a test driver does not say the read failed', () => {
    setup({ bookingIsTest: true, drivers: DRIVERS, driversUnavailable: false })
    expect(screen.queryByText(FAILED)).toBeNull()
    expect(within(driverSelect()).getByText('No test driver')).toBeTruthy()
    expect(screen.getByText(NONE_LINE)).toBeTruthy()
  })

  it('loading: neither sentence', () => {
    setup({ bookingIsTest: true, drivers: [], driversUnavailable: true, loading: true })
    expect(within(driverSelect()).getByText('Loading...')).toBeTruthy()
    expect(screen.queryByText(FAILED)).toBeNull()
    expect(screen.queryByText(NONE_LINE)).toBeNull()
  })

  it('change vehicle: the driver of the assignment is still shown and the vehicle can be saved', async () => {
    const user = userEvent.setup()
    fetchMock.mockResolvedValue({ ok: true, status: 200, json: async () => ({ ok: true }) })
    const { onSaved } = setup({ mode: 'change_vehicle', current, drivers: [], driversUnavailable: true })
    expect(screen.getByText('Anna')).toBeTruthy()
    expect(screen.getByText(FAILED)).toBeTruthy()
    await user.selectOptions(screen.getByLabelText('Vehicle', { selector: 'select' }), 'v-s1')
    await user.click(primary('Save vehicle'))
    await waitFor(() => expect(onSaved).toHaveBeenCalled())
    expect(lastBody()).toEqual({ vehicle_id: 'v-s1' })
  })
})

// Phase 100 plan 41 (UIN-05): after a refusal by the rule the list the office chooses from is read again.
describe('AssignDriverDialog - a fresh list after a refusal by the rule', () => {
  function refuse(status: number, error: string) {
    fetchMock.mockResolvedValue({ ok: false, status, json: async () => ({ error }) })
  }
  async function assignAnna(over: Partial<AssignDriverDialogProps>) {
    const user = userEvent.setup()
    const view = setup(over)
    await user.selectOptions(driverSelect(), 'd-anna')
    await user.click(primary('Assign driver'))
    await screen.findByRole('alert')
    return { user, ...view }
  }

  it.each([
    ['test_driver_required', 'This is a test booking. Choose a driver marked Test driver.'],
    ['test_driver_not_allowed', 'This driver is a test driver and cannot take a real booking.'],
  ])('%s shows its sentence and asks for a fresh list once', async (code, text) => {
    refuse(422, code)
    const onStale = vi.fn()
    await assignAnna({ onStale })
    expect(screen.getByRole('alert').textContent).toBe(text)
    expect(onStale).toHaveBeenCalledTimes(1)
  })

  it.each([
    [422, 'driver_phone_missing'],
    [422, 'test_driver_rule'],
    [422, 'vehicle_inactive'],
    [500, 'Server error'],
  ])('a %s %s does not ask for a fresh list', async (status, code) => {
    refuse(status, code)
    const onStale = vi.fn()
    await assignAnna({ onStale })
    expect(onStale).not.toHaveBeenCalled()
  })

  it('takes a driver who is no longer offered out of the selection and keeps the error line', async () => {
    refuse(422, 'test_driver_not_allowed')
    const props: AssignDriverDialogProps = {
      mode: 'assign',
      bookingId: 'b1',
      booking: { vehicleClass: 'business', bookingSource: 'website' },
      current: null,
      drivers: DRIVERS,
      vehicles: VEHICLES,
      onClose: () => {},
      onSaved: () => {},
    }
    const user = userEvent.setup()
    const view = render(<AssignDriverDialog {...props} />)
    await user.selectOptions(driverSelect(), 'd-anna')
    await user.click(primary('Assign driver'))
    await screen.findByRole('alert')
    view.rerender(<AssignDriverDialog {...props} drivers={[{ ...ANNA, is_test: true }, BORIS, CARL]} />)
    // nobody else is selected in his place
    expect(driverSelect().value).toBe('')
    expect(driverSelect().selectedOptions[0].textContent).toBe('Select driver...')
    expect(primary('Assign driver').disabled).toBe(true)
    expect(screen.getByRole('alert').textContent).toBe('This driver is a test driver and cannot take a real booking.')
  })

  it('keeps a driver who is still offered', async () => {
    const props: AssignDriverDialogProps = {
      mode: 'assign',
      bookingId: 'b1',
      booking: { vehicleClass: 'business', bookingSource: 'website' },
      current: null,
      drivers: DRIVERS,
      vehicles: VEHICLES,
      onClose: () => {},
      onSaved: () => {},
    }
    const user = userEvent.setup()
    const view = render(<AssignDriverDialog {...props} />)
    await user.selectOptions(driverSelect(), 'd-boris')
    view.rerender(<AssignDriverDialog {...props} drivers={[BORIS, CARL]} />)
    expect(driverSelect().value).toBe('d-boris')
    expect(primary('Assign driver').disabled).toBe(false)
  })
})
