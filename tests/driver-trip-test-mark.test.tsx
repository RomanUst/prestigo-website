import fs from 'node:fs'
import path from 'node:path'
import ts from 'typescript'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import TripCompleted from '@/app/(internal)/driver/trip/[token]/TripCompleted'
import TripDetails, { type TripDetailsProps } from '@/app/(internal)/driver/trip/[token]/TripDetails'
import { createFakeReservationDb } from './helpers/fake-reservation-db'

// Phase 100 plan 100-21 (CERT-01, D-10, S9): the TEST mark on the driver's trip sheet.

const h = vi.hoisted(() => ({
  db: null as unknown as { client: unknown },
  loadStopsSafe: vi.fn(),
  getNoShowThresholds: vi.fn(),
  getStartGate: vi.fn(),
  getNoShowView: vi.fn(),
}))

// RouteMap loads Google Maps.
vi.mock('@/components/booking/RouteMap', () => ({ default: () => <div data-testid="route-map" /> }))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
  redirect: vi.fn(),
  permanentRedirect: vi.fn(),
  usePathname: () => '/',
}))
vi.mock('@/lib/supabase', () => ({ createSupabaseServiceClient: () => h.db.client }))
vi.mock('@/lib/booking-stops', () => ({ loadStopsSafe: h.loadStopsSafe }))
vi.mock('@/lib/start-gate', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/start-gate')>()),
  getStartGate: h.getStartGate,
}))
vi.mock('@/lib/no-show', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/no-show')>()),
  getNoShowView: h.getNoShowView,
}))
vi.mock('@/lib/no-show-wait', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/no-show-wait')>()),
  getNoShowThresholds: h.getNoShowThresholds,
}))

const DRIVER = 'd0000000-0000-4000-8000-000000000001'
const TOKEN = 'a0000007-0000-4000-8000-000000000007'

// The select of the trip sheet as it was before this plan: the flag is the only column added.
const SELECT_BEFORE =
  'id, driver_id, status, trip_note, ' +
  'bookings!inner(id, booking_reference, booking_source, pickup_utc, pickup_date, pickup_time, ' +
  'origin_address, destination_address, origin_lat, origin_lng, destination_lat, destination_lng, ' +
  'client_first_name, client_last_name, flight_number, flight_iata, ' +
  'vehicle_class, distance_km, completed_at, no_show_requested_at, status, driver_id, ' +
  'payment_mode, payment_state, payment_amount_minor, payment_currency, ' +
  'landing_date, landing_time, pickup_offset_min, trip_type, hours, tour_title, tour_extra_hours, tour_description), ' +
  'drivers(name), ' +
  'vehicle_id, fleet_vehicles(make, model, color, plate)'

const selects: string[] = []

function setUpDb(extra: Record<string, unknown> = {}) {
  const booking = {
    id: 'b0000001-0000-4000-8000-000000000001',
    booking_reference: 'PRG-100',
    booking_source: null,
    pickup_utc: null,
    pickup_date: '2026-12-19',
    pickup_time: '10:30',
    origin_address: 'Prague Airport',
    destination_address: 'Wenceslas Square',
    origin_lat: 50.1,
    origin_lng: 14.26,
    destination_lat: 50.08,
    destination_lng: 14.42,
    client_first_name: 'Alice',
    client_last_name: 'Smith',
    flight_number: null,
    flight_iata: null,
    vehicle_class: 'business',
    distance_km: 12.4,
    completed_at: null,
    no_show_requested_at: null,
    status: 'assigned',
    driver_id: DRIVER,
    ...extra,
  }
  const row = {
    id: 'a0000008-0000-4000-8000-000000000008',
    driver_id: DRIVER,
    status: 'accepted',
    trip_note: null,
    vehicle_id: null,
    fleet_vehicles: null,
    drivers: { name: 'John Driver' },
    bookings: booking,
  }
  const reservationDb = createFakeReservationDb({
    bookings: { rows: [{ ...booking, passengers: 1, booked_minutes: null }] },
    booking_passengers: { rows: [] },
    booking_notes: { rows: [] },
    booking_location_parts: { rows: [] },
  })
  h.db = {
    client: {
      from: (table: string) => {
        if (table === 'driver_assignments') {
          return {
            select: (cols: string) => {
              selects.push(cols)
              return { eq: () => ({ single: async () => ({ data: row, error: null }) }) }
            },
          }
        }
        return reservationDb.client.from(table)
      },
    },
  }
}

