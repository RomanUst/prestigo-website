import React from 'react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen } from '@testing-library/react'

// Phase 100 plan 38 (UWR-03): a render fault inside one admin section stays in that section. The line it leaves
// carries no text of the error, which may hold stored partner text.

const panel = vi.hoisted(() => ({ fail: false }))

vi.mock('@/components/admin/gnet/GnetExchangeLogPanel', () => ({
  default: () => {
    if (panel.fail) throw new Error('panel fault')
    return <div data-testid="exchange-log-panel">panel</div>
  },
}))

import AdminSectionBoundary from '@/components/admin/AdminSectionBoundary'
import GnetExchangeLogPage from '@/app/(internal)/admin/(dashboard)/gnet/exchange-log/page'

const LINE = 'This part could not be shown. Reload the page.'
const SECRET = 'TX-77 passenger text in an error'
const TAG = '[admin/section-boundary]'

/** A child that throws while it renders, on demand. */
function Child({ fail }: { fail: boolean }) {
  if (fail) throw new TypeError(SECRET)
  return <p>section content</p>
}

const consoleError = vi.fn()

beforeEach(() => {
  panel.fail = false
  consoleError.mockReset()
  // React reports every caught render error on the console; the noise is expected here.
  vi.spyOn(console, 'error').mockImplementation(consoleError)
})

afterEach(() => {
  vi.restoreAllMocks()
})

const ownLines = () => consoleError.mock.calls.filter((call) => String(call[0]).startsWith(TAG))

describe('AdminSectionBoundary', () => {
  it('shows its children unchanged, with no element of its own', () => {
    const { container } = render(
      <AdminSectionBoundary>
        <Child fail={false} />
      </AdminSectionBoundary>,
    )
    expect(container.innerHTML).toBe('<p>section content</p>')
    expect(ownLines()).toHaveLength(0)
  })

  it('replaces a child that throws by one muted line and leaves the rest of the page', () => {
    render(
      <div>
        <p>above</p>
        <AdminSectionBoundary>
          <Child fail />
        </AdminSectionBoundary>
        <p>below</p>
      </div>,
    )
    const line = screen.getByTestId('admin-section-fault')
    expect(line.tagName).toBe('P')
    expect(line.textContent).toBe(LINE)
    expect(line.style.color).toBe('var(--admin-text-muted)')
    expect(line.getAttribute('role')).toBeNull()
    expect(line.getAttribute('aria-live')).toBeNull()
    expect(screen.getByText('above')).toBeInTheDocument()
    expect(screen.getByText('below')).toBeInTheDocument()
  })

  it('shows no text of the error and no stack, and logs a fixed code only', () => {
    const { container } = render(
      <AdminSectionBoundary>
        <Child fail />
      </AdminSectionBoundary>,
    )
    expect(container.textContent).toBe(LINE)
    expect(container.innerHTML).not.toContain('TypeError')
    expect(ownLines()).toEqual([[`${TAG} code=render_fault`]])
  })

  it('tries its children again when resetKey changes, and only then', () => {
    const view = (resetKey: string, fail: boolean) => (
      <AdminSectionBoundary resetKey={resetKey}>
        <Child fail={fail} />
      </AdminSectionBoundary>
    )
    const { rerender } = render(view('booking-1', true))
    expect(screen.getByTestId('admin-section-fault')).toBeInTheDocument()

    rerender(view('booking-1', false))
    expect(screen.getByTestId('admin-section-fault')).toBeInTheDocument()
    expect(screen.queryByText('section content')).toBeNull()

    rerender(view('booking-2', false))
    expect(screen.getByText('section content')).toBeInTheDocument()
    expect(screen.queryByTestId('admin-section-fault')).toBeNull()
  })

  it('holds the line when the children of the next resetKey throw as well', () => {
    const view = (resetKey: string, fail: boolean) => (
      <AdminSectionBoundary resetKey={resetKey}>
        <Child fail={fail} />
      </AdminSectionBoundary>
    )
    const { rerender } = render(view('booking-1', false))
    rerender(view('booking-2', true))
    expect(screen.getByTestId('admin-section-fault')).toBeInTheDocument()
    expect(ownLines()).toHaveLength(1)
  })
})

describe('the Exchange log page', () => {
  it('renders the panel inside the boundary', () => {
    panel.fail = true
    render(<GnetExchangeLogPage />)
    expect(screen.getByTestId('admin-section-fault')).toHaveTextContent(LINE)
  })

  it('shows the panel as it is when nothing fails', () => {
    const { container } = render(<GnetExchangeLogPage />)
    expect(container.innerHTML).toBe('<div data-testid="exchange-log-panel">panel</div>')
  })
})
