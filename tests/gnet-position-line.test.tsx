import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import type { ComponentProps } from 'react'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  GnetPositionLine,
  GnetPositionMarker,
  positionLineText,
  positionNeedsMarker,
} from '@/components/admin/gnet/GnetPositionLine'
import { FlagRow, flagsOf } from '@/components/admin/dispatch/BoardCard'
import { GnetPushBlock, type GnetPushBlockProps } from '@/components/admin/gnet/GnetPushBlock'
import { formatPushTime } from '@/components/admin/gnet/pushTime'
import type { AdminBooking } from '@/components/admin/bookingTypes'
import type { GnetPositionSummary } from '@/lib/gnet-position-info'
import type { GnetPushSummary } from '@/lib/gnet-push-state'

// Phase 101 plan 09 (D-30, D-31, A-13): the booking-view line and the board chip for the driver position feed.

const mockFetch = vi.fn()

beforeEach(() => {
  vi.clearAllMocks()
  global.fetch = mockFetch as unknown as typeof fetch
})
afterEach(() => {
  vi.restoreAllMocks()
})

const SENT_AT = '2026-12-23T09:15:00.000Z'

const summary = (over: Partial<GnetPositionSummary> = {}): GnetPositionSummary => ({
  state: 'arriving',
  waitingFor: null,
  lastDeliveredAt: SENT_AT,
  deliveredCount: 12,
  silentMinutes: null,
  phoneState: null,
  errorCode: null,
  ...over,
})

const push = (): GnetPushSummary => ({
  furthestDelivered: null,
  lastDelivered: null,
  failed: null,
  refusedCancel: null,
  waiting: 0,
  exchangeClosed: null,
  declined: null,
  awaitingClose: false,
  closeRequested: false,
  closePrefillEur: null,
  canResend: false,
  correctableUntil: null,
  correctionOpen: false,
})

type RowBooking = Pick<AdminBooking, 'id' | 'status' | 'booking_source' | 'gnet' | 'driver_id' | 'trip_vehicle'>

/** A booking row as the list sends it. `position` undefined means the field is absent (switch off). */
const row = (
  position: GnetPositionSummary | undefined,
  { source = 'gnet', pushSummary = push() as GnetPushSummary | null, noGnet = false } = {},
) =>
  ({
    id: 'b1',
    status: 'en_route',
    booking_source: source,
    gnet: noGnet ? null : { push: pushSummary, ...(position ? { position } : {}) },
  }) as unknown as RowBooking

const ARRIVING = `Driver position: arriving. Last sent to GNet ${formatPushTime(SENT_AT)}, 12 sent so far.`

describe('GnetPositionLine - positions arrive (tracer)', () => {
  it('reads when GNet last got a position and how many it got', () => {
    render(<GnetPositionLine booking={row(summary())} />)
    const line = screen.getByTestId('gnet-position-line-b1')
    expect(line.textContent).toBe(ARRIVING)
    expect(line.getAttribute('data-state')).toBe('arriving')
    // Prague wall clock, the format of the block.
    expect(line.textContent).toContain('23 Dec, 10:15')
    expect(positionLineText(summary(), formatPushTime)).toBe(ARRIVING)
  })

  it.each([
    ['a booking without gnet.position', row(undefined)],
    ['a booking whose source is not gnet', row(summary(), { source: 'online' })],
    ['a booking without gnet at all', row(summary(), { noGnet: true })],
  ])('renders nothing for %s', (_label, booking) => {
    const { container } = render(<GnetPositionLine booking={booking} />)
    expect(container.innerHTML).toBe('')
  })

  it('is the last child of the push block, and adds no element when there is no position', () => {
    const { unmount } = render(<GnetPushBlock booking={row(summary())} onPatched={vi.fn()} />)
    const block = screen.getByTestId('gnet-push-block-b1')
    const line = screen.getByTestId('gnet-position-line-b1')
    expect(block.lastElementChild).toBe(line)
    const copy = block.cloneNode(true) as HTMLElement
    copy.lastElementChild?.remove()
    unmount()

    render(<GnetPushBlock booking={row(undefined)} onPatched={vi.fn()} />)
    const plain = screen.getByTestId('gnet-push-block-b1')
    expect(plain.innerHTML).toBe(copy.innerHTML)
    expect(plain.childElementCount).toBe(1)
    expect(plain.textContent).toBe('Nothing sent to GNet yet.')
  })

  it('is still rendered when the push summary could not be read', () => {
    render(<GnetPushBlock booking={row(summary(), { pushSummary: null })} onPatched={vi.fn()} />)
    const block = screen.getByTestId('gnet-push-block-b1')
    expect(block.textContent).toContain('GNet exchange status unavailable.')
    expect(block.lastElementChild).toBe(screen.getByTestId('gnet-position-line-b1'))
    expect(screen.getByTestId('gnet-position-line-b1').textContent).toBe(ARRIVING)
  })

  it('makes no request', () => {
    render(<GnetPositionLine booking={row(summary())} />)
    expect(mockFetch).not.toHaveBeenCalled()
  })
})

