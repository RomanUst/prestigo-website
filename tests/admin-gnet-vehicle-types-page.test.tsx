import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, waitFor, within, fireEvent } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { GnetVehicleClass, GnetVehicleTypeRow } from '@/lib/gnet-admin-schemas'

// Phase 95-10: GNet admin section, Vehicle types tab (MAP-01, D-06, D-07, D-08).
// All network calls are stubbed; nothing here touches Supabase.

import GnetVehicleTypesPanel from '@/components/admin/gnet/GnetVehicleTypesPanel'
import GnetVehicleTypesPage from '@/app/(internal)/admin/(dashboard)/gnet/vehicle-types/page'

const STAMP = '2026-12-14T09:00:00.000Z'

function row(
  gnet_type: string,
  vehicle_class: GnetVehicleClass,
  is_exact: boolean,
  note: string | null = null,
): GnetVehicleTypeRow {
  return { gnet_type, vehicle_class, is_exact, note, created_at: STAMP, updated_at: STAMP }
}

// The 12 rows migration 104 seeds (D-06), in the order the API returns them (gnet_type ascending).
const SEED: GnetVehicleTypeRow[] = [
  row('SEDAN', 'business', true),
  row('SEDAN_CORP', 'business', false),
  row('SEDAN_ECONOMY', 'business', false),
  row('SEDAN_HYBRID', 'business', false),
  row('SEDAN_LUX', 'first_class', true),
  row('SUV', 'business_van', false),
  row('SUV_CORP', 'business_van', false),
  row('SUV_LUX', 'business_van', false),
  row('VAN_CORP', 'business_van', false),
  row('VAN_MINI', 'business_van', false),
  row('VAN_MINI_ECONOMY', 'business_van', false),
  row('VAN_MINI_LUXURY', 'business_van', true),
]

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

let fetchMock: ReturnType<typeof vi.fn>

