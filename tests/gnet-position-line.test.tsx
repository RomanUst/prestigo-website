import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { GnetPositionLine, positionLineText } from '@/components/admin/gnet/GnetPositionLine'
import { GnetPushBlock } from '@/components/admin/gnet/GnetPushBlock'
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