// Plan 101-20 (review C-IN-05). The objects below are typed without a cast, so the type check really sees them (the
// fixture `row` casts through unknown and proves nothing about a prop type).
describe('the booking prop, exactly as it is declared', () => {
  const gnet: NonNullable<AdminBooking['gnet']> = {
    requested_vehicle_type: null,
    mapped_vehicle_class: 'business',
    mapping_exact: true,
    price_calc_state: 'done',
    partner: null,
    push: push(),
    position: summary(),
  }
  const declared = (source: AdminBooking['booking_source']): GnetPushBlockProps['booking'] => ({
    id: 'b1',
    status: 'en_route',
    booking_source: source,
    gnet,
    driver_id: 'd1',
    trip_vehicle: null,
    trip_vehicle_unread: false,
  })

  it('gives the push block of a partner booking its position line, as the last child', () => {
    render(<GnetPushBlock booking={declared('gnet')} onPatched={vi.fn()} />)
    const line = screen.getByTestId('gnet-position-line-b1')
    expect(screen.getByTestId('gnet-push-block-b1').lastElementChild).toBe(line)
    expect(line.textContent).toBe(ARRIVING)
  })

  it('gives a site booking no position line', () => {
    render(<GnetPushBlock booking={declared('online')} onPatched={vi.fn()} />)
    expect(screen.getByTestId('gnet-push-block-b1')).toBeDefined()
    expect(screen.queryByTestId('gnet-position-line-b1')).toBeNull()
  })

  // The assertion is the type check: an unused mark below is a type error.
  it('cannot leave the booking source out', () => {
    // @ts-expect-error booking_source is required: without it the block could never show the position line
    const block: GnetPushBlockProps['booking'] = { id: 'b1', status: 'en_route', gnet, driver_id: 'd1', trip_vehicle: null }
    // @ts-expect-error booking_source is required: without it the line shows nothing
    const line: ComponentProps<typeof GnetPositionLine>['booking'] = { id: 'b1', gnet }

    const { container } = render(<GnetPositionLine booking={line} />)
    expect(container.innerHTML).toBe('')
    expect('booking_source' in block).toBe(false)
  })
})

const quiet = { lastDeliveredAt: null, deliveredCount: 0 }

const SENTENCES: Array<[string, Partial<GnetPositionSummary>, string]> = [
  ['arriving', {}, ARRIVING],
  ['none', { state: 'none', silentMinutes: 7 }, 'Driver position: none for 7 min.'],
  [
    'none with an error code',
    { state: 'none', silentMinutes: 7, errorCode: 'http_403' },
    'Driver position: none for 7 min. Last error: http_403.',
  ],
  [
    'not shared, refused',
    { state: 'not_shared', phoneState: 'denied', ...quiet },
    "Driver position: not shared. Location is refused on the driver's phone.",
  ],
  [
    'not shared, no position',
    { state: 'not_shared', phoneState: 'unavailable', ...quiet },
    "Driver position: not shared. The driver's phone has no position.",
  ],
  [
    'waiting for EN_ROUTE',
    { state: 'waiting', waitingFor: 'en_route', ...quiet },
    'Driver position: waiting. EN_ROUTE has not reached GNet yet.',
  ],
  [
    'waiting for the first position',
    { state: 'waiting', waitingFor: 'first_position', ...quiet },
    "Driver position: waiting for the first position from the driver's phone.",
  ],
  ['not started', { state: 'not_started', ...quiet }, 'Driver position: not started.'],
  ['ended', { state: 'ended', ...quiet }, 'Driver position: ended.'],
  ['could not be read', { state: 'unknown', ...quiet }, 'Driver position: could not be read.'],
]

const DECIMAL_NUMBER = /\d+\.\d+/

