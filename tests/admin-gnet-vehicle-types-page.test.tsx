import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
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