async function loaderElement(options: { backHref?: string; showDriverFee?: boolean } = {}) {
  const mod = await import('@/app/(internal)/driver/trip/[token]/TripScreenForToken')
  return (await mod.default({ token: TOKEN, ...options })) as React.ReactElement<{ trip: { isTest?: boolean } }>
}

beforeEach(() => {
  selects.length = 0
  h.loadStopsSafe.mockResolvedValue([])
  h.getNoShowThresholds.mockResolvedValue({ airportMin: 60, cityMin: 15 })
  h.getStartGate.mockResolvedValue({ unlocksAtMs: null, open: true })
  h.getNoShowView.mockResolvedValue({ noShowAvailableAt: null, noShowRequestedAt: null })
  setUpDb()
  window.sessionStorage.clear()
  vi.stubGlobal('fetch', vi.fn())
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('trip sheet loader (S9)', () => {
  it('selects bookings.is_test and no other new column', async () => {
    await loaderElement()
    await loaderElement({ backHref: '/driver/rides', showDriverFee: true })
    expect(selects).toHaveLength(2)
    expect(selects[0].match(/\bis_test\b/g)).toHaveLength(1)
    // Backlog 999.15 added the read-only sign link of the assignment, nothing of the booking.
    expect(selects[0].replace(', is_test', '').replace('sign_token, ', '')).toBe(SELECT_BEFORE)
    expect(selects[1].replace(', driver_price_czk', '')).toBe(selects[0])
    expect(selects[0]).not.toMatch(/client_phone|client_email|deposit|amount_eur|price/i)
  })

  it('maps the column to the view field isTest; a row without it is not a test trip', async () => {
    expect((await loaderElement()).props.trip.isTest).toBe(false)
    setUpDb({ is_test: true })
    expect((await loaderElement()).props.trip.isTest).toBe(true)
  })
})

describe('trip sheet header (S9)', () => {
  it.each([
    ['token page', {}],
    ['cabinet ride', { backHref: '/driver/rides', showDriverFee: true }],
  ])('a test trip shows the chip TEST directly under the status badge (%s)', async (_name, options) => {
    setUpDb({ is_test: true })
    render(await loaderElement(options))
    const mark = screen.getByTestId('driver-test-mark')
    expect(mark).toHaveTextContent(/^TEST$/)
    const column = mark.parentElement as HTMLElement
    expect(column.style.display).toBe('flex')
    expect(column.style.flexDirection).toBe('column')
    expect(column.style.alignItems).toBe('flex-end')
    expect(column.children).toHaveLength(2)
    expect(column.children[0]).toHaveTextContent('Assigned')
    expect(column.children[1]).toBe(mark)
  })

  it('a trip that is not test keeps the header as it is: the status badge alone, no chip', async () => {
    const { container } = render(await loaderElement())
    expect(screen.queryByTestId('driver-test-mark')).not.toBeInTheDocument()
    expect(container.textContent ?? '').not.toContain('TEST')
    // The badge itself is the right child of the header row, without a wrapper.
    const badge = screen.getByText('Assigned').closest('span[style*="inline-flex"]') as HTMLElement
    expect((badge.parentElement as HTMLElement).style.justifyContent).toBe('space-between')
  })
})

const REFERENCE_MARKED = 'PRG-100 \u00b7 TEST'

function detailsProps(overrides: Partial<TripDetailsProps> = {}): TripDetailsProps {
  return {
    token: TOKEN,
    bookingReference: 'PRG-100',
    driverName: 'John Driver',
    vehicleLabel: 'Business Class',
    vehicle: null,
    flight: null,
    partnerNotes: [],
    pickupTime: '10:30',
    landing: null,
    freeWaitUntil: null,
    stops: [],
    draft: '',
    onDraftChange: () => {},
    ...overrides,
  }
}

/** The value next to the 'Booking' caption, in the details row and in the completed summary alike. */
function bookingValue(): string {
  return screen.getByText('Booking').nextElementSibling?.textContent ?? ''
}

/** Every text of the block except the value of the Booking row. */
function textWithoutBooking(container: HTMLElement): string {
  return (container.textContent ?? '').replace(bookingValue(), '')
}

describe('Booking row of the trip details (S9)', () => {
  it('reads the reference and TEST for a test trip and changes no other text', () => {
    const plain = render(<TripDetails {...detailsProps()} />)
    expect(bookingValue()).toBe('PRG-100')
    const plainRest = textWithoutBooking(plain.container)
    plain.unmount()

    const test = render(<TripDetails {...detailsProps({ isTest: true })} />)
    expect(bookingValue()).toBe(REFERENCE_MARKED)
    expect(textWithoutBooking(test.container)).toBe(plainRest)
  })

  it.each([
    [{ is_test: true }, REFERENCE_MARKED],
    [{}, 'PRG-100'],
  ])('the expanded sheet passes the flag of the trip on (%j)', async (extra, expected) => {
    setUpDb(extra)
    render(await loaderElement())
    fireEvent.click(screen.getByRole('button', { name: 'Show trip details' }))
    expect(bookingValue()).toBe(expected)
  })
})

describe('Booking row of the completed summary (S9)', () => {
  const SUMMARY = { bookingReference: 'PRG-100', pickupDate: '2026-12-19', completedAt: '2026-12-19T09:41:00Z' }

  it('reads the reference and TEST for a test trip and changes no other text', () => {
    const plain = render(<TripCompleted variant="in-session" summary={SUMMARY} />)
    expect(bookingValue()).toBe('PRG-100')
    const plainRest = textWithoutBooking(plain.container)
    plain.unmount()

    const test = render(<TripCompleted variant="in-session" summary={{ ...SUMMARY, isTest: true }} />)
    expect(bookingValue()).toBe(REFERENCE_MARKED)
    expect(textWithoutBooking(test.container)).toBe(plainRest)
  })

  it.each([
    [{ is_test: true }, REFERENCE_MARKED],
    [{}, 'PRG-100'],
  ])('completing the trip in session keeps the mark in the summary (%j)', async (extra, expected) => {
    setUpDb({ status: 'on_board', ...extra })
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        status: 200,
        json: async () => ({ ok: true, status: 'completed', nextStep: null, completedAt: '2026-12-19T09:41:00Z' }),
      })),
    )
    const user = userEvent.setup()
    render(await loaderElement())
    screen.getByRole('button', { name: /Next step/ }).focus()
    await user.keyboard('{Enter}')
    await user.click(screen.getByRole('button', { name: 'Yes, complete trip' }))
    await waitFor(() => expect(screen.getByText('Trip completed')).toBeInTheDocument())
    expect(bookingValue()).toBe(expected)
  })
})

