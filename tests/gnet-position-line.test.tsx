import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen } from '@testing-library/react'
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
