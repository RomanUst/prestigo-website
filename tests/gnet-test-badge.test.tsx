import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import { GnetTestBadge } from '@/components/admin/gnet/GnetTestBadge'
import { TEST_MARK_TITLE } from '@/lib/gnet-test-flag'

// Phase 100 plan 17 (D-12): the one TEST chip of the list, the board and the booking header.

describe('GnetTestBadge', () => {
  it('shows a neutral chip with the word TEST, the title of the contract and the given test id', () => {
    render(<GnetTestBadge booking={{ is_test: true }} testId="test-badge-b1" />)

    const chip = screen.getByTestId('test-badge-b1')
    expect(chip.textContent).toBe('TEST')
    expect(chip.getAttribute('title')).toBe(TEST_MARK_TITLE)
    expect(TEST_MARK_TITLE).toBe(
      'Test booking. Not counted in statistics, not in the office calendar. Only a test driver can be assigned.',
    )
    const shell = chip.firstElementChild as HTMLElement
    expect(shell.style.backgroundColor).toBe('var(--status-neutral-bg)')
    expect(shell.style.color).toBe('var(--status-neutral-fg)')
    // One four-letter word: the chip never wraps.
    expect(shell.style.whiteSpace).toBe('nowrap')
  })

  it('sits 8px after its neighbour and never grows past its column', () => {
    render(<GnetTestBadge booking={{ is_test: true }} testId="test-badge-b1" />)

    const chip = screen.getByTestId('test-badge-b1')
    expect(chip.style.marginLeft).toBe('8px')
    expect(chip.style.display).toBe('inline-flex')
    expect(chip.style.maxWidth).toBe('100%')
  })

  it('takes a style override for a place that has its own spacing', () => {
    render(<GnetTestBadge booking={{ is_test: true }} testId="booking-panel-test" style={{ marginLeft: 0, flexShrink: 0 }} />)

    const chip = screen.getByTestId('booking-panel-test')
    expect(chip.style.marginLeft).toBe('0px')
    expect(chip.style.flexShrink).toBe('0')
    expect(chip.style.display).toBe('inline-flex')
  })

  it.each([
    ['a booking that is not test', { is_test: false }],
    ['a row without the field', {}],
    ['a value that is not true', { is_test: 'true' }],
    ['no booking', null],
  ])('renders nothing for %s', (_name, booking) => {
    const { container } = render(<GnetTestBadge booking={booking} testId="test-badge-b1" />)
    expect(container.innerHTML).toBe('')
  })
})