// == T14 and D-25: the exchange log and the evidence view stay on the admin side ====================================

const REPO_ROOT = path.resolve(__dirname, '..')
const DRIVER_ROOTS = ['app/(internal)/driver', 'app/api/driver', 'components/driver', 'lib/driver-cabinet']
const CLIENT_ROOTS = ['app/[locale]', 'components']
const ADMIN_COMPONENTS = 'components/admin/'
// Module names, not paths, so the case needs no change when a file of a later plan appears.
const EVIDENCE_MODULES = [
  'GnetEvidenceSection',
  'GnetExchangeList',
  'GnetExchangeLogPanel',
  'gnet-exchange-read',
  'gnet-exchange-writer',
]

function sourceFiles(root: string): string[] {
  const abs = path.join(REPO_ROOT, root)
  if (!fs.existsSync(abs)) return []
  return fs.readdirSync(abs, { withFileTypes: true }).flatMap((entry) => {
    const rel = `${root}/${entry.name}`
    if (entry.isDirectory()) return entry.name === 'node_modules' ? [] : sourceFiles(rel)
    return /\.tsx?$/.test(entry.name) ? [rel] : []
  })
}

/** Every specifier of a source: static, side-effect, dynamic or require. */
function importSpecifiers(source: string): string[] {
  return [...source.matchAll(/(?:\bfrom|\bimport|\brequire)\s*\(?\s*['"]([^'"]+)['"]/g)].map((m) => m[1])
}

const moduleName = (spec: string) => spec.split('/').pop()!.replace(/\.(tsx?|jsx?)$/, '')

/** The evidence and exchange modules a source imports directly. */
function evidenceImports(source: string): string[] {
  const names = importSpecifiers(source).map(moduleName)
  return EVIDENCE_MODULES.filter((module) => names.includes(module))
}

// What driver code must not reach through any chain of imports. The writer is not here: the driver's step reaches it
// through the status service and the push engine, the position route reaches it through the position relay
// (Phase 101), and both only write.
const FORBIDDEN_IN_CLOSURE = EVIDENCE_MODULES.filter((module) => module !== 'gnet-exchange-writer')

/** The repository file an import specifier means, or null for a package and for a file that is not there. */
function resolveImport(spec: string, from: string, exists: (file: string) => boolean): string | null {
  if (!spec.startsWith('@/') && !spec.startsWith('.')) return null
  // '@/*' is './*' in tsconfig.json.
  const base = spec.startsWith('@/') ? spec.slice(2) : path.posix.join(path.posix.dirname(from), spec)
  return [base, `${base}.ts`, `${base}.tsx`, `${base}/index.ts`, `${base}/index.tsx`].find(exists) ?? null
}

/**
 * Every repository file reached from the roots, breadth first, each with the file that first imported it (null for a
 * root). The sources are read as text and never imported.
 */
function importClosure(
  roots: string[],
  readFile: (file: string) => string,
  exists: (file: string) => boolean,
): Map<string, string | null> {
  const reached = new Map<string, string | null>([...roots].sort().map((file) => [file, null]))
  // A Map visits the entries added while it is being walked, in the order they were added.
  for (const file of reached.keys()) {
    for (const spec of importSpecifiers(readFile(file))) {
      const target = resolveImport(spec, file, exists)
      if (target !== null && !reached.has(target)) reached.set(target, file)
    }
  }
  return reached
}

function chainTo(reached: Map<string, string | null>, file: string): string {
  const parent = reached.get(file)
  return parent ? `${chainTo(reached, parent)} -> ${file}` : file
}

/** One line per forbidden module in the closure: the files from a driver root to it. */
function forbiddenIn(reached: Map<string, string | null>): string[] {
  return [...reached.keys()]
    .filter((file) => FORBIDDEN_IN_CLOSURE.includes(moduleName(file)))
    .map((file) => chainTo(reached, file))
}

// The names of the UI contract: the log table, the address of the log routes, the segment of the evidence route.
const PINNED_NAMES = ['gnet_exchange_log', '/api/admin/gnet/exchange-log', '/gnet-evidence']

// The files of the driver closure that may hold one of them in code.
const MAY_NAME: Record<string, string[]> = {
  // The one writer of the log table. The driver's step reaches it through the status service; it never reads for him.
  'lib/gnet-exchange-writer.ts': ['gnet_exchange_log'],
}

const printer = ts.createPrinter({ removeComments: true })

/** The pinned names a source holds in code. Parsed and printed, so that comments go and texts stay as they are. */
function pinnedNames(source: string): string[] {
  if (!PINNED_NAMES.some((name) => source.includes(name))) return []
  const parsed = ts.createSourceFile('source.tsx', source, ts.ScriptTarget.Latest, false, ts.ScriptKind.TSX)
  const code = printer.printFile(parsed)
  return PINNED_NAMES.filter((name) => code.includes(name))
}

function offenders(files: string[], find: (source: string) => string[]): string[] {
  return files.flatMap((file) => {
    const found = find(fs.readFileSync(path.join(REPO_ROOT, file), 'utf8'))
    return found.length > 0 ? [`${file}: ${found.join(', ')}`] : []
  })
}

/** A repository of made-up files: the walker reads it the way it reads the real one. */
function filesOf(map: Record<string, string>): [(file: string) => string, (file: string) => boolean] {
  return [(file) => map[file], (file) => Object.hasOwn(map, file)]
}

const DRIVER_PAGE = 'app/(internal)/driver/page.tsx'
const SYNTHETIC = {
  [DRIVER_PAGE]: "import { load } from '@/lib/loader'",
  'lib/loader.ts': "import { loadBookingEvidence } from './gnet-exchange-read'",
  'lib/gnet-exchange-read.ts': '',
  'lib/gnet-test-flag.ts': '',
}

describe('the walk of the import graph (D-25)', () => {
  it('reaches a module a loader imports, and keeps who imported it', () => {
    const reached = importClosure([DRIVER_PAGE], ...filesOf(SYNTHETIC))

    expect(forbiddenIn(reached)).toEqual([`${DRIVER_PAGE} -> lib/loader.ts -> lib/gnet-exchange-read.ts`])
  })

  it('does not report it when the loader imports only the vocabulary module', () => {
    const reached = importClosure(
      [DRIVER_PAGE],
      ...filesOf({ ...SYNTHETIC, 'lib/loader.ts': "import { x } from '@/lib/gnet-test-flag'" }),
    )

    expect([...reached.keys()]).toEqual([DRIVER_PAGE, 'lib/loader.ts', 'lib/gnet-test-flag.ts'])
    expect(forbiddenIn(reached)).toEqual([])
  })

  it('follows every import form to a .ts, a .tsx or an index file', () => {
    const reached = importClosure(
      ['lib/a.ts'],
      ...filesOf({
        'lib/a.ts': [
          "import './b'",
          "const c = await import('@/components/C')",
          "const d = require('./d')",
          "export * from './e.ts'",
        ].join('\n'),
        'lib/b.ts': '',
        'components/C.tsx': '',
        'lib/d/index.ts': '',
        'lib/e.ts': '',
      }),
    )

    expect([...reached.keys()]).toEqual(['lib/a.ts', 'lib/b.ts', 'components/C.tsx', 'lib/d/index.ts', 'lib/e.ts'])
  })

  it('ends on a cycle and adds nothing for a package or a missing file', () => {
    const reached = importClosure(
      ['lib/a.ts'],
      ...filesOf({
        'lib/a.ts': "import './b'\nimport React from 'react'\nimport x from './missing'",
        'lib/b.ts': "import './a'",
      }),
    )

    expect([...reached.keys()]).toEqual(['lib/a.ts', 'lib/b.ts'])
  })
})

describe('the names the UI contract lists (D-25)', () => {
  it('are found in code', () => {
    expect(pinnedNames("db.from('gnet_exchange_log').select('*')")).toEqual(['gnet_exchange_log'])
    expect(pinnedNames('fetch(`/api/admin/gnet/exchange-log/${id}`)')).toEqual(['/api/admin/gnet/exchange-log'])
    expect(pinnedNames('fetch(`/api/admin/bookings/${id}/gnet-evidence`)')).toEqual(['/gnet-evidence'])
  })

  it('are the full address, so a log tag and an import of the pure log module do not count', () => {
    expect(pinnedNames("console.error('[gnet/exchange-log] write failed')")).toEqual([])
    expect(pinnedNames("import { redactText } from '@/lib/gnet-exchange-log'")).toEqual([])
  })

  it('do not count in a comment, and a // inside a text is not a comment', () => {
    expect(pinnedNames('/** A row of gnet_exchange_log. */\nexport const a = 1 // gnet_exchange_log')).toEqual([])
    expect(pinnedNames("const u = 'https://x/api/admin/gnet/exchange-log'")).toEqual(['/api/admin/gnet/exchange-log'])
  })
})

describe('the exchange log and the evidence are admin only (T14, D-25)', () => {
  it('the import matcher sees every import form', () => {
    expect(evidenceImports("import X from '@/components/admin/gnet/GnetEvidenceSection'")).toEqual(['GnetEvidenceSection'])
    expect(evidenceImports("import { a } from '../../lib/gnet-exchange-read'")).toEqual(['gnet-exchange-read'])
    expect(evidenceImports("const w = await import('@/lib/gnet-exchange-writer')")).toEqual(['gnet-exchange-writer'])
    expect(evidenceImports("import './GnetExchangeList.tsx'")).toEqual(['GnetExchangeList'])
    expect(evidenceImports("const p = require('./GnetExchangeLogPanel')")).toEqual(['GnetExchangeLogPanel'])
    expect(evidenceImports("import { b } from '@/lib/gnet-test-flag'")).toEqual([])
  })

  const readRepo = (file: string) => fs.readFileSync(path.join(REPO_ROOT, file), 'utf8')
  const isRepoFile = (file: string) =>
    fs.statSync(path.join(REPO_ROOT, file), { throwIfNoEntry: false })?.isFile() ?? false
  const driverFiles = () => DRIVER_ROOTS.flatMap(sourceFiles)
  const driverClosure = () => importClosure(driverFiles(), readRepo, isRepoFile)

  it('the walk starts from every driver root and goes beyond them', () => {
    const files = driverFiles()
    for (const root of DRIVER_ROOTS) expect(files.some((f) => f.startsWith(`${root}/`)), root).toBe(true)
    const reached = driverClosure()
    expect(reached.size).toBeGreaterThan(files.length)
    // A loader outside the roots, which a scan of the roots alone would not read.
    expect(reached.has('lib/reservation-content.ts')).toBe(true)
  })

  it('nothing a driver file imports, directly or not, is the evidence, the exchange list or the read module', () => {
    // Every forbidden name is a real file, so that a rename cannot empty the case.
    const real = [...sourceFiles('components/admin/gnet'), ...sourceFiles('lib')].map(moduleName)
    expect(real).toEqual(expect.arrayContaining(FORBIDDEN_IN_CLOSURE))
    expect(forbiddenIn(driverClosure())).toEqual([])
  })

  it('one added import in a loader of the real graph is reported with its chain', () => {
    const loader = 'lib/reservation-content.ts'
    const read = (file: string) =>
      file === loader ? `import '@/lib/gnet-exchange-read'\n${readRepo(file)}` : readRepo(file)

    const found = forbiddenIn(importClosure(driverFiles(), read, isRepoFile))

    expect(found).toHaveLength(1)
    expect(found[0]).toMatch(/^(app|components|lib\/driver-cabinet).* -> lib\/reservation-content\.ts -> lib\/gnet-exchange-read\.ts$/)
  })

  it('the exchange writer is reached by the push engine and the position relay: two write-only paths, allowed', () => {
    const reached = driverClosure()
    expect(reached.has('lib/gnet-exchange-writer.ts')).toBe(true)
    // The driver's step pushes the status to the partner and the push engine records it; the position route relays a
    // position and the relay records the first one. Nothing else in the closure imports the writer. Sorted, because the
    // order in which the walk meets the two files is not the point.
    const importers = [...reached.keys()].filter((file) =>
      importSpecifiers(readRepo(file)).map(moduleName).includes('gnet-exchange-writer'),
    )
    expect(importers.sort()).toEqual(['lib/gnet-position.ts', 'lib/gnet-push.ts'])
    const edges = [
      ['lib/driver-trip-step.ts', 'lib/gnet-push.ts'],
      ['lib/gnet-push.ts', 'lib/gnet-exchange-writer.ts'],
      ['app/api/driver/trip/[token]/position/route.ts', 'lib/gnet-position.ts'],
      ['lib/gnet-position.ts', 'lib/gnet-exchange-writer.ts'],
    ]
    for (const [from, to] of edges) {
      expect(reached.has(from), from).toBe(true)
      expect(importSpecifiers(readRepo(from)).map((spec) => resolveImport(spec, from, isRepoFile)), from).toContain(to)
    }
  })

  it('no file of the closure names the log table or the log and evidence addresses, the writer apart', () => {
    const named = [...driverClosure().keys()]
      .flatMap((file) => pinnedNames(readRepo(file)).map((name) => ({ file, name })))
      .sort((a, b) => a.file.localeCompare(b.file))
    // Exactly the allowed pairs: a new name fails, and so does an entry of the list that nothing uses any more.
    expect(named).toEqual(Object.entries(MAY_NAME).flatMap(([file, names]) => names.map((name) => ({ file, name }))))
  })

  it('no driver file imports them or shows the words of a test sender', () => {
    const files = DRIVER_ROOTS.flatMap(sourceFiles)
    // Every root is there, so the scan cannot pass by finding nothing.
    for (const root of DRIVER_ROOTS) expect(files.some((f) => f.startsWith(`${root}/`)), root).toBe(true)
    expect(offenders(files, evidenceImports)).toEqual([])
    expect(offenders(files, (src) => src.match(/Test sender|TEST_SENDER_LABEL/g) ?? [])).toEqual([])
  })

  it('no client page and no component outside components/admin imports them', () => {
    const files = CLIENT_ROOTS.flatMap(sourceFiles).filter((f) => !f.startsWith(ADMIN_COMPONENTS))
    for (const root of CLIENT_ROOTS) expect(files.some((f) => f.startsWith(`${root}/`)), root).toBe(true)
    expect(offenders(files, evidenceImports)).toEqual([])
  })
})
