import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react'
import { GnetPushBlock } from '@/components/admin/gnet/GnetPushBlock'
import type { AdminBooking } from '@/components/admin/bookingTypes'
import type { GnetPushSummary } from '@/lib/gnet-push-state'

const mockFetch = vi.fn()

beforeEach(() => {
  vi.clearAllMocks()
  global.fetch = mockFetch as unknown as typeof fetch
})
afterEach(() => {
  vi.restoreAllMocks()
})

const basePush = (over: Partial<GnetPushSummary> = {}): GnetPushSummary => ({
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
  ...over,
})

const failedPush = (over: Partial<GnetPushSummary> = {}, failed: Partial<NonNullable<GnetPushSummary['failed']>> = {}) =>
  basePush({
    waiting: 3,
    canResend: true,
    failed: {
      code: 'ASSIGNED',
      at: '2026-12-18T10:00:00.000Z',
      error: 'GNet returned 500',
      nextAttemptAt: '2026-12-18T10:01:00.000Z',
      retriesLeft: 4,
      exhausted: false,
      ...failed,
    },
    ...over,
  })

const booking = (push: GnetPushSummary | null | undefined, status = 'assigned') =>
  ({
    id: 'b1',
    status,
    booking_source: 'gnet',
    gnet: { push },
  }) as unknown as Pick<AdminBooking, 'id' | 'status' | 'gnet'>

describe('GnetPushBlock - failure and Send again (tracer)', () => {
  it('shows which code did not arrive, why, when the next attempt is and how many codes wait behind it', () => {
    render(<GnetPushBlock booking={booking(failedPush())} onPatched={vi.fn()} />)
    const failure = screen.getByTestId('gnet-push-failure-b1')
    expect(failure.textContent).toContain('ASSIGNED did not reach GNet.')
    expect(failure.textContent).toContain('Failed at 18 Dec, 11:00: GNet returned 500.')
    expect(failure.textContent).toContain('Next attempt at 18 Dec, 11:01 (4 retries left).')
    expect(failure.textContent).toContain('2 more codes waiting behind it.')
  })

  it('says automatic retries stopped when the failure is exhausted', () => {
    render(
      <GnetPushBlock
        booking={booking(failedPush({}, { exhausted: true, nextAttemptAt: null, retriesLeft: 0 }))}
        onPatched={vi.fn()}
      />,
    )
    const failure = screen.getByTestId('gnet-push-failure-b1')
    expect(failure.textContent).toContain('Automatic retries stopped. Use Send again.')
    expect(failure.textContent).not.toContain('Next attempt')
  })

  it('says one more code waits behind it in the singular', () => {
    render(<GnetPushBlock booking={booking(failedPush({ waiting: 2 }))} onPatched={vi.fn()} />)
    expect(screen.getByTestId('gnet-push-failure-b1').textContent).toContain('1 more code waiting behind it.')
  })

  it('hides Send again when canResend is false and shows it when true', () => {
    const { rerender } = render(<GnetPushBlock booking={booking(failedPush({ canResend: false }))} onPatched={vi.fn()} />)
    expect(screen.queryByTestId('gnet-push-resend-b1')).toBeNull()
    rerender(<GnetPushBlock booking={booking(failedPush({ canResend: true }))} onPatched={vi.fn()} />)
    expect(screen.getByTestId('gnet-push-resend-b1').textContent).toBe('Send again')
  })

  it('sends one POST for a click burst, disables itself, and patches the row with the returned summary', async () => {
    let resolve!: (v: unknown) => void
    mockFetch.mockReturnValue(new Promise((r) => { resolve = r }))
    const onPatched = vi.fn()
    const b = booking(failedPush())
    render(<GnetPushBlock booking={b} onPatched={onPatched} />)

    const btn = screen.getByTestId('gnet-push-resend-b1') as HTMLButtonElement
    fireEvent.click(btn)
    fireEvent.click(btn)
    expect(mockFetch).toHaveBeenCalledTimes(1)
    const [url, init] = mockFetch.mock.calls[0]
    expect(url).toBe('/api/admin/bookings/b1/gnet-resend')
    expect(init.method).toBe('POST')
    expect(btn.disabled).toBe(true)

    const fresh = basePush({ furthestDelivered: 'ASSIGNED', lastDelivered: { code: 'ASSIGNED', at: '2026-12-18T10:02:00.000Z' } })
    await act(async () => {
      resolve({ ok: true, status: 200, json: async () => ({ ok: true, sent: ['ASSIGNED'], stop: null, push: fresh }) })
    })
    await waitFor(() => expect(onPatched).toHaveBeenCalledTimes(1))
    expect(onPatched).toHaveBeenCalledWith('b1', { gnet: { push: fresh } })
  })

  it('shows the refusal text under the button on a 422 and leaves the summary as it was', async () => {
    mockFetch.mockResolvedValue({ ok: false, status: 422, json: async () => ({ error: 'nothing_to_send' }) })
    const onPatched = vi.fn()
    render(<GnetPushBlock booking={booking(failedPush())} onPatched={onPatched} />)
    fireEvent.click(screen.getByTestId('gnet-push-resend-b1'))
    await waitFor(() => expect(screen.getByTestId('gnet-push-error-b1').textContent).toContain('nothing_to_send'))
    expect(onPatched).not.toHaveBeenCalled()
    expect(screen.getByTestId('gnet-push-failure-b1')).toBeTruthy()
    expect((screen.getByTestId('gnet-push-resend-b1') as HTMLButtonElement).disabled).toBe(false)
  })

  it('shows a generic error when the request itself fails', async () => {
    mockFetch.mockRejectedValue(new Error('network'))
    render(<GnetPushBlock booking={booking(failedPush())} onPatched={vi.fn()} />)
    fireEvent.click(screen.getByTestId('gnet-push-resend-b1'))
    await waitFor(() => expect(screen.getByTestId('gnet-push-error-b1').textContent).toContain('Could not send again'))
  })

  it('says the status is unavailable when push is null or missing', () => {
    const { rerender } = render(<GnetPushBlock booking={booking(null)} onPatched={vi.fn()} />)
    expect(screen.getByTestId('gnet-push-block-b1').textContent).toContain('GNet exchange status unavailable.')
    rerender(<GnetPushBlock booking={booking(undefined)} onPatched={vi.fn()} />)
    expect(screen.getByTestId('gnet-push-block-b1').textContent).toContain('GNet exchange status unavailable.')
  })

  it('reads the last delivered code when nothing failed, and "Nothing sent" before any delivery', () => {
    const { rerender } = render(
      <GnetPushBlock
        booking={booking(basePush({ lastDelivered: { code: 'EN_ROUTE', at: '2026-12-18T10:00:00.000Z' } }))}
        onPatched={vi.fn()}
      />,
    )
    expect(screen.getByTestId('gnet-push-block-b1').textContent).toContain('Last code sent: EN_ROUTE, 18 Dec, 11:00.')
    rerender(<GnetPushBlock booking={booking(basePush())} onPatched={vi.fn()} />)
    expect(screen.getByTestId('gnet-push-block-b1').textContent).toContain('Nothing sent to GNet yet.')
  })

  it('renders the GNet error as literal text, never as markup', () => {
    render(
      <GnetPushBlock booking={booking(failedPush({}, { error: '<img src=x onerror=alert(1)>' }))} onPatched={vi.fn()} />,
    )
    const failure = screen.getByTestId('gnet-push-failure-b1')
    expect(failure.textContent).toContain('<img src=x onerror=alert(1)>')
    expect(failure.querySelector('img')).toBeNull()
  })
})