beforeEach(() => {
  fetchMock = vi.fn()
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

function stubList(rows: GnetVehicleTypeRow[]) {
  fetchMock.mockResolvedValueOnce(jsonResponse({ vehicleTypes: rows }))
}

async function renderPanel(rows: GnetVehicleTypeRow[] = SEED) {
  stubList(rows)
  const utils = render(<GnetVehicleTypesPanel />)
  if (rows.length > 0) await screen.findByTestId(`gnet-vehicle-type-row-${rows[0].gnet_type}`)
  return utils
}

describe('GnetVehicleTypesPanel list (Task 1)', () => {
  it('the page renders the panel and fetches the mappings on mount', async () => {
    stubList(SEED)
    render(<GnetVehicleTypesPage />)
    await screen.findByTestId('gnet-vehicle-type-row-SEDAN')
    expect(fetchMock).toHaveBeenCalledWith('/api/admin/gnet/vehicle-types')
  })

  it('shows the 12 seeded rows sorted by GNet type with SEDAN, SEDAN_LUX and VAN_MINI_LUXURY exact', async () => {
    // Hand the rows over unsorted: the panel must sort them itself.
    await renderPanel([...SEED].reverse())
    const rows = screen.getAllByTestId(/^gnet-vehicle-type-row-/)
    expect(rows.map((r) => r.getAttribute('data-testid'))).toEqual(
      SEED.map((s) => `gnet-vehicle-type-row-${s.gnet_type}`),
    )
    const exact = rows
      .filter((r) => within(r).queryByText('Exact'))
      .map((r) => r.getAttribute('data-testid')?.replace('gnet-vehicle-type-row-', ''))
    expect(exact).toEqual(['SEDAN', 'SEDAN_LUX', 'VAN_MINI_LUXURY'])
    expect(screen.getAllByText('Substitution')).toHaveLength(9)
  })

  it('shows the class labels from VEHICLE_CLASS_LABELS, not the raw enum values', async () => {
    await renderPanel()
    expect(within(screen.getByTestId('gnet-vehicle-type-row-SEDAN')).getByText('Business')).toBeInTheDocument()
    expect(within(screen.getByTestId('gnet-vehicle-type-row-SEDAN_LUX')).getByText('First Class')).toBeInTheDocument()
    expect(within(screen.getByTestId('gnet-vehicle-type-row-SUV')).getByText('Business Van')).toBeInTheDocument()
    expect(screen.queryByText('first_class')).not.toBeInTheDocument()
  })

  it('renders the GNet type in monospace and shows a muted dash when the note is empty', async () => {
    await renderPanel([row('SUV_LUX', 'business_van', false, 'Nearest class we run'), row('SEDAN', 'business', true)])
    const typeCell = screen.getByText('SUV_LUX')
    expect(typeCell.closest('td')).toHaveStyle({ fontFamily: 'monospace' })
    const suv = screen.getByTestId('gnet-vehicle-type-row-SUV_LUX')
    expect(within(suv).getByText('Nearest class we run')).toBeInTheDocument()
    const sedan = screen.getByTestId('gnet-vehicle-type-row-SEDAN')
    const noteCell = within(sedan).getByText('-')
    expect(noteCell.closest('td')).toHaveStyle({ color: 'var(--admin-text-muted)' })
  })

  it('shows the helper line, the Add mapping button and the column headers', async () => {
    await renderPanel()
    expect(
      screen.getByText(
        'Maps the vehicle type GNet asks for to the class we dispatch. A type that is not listed is refused with a reason.',
      ),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Add mapping' })).toBeInTheDocument()
    for (const name of ['GNet type', 'Dispatched class', 'Match', 'Note', 'Actions']) {
      expect(screen.getByRole('columnheader', { name })).toBeInTheDocument()
    }
  })

  it('truncates long notes with a title so the layout stays the same for one or many rows', async () => {
    const long = 'N'.repeat(200)
    await renderPanel([row('SUV', 'business_van', false, long)])
    const cell = within(screen.getByTestId('gnet-vehicle-type-row-SUV')).getByText(long)
    expect(cell).toHaveAttribute('title', long)
    expect(cell).toHaveStyle({ whiteSpace: 'nowrap', textOverflow: 'ellipsis' })
  })

  it('shows one Loading... row spanning every column while the request is pending', async () => {
    fetchMock.mockReturnValueOnce(new Promise(() => {}))
    render(<GnetVehicleTypesPanel />)
    const cell = screen.getByText('Loading...')
    expect(cell).toHaveAttribute('colspan', '5')
  })

  it('shows the empty state with its body', async () => {
    stubList([])
    render(<GnetVehicleTypesPanel />)
    expect(await screen.findByText('No vehicle types mapped')).toBeInTheDocument()
    expect(
      screen.getByText('Every reservation is refused until a GNet type is mapped. Add the first mapping.'),
    ).toBeInTheDocument()
  })

  it('shows the load error as an alert and Refresh vehicle types refetches', async () => {
    const user = userEvent.setup()
    fetchMock.mockResolvedValueOnce(jsonResponse({ error: 'x' }, 500))
    render(<GnetVehicleTypesPanel />)
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('Could not load vehicle types. Refresh to retry.')
    expect(screen.queryByText('No vehicle types mapped')).not.toBeInTheDocument()

    stubList(SEED)
    await user.click(within(alert).getByRole('button', { name: 'Refresh vehicle types' }))
    await screen.findByTestId('gnet-vehicle-type-row-SEDAN')
    expect(fetchMock).toHaveBeenCalledTimes(2)
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument())
  })

  it('treats a network failure like a failed load', async () => {
    fetchMock.mockRejectedValueOnce(new Error('offline'))
    render(<GnetVehicleTypesPanel />)
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load vehicle types. Refresh to retry.')
  })
})

// ---------------------------------------------------------------------------
// Task 2: add and edit a mapping
// ---------------------------------------------------------------------------

function typeInput() {
  return screen.getByLabelText('GNet type') as HTMLInputElement
}
function classSelect() {
  return screen.getByLabelText('Dispatched class') as HTMLSelectElement
}
function dialog() {
  return screen.getByRole('dialog')
}

async function openAdd(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { name: 'Add mapping' }))
  return screen.getByRole('dialog')
}