describe('positionLineText - every sentence (A-13, word for word)', () => {
  it.each(SENTENCES)('%s', (_label, over, sentence) => {
    expect(positionLineText(summary(over), formatPushTime)).toBe(sentence)
    expect(sentence).not.toMatch(DECIMAL_NUMBER)
  })

  it('leaves the time out of an arriving summary that has none', () => {
    const text = positionLineText(summary({ lastDeliveredAt: null }), formatPushTime)
    expect(text).toBe('Driver position: arriving. 12 sent so far.')
  })

  it.each([
    ['capital letters', 'HTTP_403'],
    ['spaces and words', 'GNet said no'],
    ['markup', '<b>x</b>'],
    ['a decimal number', '50.1008'],
    ['more than 40 characters', 'a'.repeat(41)],
  ])('does not show an error code with %s', (_label, errorCode) => {
    const text = positionLineText(summary({ state: 'none', silentMinutes: 7, errorCode }), formatPushTime)
    expect(text).toBe('Driver position: none for 7 min.')
  })

  it('shows a code of exactly 40 allowed characters', () => {
    const errorCode = 'a'.repeat(40)
    const text = positionLineText(summary({ state: 'none', silentMinutes: 2, errorCode }), formatPushTime)
    expect(text).toBe(`Driver position: none for 2 min. Last error: ${errorCode}.`)
  })

  it('reads a state it does not know as not read, never as silence', () => {
    const position = summary({ state: 'something_new' as GnetPositionSummary['state'] })
    expect(positionLineText(position, formatPushTime)).toBe('Driver position: could not be read.')
  })
})