describe('GnetVehicleTypeForm add (Task 2)', () => {
  it('opens Add mapping with the empty fields and Match defaulting to Substitution', async () => {
    const user = userEvent.setup()
    await renderPanel()
    await openAdd(user)
    expect(within(dialog()).getByRole('heading', { name: 'Add mapping' })).toBeInTheDocument()

    expect(typeInput().value).toBe('')
    expect(typeInput()).toHaveAttribute('maxlength', '50')
    expect(typeInput()).toHaveAttribute('autocapitalize', 'characters')
    expect(
      screen.getByText('As GNet sends it, for example SUV_LUX. Capital letters, digits and underscores only.'),
    ).toBeInTheDocument()

    expect(classSelect().value).toBe('')
    const options = within(classSelect()).getAllByRole('option')
    expect(options.map((o) => o.textContent)).toEqual(['Choose a class', 'Business', 'First Class', 'Business Van'])
    expect(options[0]).toBeDisabled()

    const match = within(dialog()).getByRole('group', { name: 'Match' })
    const exact = within(match).getByRole('radio', { name: 'Exact match' }) as HTMLInputElement
    const substitution = within(match).getByRole('radio', { name: 'Substitution' }) as HTMLInputElement
    expect(exact.checked).toBe(false)
    expect(substitution.checked).toBe(true)
    expect(substitution).toHaveStyle({ accentColor: 'var(--admin-accent)' })
    expect(within(match).getByText('The dispatched class is what the partner asked for.')).toBeInTheDocument()
    expect(
      within(match).getByText(
        'The partner asked for a different kind of vehicle. Bookings show a Substitution chip.',
      ),
    ).toBeInTheDocument()

    expect(screen.getByLabelText('Note')).toHaveAttribute('maxlength', '200')
    expect(within(dialog()).getByRole('button', { name: 'Cancel' })).toBeInTheDocument()
    // No validation copy before a submit attempt.
    expect(screen.queryByText('Choose a dispatched class.')).not.toBeInTheDocument()
  })

  it('upper-cases the GNet type as the operator types', async () => {
    const user = userEvent.setup()
    await renderPanel()
    await openAdd(user)
    await user.type(typeInput(), 'suv_lux')
    expect(typeInput().value).toBe('SUV_LUX')
  })

  it('shows the type and class validation copy only after a submit attempt and sends nothing', async () => {
    const user = userEvent.setup()
    await renderPanel()
    await openAdd(user)
    await user.type(typeInput(), 'bad type!')
    await user.click(within(dialog()).getByRole('button', { name: 'Add mapping' }))

    expect(
      screen.getByText('Use capital letters, digits and underscores only, up to 50 characters.'),
    ).toBeInTheDocument()
    expect(screen.getByText('Choose a dispatched class.')).toBeInTheDocument()
    expect(fetchMock).toHaveBeenCalledTimes(1) // the initial list only
  })

  it('an empty type is invalid too', async () => {
    const user = userEvent.setup()
    await renderPanel()
    await openAdd(user)
    await user.click(within(dialog()).getByRole('button', { name: 'Add mapping' }))
    expect(
      screen.getByText('Use capital letters, digits and underscores only, up to 50 characters.'),
    ).toBeInTheDocument()
  })

  it('POSTs { gnet_type, vehicle_class, is_exact, note }, closes the modal and inserts the row in sorted position', async () => {
    const user = userEvent.setup()
    await renderPanel()
    await openAdd(user)
    await user.type(typeInput(), 'suv_lux2')
    await user.selectOptions(classSelect(), 'first_class')
    await user.click(within(dialog()).getByRole('radio', { name: 'Exact match' }))
    await user.type(screen.getByLabelText('Note'), '  Big SUV  ')

    const created = row('SUV_LUX2', 'first_class', true, 'Big SUV')
    fetchMock.mockResolvedValueOnce(jsonResponse({ vehicleType: created }, 201))
    await user.click(within(dialog()).getByRole('button', { name: 'Add mapping' }))

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    const [url, init] = fetchMock.mock.calls[1]
    expect(url).toBe('/api/admin/gnet/vehicle-types')
    expect(init.method).toBe('POST')
    expect(JSON.parse(init.body)).toEqual({
      gnet_type: 'SUV_LUX2',
      vehicle_class: 'first_class',
      is_exact: true,
      note: 'Big SUV',
    })
    const ids = screen.getAllByTestId(/^gnet-vehicle-type-row-/).map((r) => r.getAttribute('data-testid'))
    expect(ids.indexOf('gnet-vehicle-type-row-SUV_LUX2')).toBe(ids.indexOf('gnet-vehicle-type-row-SUV_LUX') + 1)
    expect(fetchMock).toHaveBeenCalledTimes(2) // no refetch
  })

  it('sends is_exact false and note null by default', async () => {
    const user = userEvent.setup()
    await renderPanel()
    await openAdd(user)
    await user.type(typeInput(), 'MINIBUS')
    await user.selectOptions(classSelect(), 'business_van')
    fetchMock.mockResolvedValueOnce(jsonResponse({ vehicleType: row('MINIBUS', 'business_van', false) }, 201))
    await user.click(within(dialog()).getByRole('button', { name: 'Add mapping' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({
      gnet_type: 'MINIBUS',
      vehicle_class: 'business_van',
      is_exact: false,
      note: null,
    })
  })

  it('shows Saving... and ignores a second submit while the request is pending', async () => {
    const user = userEvent.setup()
    await renderPanel()
    await openAdd(user)
    await user.type(typeInput(), 'MINIBUS')
    await user.selectOptions(classSelect(), 'business_van')

    let resolve!: (r: Response) => void
    fetchMock.mockReturnValueOnce(new Promise<Response>((r) => (resolve = r)))
    const submit = within(dialog()).getByRole('button', { name: 'Add mapping' })
    await user.click(submit)

    const saving = await within(dialog()).findByRole('button', { name: 'Saving...' })
    expect(saving).toBeDisabled()
    // A second submit (Enter in the field) sends nothing.
    await user.type(typeInput(), '{Enter}')
    await user.click(saving)
    expect(fetchMock).toHaveBeenCalledTimes(2)

    resolve(jsonResponse({ vehicleType: row('MINIBUS', 'business_van', false) }, 201))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('409 shows the duplicate message under GNet type and keeps the modal open', async () => {
    const user = userEvent.setup()
    await renderPanel()
    await openAdd(user)
    await user.type(typeInput(), 'SEDAN')
    await user.selectOptions(classSelect(), 'business')
    fetchMock.mockResolvedValueOnce(jsonResponse({ error: 'duplicate_type' }, 409))
    await user.click(within(dialog()).getByRole('button', { name: 'Add mapping' }))

    const msg = await screen.findByText('This GNet type is already mapped. Edit the existing row instead.')
    expect(dialog()).toContainElement(msg)
    expect(typeInput().value).toBe('SEDAN')
    expect(typeInput()).toHaveAttribute('aria-invalid', 'true')
    expect(screen.queryByText('Could not save the mapping. Check your connection and try again.')).not.toBeInTheDocument()
  })

  it('other failures show the save error above the action row with the input intact', async () => {
    const user = userEvent.setup()
    await renderPanel()
    await openAdd(user)
    await user.type(typeInput(), 'MINIBUS')
    await user.selectOptions(classSelect(), 'business_van')
    await user.type(screen.getByLabelText('Note'), 'keep me')
    fetchMock.mockResolvedValueOnce(jsonResponse({ error: 'boom' }, 500))
    await user.click(within(dialog()).getByRole('button', { name: 'Add mapping' }))

    const alert = await within(dialog()).findByRole('alert')
    expect(alert).toHaveTextContent('Could not save the mapping. Check your connection and try again.')
    expect(typeInput().value).toBe('MINIBUS')
    expect(classSelect().value).toBe('business_van')
    expect((screen.getByLabelText('Note') as HTMLInputElement).value).toBe('keep me')
    // The primary button is usable again.
    expect(within(dialog()).getByRole('button', { name: 'Add mapping' })).toBeEnabled()
  })

  it('a network failure shows the same save error', async () => {
    const user = userEvent.setup()
    await renderPanel()
    await openAdd(user)
    await user.type(typeInput(), 'MINIBUS')
    await user.selectOptions(classSelect(), 'business_van')
    fetchMock.mockRejectedValueOnce(new Error('offline'))
    await user.click(within(dialog()).getByRole('button', { name: 'Add mapping' }))
    expect(await within(dialog()).findByRole('alert')).toHaveTextContent(
      'Could not save the mapping. Check your connection and try again.',
    )
  })

  it('Cancel closes the modal without a request', async () => {
    const user = userEvent.setup()
    await renderPanel()
    await openAdd(user)
    await user.click(within(dialog()).getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})

describe('GnetVehicleTypeForm edit (Task 2)', () => {
  it('Edit mapping opens with the stored values and a read-only GNet type', async () => {
    const user = userEvent.setup()
    await renderPanel([row('SUV_LUX', 'business_van', false, 'old note'), row('SEDAN', 'business', true)])
    await user.click(screen.getByRole('button', { name: 'Edit mapping SUV_LUX' }))

    expect(within(dialog()).getByRole('heading', { name: 'Edit mapping' })).toBeInTheDocument()
    expect(typeInput().value).toBe('SUV_LUX')
    expect(typeInput()).toHaveAttribute('readonly')
    expect(typeInput()).toHaveAttribute('aria-readonly', 'true')
    expect(classSelect().value).toBe('business_van')
    expect((within(dialog()).getByRole('radio', { name: 'Substitution' }) as HTMLInputElement).checked).toBe(true)
    expect((screen.getByLabelText('Note') as HTMLInputElement).value).toBe('old note')
    expect(within(dialog()).getByRole('button', { name: 'Save changes' })).toBeInTheDocument()
  })

  it('opens an exact row with Exact match selected', async () => {
    const user = userEvent.setup()
    await renderPanel()
    await user.click(screen.getByRole('button', { name: 'Edit mapping SEDAN' }))
    expect((within(dialog()).getByRole('radio', { name: 'Exact match' }) as HTMLInputElement).checked).toBe(true)
  })

  it('PATCHes /{TYPE} without gnet_type in the body and replaces the row in place', async () => {
    const user = userEvent.setup()
    await renderPanel([row('SEDAN', 'business', true), row('SUV_LUX', 'business_van', false, 'old note')])
    await user.click(screen.getByRole('button', { name: 'Edit mapping SUV_LUX' }))
    await user.selectOptions(classSelect(), 'first_class')
    await user.click(within(dialog()).getByRole('radio', { name: 'Exact match' }))
    await user.clear(screen.getByLabelText('Note'))

    fetchMock.mockResolvedValueOnce(jsonResponse({ vehicleType: row('SUV_LUX', 'first_class', true) }))
    await user.click(within(dialog()).getByRole('button', { name: 'Save changes' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())

    const [url, init] = fetchMock.mock.calls[1]
    expect(url).toBe('/api/admin/gnet/vehicle-types/SUV_LUX')
    expect(init.method).toBe('PATCH')
    const body = JSON.parse(init.body)
    expect(body).toEqual({ vehicle_class: 'first_class', is_exact: true, note: null })
    expect(body).not.toHaveProperty('gnet_type')

    const updated = screen.getByTestId('gnet-vehicle-type-row-SUV_LUX')
    expect(within(updated).getByText('First Class')).toBeInTheDocument()
    expect(within(updated).getByText('Exact')).toBeInTheDocument()
    expect(screen.getAllByTestId(/^gnet-vehicle-type-row-/)).toHaveLength(2)
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('a failed PATCH shows the save error and keeps the row unchanged', async () => {
    const user = userEvent.setup()
    await renderPanel([row('SUV_LUX', 'business_van', false)])
    await user.click(screen.getByRole('button', { name: 'Edit mapping SUV_LUX' }))
    await user.selectOptions(classSelect(), 'business')
    fetchMock.mockResolvedValueOnce(jsonResponse({ error: 'x' }, 500))
    await user.click(within(dialog()).getByRole('button', { name: 'Save changes' }))
    expect(await within(dialog()).findByRole('alert')).toHaveTextContent(
      'Could not save the mapping. Check your connection and try again.',
    )
    expect(classSelect().value).toBe('business')
  })

  it('the edit buttons are 44x44 icon buttons', async () => {
    await renderPanel()
    const btn = screen.getByRole('button', { name: 'Edit mapping SEDAN' })
    expect(btn).toHaveStyle({ width: '44px', height: '44px' })
  })
})

// ---------------------------------------------------------------------------
// Task 3: remove a mapping through a consequence-stating confirmation
// ---------------------------------------------------------------------------

async function openRemove(user: ReturnType<typeof userEvent.setup>, type: string) {
  await user.click(screen.getByRole('button', { name: `Remove mapping ${type}` }))
  return screen.getByRole('dialog')
}

describe('GnetRemoveMappingDialog (Task 3)', () => {
  it('the trash button opens a confirmation that states the consequence, focus on Keep mapping', async () => {
    const user = userEvent.setup()
    await renderPanel()
    const dlg = await openRemove(user, 'SUV_LUX')

    expect(within(dlg).getByRole('heading', { name: 'Remove mapping for SUV_LUX?' })).toBeInTheDocument()
    expect(
      within(dlg).getByText(
        'New reservations with this type will be refused until you add it again. Existing bookings keep the Requested and Dispatched values they already show.',
      ),
    ).toBeInTheDocument()
    const keep = within(dlg).getByRole('button', { name: 'Keep mapping' })
    const remove = within(dlg).getByRole('button', { name: 'Remove mapping' })
    expect(keep).toHaveFocus()
    expect(remove).toHaveStyle({ background: 'var(--admin-danger-solid)', color: 'var(--admin-on-danger)' })
    // Nothing is sent until the operator confirms.
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('the trash buttons are 44x44 and hover to the danger colour', async () => {
    const user = userEvent.setup()
    await renderPanel()
    const trash = screen.getByRole('button', { name: 'Remove mapping SEDAN' })
    expect(trash).toHaveStyle({ width: '44px', height: '44px', color: 'var(--admin-text-muted)' })
    await user.hover(trash)
    expect(trash).toHaveStyle({ color: 'var(--status-danger-fg)' })
  })

  it('Keep mapping closes the dialog and the row stays, nothing sent', async () => {
    const user = userEvent.setup()
    await renderPanel()
    const dlg = await openRemove(user, 'SUV_LUX')
    await user.click(within(dlg).getByRole('button', { name: 'Keep mapping' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.getByTestId('gnet-vehicle-type-row-SUV_LUX')).toBeInTheDocument()
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('Esc and scrim click cancel while nothing is pending', async () => {
    const user = userEvent.setup()
    await renderPanel()
    await openRemove(user, 'SUV_LUX')
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

    await openRemove(user, 'SUV_LUX')
    await user.click(screen.getByRole('dialog'))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('confirming sends DELETE /{TYPE}; while pending both buttons are locked and Esc, scrim and a second click do nothing', async () => {
    const user = userEvent.setup()
    await renderPanel()
    const dlg = await openRemove(user, 'SUV_LUX')

    let resolve!: (r: Response) => void
    fetchMock.mockReturnValueOnce(new Promise<Response>((r) => (resolve = r)))
    await user.click(within(dlg).getByRole('button', { name: 'Remove mapping' }))

    const removing = await within(dlg).findByRole('button', { name: 'Removing...' })
    expect(removing).toBeDisabled()
    expect(within(dlg).getByRole('button', { name: 'Keep mapping' })).toBeDisabled()

    fireEvent.keyDown(document, { key: 'Escape' })
    await user.click(screen.getByRole('dialog')) // scrim
    await user.click(removing)
    expect(screen.getByRole('dialog')).toBeInTheDocument()

    expect(fetchMock).toHaveBeenCalledTimes(2)
    const [url, init] = fetchMock.mock.calls[1]
    expect(url).toBe('/api/admin/gnet/vehicle-types/SUV_LUX')
    expect(init.method).toBe('DELETE')

    resolve(jsonResponse({ ok: true }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('success closes the dialog, removes the row without a refetch and moves focus to Add mapping', async () => {
    const user = userEvent.setup()
    await renderPanel()
    const dlg = await openRemove(user, 'SUV_LUX')
    fetchMock.mockResolvedValueOnce(jsonResponse({ ok: true }))
    await user.click(within(dlg).getByRole('button', { name: 'Remove mapping' }))

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(screen.queryByTestId('gnet-vehicle-type-row-SUV_LUX')).not.toBeInTheDocument()
    expect(screen.getAllByTestId(/^gnet-vehicle-type-row-/)).toHaveLength(SEED.length - 1)
    expect(fetchMock).toHaveBeenCalledTimes(2) // list + delete, no refetch
    await waitFor(() => expect(screen.getByRole('button', { name: 'Add mapping' })).toHaveFocus())
  })

  it('removing the last row shows the empty state', async () => {
    const user = userEvent.setup()
    await renderPanel([row('SEDAN', 'business', true)])
    const dlg = await openRemove(user, 'SEDAN')
    fetchMock.mockResolvedValueOnce(jsonResponse({ ok: true }))
    await user.click(within(dlg).getByRole('button', { name: 'Remove mapping' }))
    expect(await screen.findByText('No vehicle types mapped')).toBeInTheDocument()
  })

  it('a failed DELETE shows the alert in the dialog, re-enables the buttons and keeps the row', async () => {
    const user = userEvent.setup()
    await renderPanel()
    const dlg = await openRemove(user, 'SUV_LUX')
    fetchMock.mockResolvedValueOnce(jsonResponse({ error: 'boom' }, 500))
    await user.click(within(dlg).getByRole('button', { name: 'Remove mapping' }))

    const alert = await within(dlg).findByRole('alert')
    expect(alert).toHaveTextContent('Could not remove mapping. Try again.')
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(within(dlg).getByRole('button', { name: 'Remove mapping' })).toBeEnabled()
    expect(within(dlg).getByRole('button', { name: 'Keep mapping' })).toBeEnabled()
    expect(screen.getByTestId('gnet-vehicle-type-row-SUV_LUX')).toBeInTheDocument()

    // Retry works and clears the error.
    fetchMock.mockResolvedValueOnce(jsonResponse({ ok: true }))
    await user.click(within(dlg).getByRole('button', { name: 'Remove mapping' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(screen.queryByTestId('gnet-vehicle-type-row-SUV_LUX')).not.toBeInTheDocument()
  })

  it('a network failure shows the same alert', async () => {
    const user = userEvent.setup()
    await renderPanel()
    const dlg = await openRemove(user, 'SUV_LUX')
    fetchMock.mockRejectedValueOnce(new Error('offline'))
    await user.click(within(dlg).getByRole('button', { name: 'Remove mapping' }))
    expect(await within(dlg).findByRole('alert')).toHaveTextContent('Could not remove mapping. Try again.')
    expect(screen.getByTestId('gnet-vehicle-type-row-SUV_LUX')).toBeInTheDocument()
  })

  it('a second open starts clean after a failure', async () => {
    const user = userEvent.setup()
    await renderPanel()
    let dlg = await openRemove(user, 'SUV_LUX')
    fetchMock.mockResolvedValueOnce(jsonResponse({ error: 'boom' }, 500))
    await user.click(within(dlg).getByRole('button', { name: 'Remove mapping' }))
    await within(dlg).findByRole('alert')
    await user.click(within(dlg).getByRole('button', { name: 'Keep mapping' }))

    dlg = await openRemove(user, 'SUV_LUX')
    expect(within(dlg).queryByRole('alert')).not.toBeInTheDocument()
  })
})