describe('GnetPositionLine - how each state looks', () => {
  const rendered = (over: Partial<GnetPositionSummary>) => {
    render(<GnetPositionLine booking={row(summary(over))} />)
    return screen.getByTestId('gnet-position-line-b1')
  }

  it.each(SENTENCES)('%s: sets data-state and renders the sentence as text', (_label, over, sentence) => {
    const line = rendered(over)
    expect(line.getAttribute('data-state')).toBe(summary(over).state)
    expect(line.textContent).toBe(sentence)
    expect(line.childElementCount).toBe(0)
    expect(line.style.overflowWrap).toBe('anywhere')
  })

  it.each(['none', 'not_shared'] as const)('%s wants attention: the amber foreground', (state) => {
    const line = rendered({ state, silentMinutes: 3, phoneState: 'denied' })
    expect(line.style.color).toBe('var(--status-amber-fg)')
    expect(line.style.fontSize).toBe('')
  })

  it('arriving uses the normal text of the block', () => {
    const line = rendered({})
    expect(line.style.color).toBe('')
    expect(line.style.fontSize).toBe('')
  })

  it.each(['waiting', 'not_started', 'ended', 'unknown'] as const)('%s uses the muted label style', (state) => {
    const line = rendered({ state, waitingFor: 'en_route' })
    expect(line.style.color).toBe('var(--admin-text-muted)')
    expect(line.style.fontSize).toBe('var(--admin-fs-label)')
  })

  it('has no colour literal in its source', () => {
    const source = readFileSync(join(process.cwd(), 'components/admin/gnet/GnetPositionLine.tsx'), 'utf8')
    expect(source).not.toMatch(/(?<![\w&])#[0-9a-fA-F]{3,8}(?![\w-])/)
    expect(source).not.toMatch(/\b(?:rgb|rgba|hsl|hsla|oklch|oklab|color-mix)\(/)
    expect(source).not.toMatch(/\b(?:color|background|border)\s*:\s*['"`]?\s*(?:white|black|red|green|blue|gray|grey|orange|yellow|purple)\b/)
  })
})

const NO_CHIP_STATES: Array<GnetPositionSummary['state']> = ['arriving', 'waiting', 'not_started', 'ended', 'unknown']

describe('positionNeedsMarker - only silence and a phone that does not share', () => {
  it.each(['none', 'not_shared'] as const)('is true for %s', (state) => {
    expect(positionNeedsMarker(summary({ state }))).toBe(true)
  })

  it.each(NO_CHIP_STATES)('is false for %s', (state) => {
    expect(positionNeedsMarker(summary({ state }))).toBe(false)
  })

  it('is false for a missing summary and for null', () => {
    expect(positionNeedsMarker(undefined)).toBe(false)
    expect(positionNeedsMarker(null)).toBe(false)
  })
})

describe('GnetPositionMarker - the "No position" chip', () => {
  it.each([
    ['none for 7 minutes', { state: 'none', silentMinutes: 7 }, 'No driver position at GNet for 7 min'],
    [
      'a refused permission',
      { state: 'not_shared', phoneState: 'denied' },
      "Driver position is not shared: Location is refused on the driver's phone",
    ],
    [
      'a phone without a position',
      { state: 'not_shared', phoneState: 'unavailable' },
      "Driver position is not shared: the driver's phone has no position",
    ],
  ] as Array<[string, Partial<GnetPositionSummary>, string]>)('%s: one amber chip with that title', (_label, over, title) => {
    const { container } = render(<GnetPositionMarker booking={row(summary(over))} />)
    const marker = screen.getByTestId('gnet-position-marker-b1')
    expect(container.childElementCount).toBe(1)
    expect(marker.textContent).toBe('No position')
    expect(marker.getAttribute('title')).toBe(title)
    expect(marker.innerHTML).toContain('var(--status-amber-fg)')
    expect(marker.innerHTML).toContain('var(--status-amber-bg)')
  })

  it.each([
    ['a state without a chip', row(summary())],
    ['a booking without gnet.position', row(undefined)],
    ['a booking whose source is not gnet', row(summary({ state: 'none', silentMinutes: 7 }), { source: 'online' })],
  ])('renders nothing for %s', (_label, booking) => {
    const { container } = render(<GnetPositionMarker booking={booking} />)
    expect(container.innerHTML).toBe('')
  })
})

/** A card of a partner trip on its way; `position` undefined means the field is absent. */
function card(
  position: GnetPositionSummary | undefined,
  over: Partial<AdminBooking> = {},
  gnet: Partial<NonNullable<AdminBooking['gnet']>> = {},
): AdminBooking {
  return {
    id: 'g1',
    status: 'en_route',
    booking_source: 'gnet',
    vehicle_class: 'business',
    passengers: 2,
    reservation: null,
    gnet: {
      requested_vehicle_type: null,
      mapped_vehicle_class: 'business',
      mapping_exact: true,
      price_calc_state: 'done',
      partner: null,
      ...gnet,
      ...(position ? { position } : {}),
    },
    ...over,
  } as unknown as AdminBooking
}

const SILENT = summary({ state: 'none', silentMinutes: 7 })
const keys = (booking: AdminBooking) => flagsOf(booking).map((f) => f.key)

const failedPush = (): GnetPushSummary => ({
  ...push(),
  failed: { code: 'EN_ROUTE', at: null, error: null, nextAttemptAt: null, retriesLeft: 0, exhausted: true },
})

const partnerChanged = {
  unreviewed: [],
  cancelRefusedAt: null,
  updateRefusedAt: null,
  changedAt: SENT_AT,
  driverNotSeenAt: null,
  cancelledByPartnerAt: null,
  priceCheck: null,
}

describe('flagsOf - the No position flag (D-31)', () => {
  it('follows the GNet chip for a silent feed', () => {
    expect(keys(card(SILENT))).toEqual(['gnet', 'gnet-no-position'])
  })

  it('follows the GNet chip for a phone that does not share', () => {
    expect(keys(card(summary({ state: 'not_shared', phoneState: 'denied' })))).toEqual(['gnet', 'gnet-no-position'])
  })

  it('comes after a failed-push chip and before partner-change, substitution and over-capacity chips', () => {
    const booking = card(
      SILENT,
      { passengers: 4 },
      {
        push: failedPush(),
        partner_changes: partnerChanged,
        mapping_exact: false,
        requested_vehicle_type: 'SUV',
      },
    )
    expect(keys(booking)).toEqual([
      'gnet',
      'gnet-push-failed',
      'gnet-no-position',
      'gnet-partner-changed',
      'gnet-substitution',
      'gnet-over-capacity',
    ])
  })

  it.each(['arriving', 'waiting', 'unknown'] as const)('adds nothing for %s', (state) => {
    expect(keys(card(summary({ state })))).toEqual(keys(card(undefined)))
    expect(keys(card(summary({ state })))).toEqual(['gnet'])
  })

  it('adds nothing without position', () => {
    expect(keys(card(undefined))).toEqual(['gnet'])
  })

  it('adds nothing to a site booking that carries a position by mistake', () => {
    expect(keys(card(SILENT, { booking_source: 'online' }))).toEqual([])
  })

  it('renders the chip on the card with its title', () => {
    render(<FlagRow flags={flagsOf(card(SILENT))} />)
    const marker = screen.getByTestId('gnet-position-marker-g1')
    expect(marker.textContent).toBe('No position')
    expect(marker.getAttribute('title')).toBe('No driver position at GNet for 7 min')
  })

  it('is named "No position" in the collapsed +N list', () => {
    const booking = card(SILENT, { passengers: 4 }, { push: failedPush(), mapping_exact: false, requested_vehicle_type: 'SUV' })
    const flag = flagsOf(booking).find((f) => f.key === 'gnet-no-position')
    expect(flag?.label).toBe('No position')
    const flags = flagsOf(booking)
    render(<FlagRow flags={[...flags.filter((f) => f !== flag), flag!]} />)
    expect(screen.getByTestId('board-flag-more').getAttribute('title')).toContain('No position')
  })
})
