import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import type { GnetPartnerRow } from '@/lib/gnet-admin-schemas'

// Phase 95-09: GNet admin section, Partners tab (MAP-02, D-02, D-03, D-04, D-05, D-10).
// All network calls are stubbed; nothing here touches Supabase.

const nav = vi.hoisted(() => ({ pathname: '/admin/gnet/partners' }))

vi.mock('next/navigation', () => ({
  usePathname: () => nav.pathname,
  redirect: vi.fn(),
}))

vi.mock('@/app/(internal)/admin/login/actions', () => ({ signOut: vi.fn() }))

vi.mock('next/link', () => ({
  default: ({
    children,
    href,
    ...props
  }: {
    children: React.ReactNode
    href: string
    [k: string]: unknown
  }) => (
    <a href={href} {...(props as React.AnchorHTMLAttributes<HTMLAnchorElement>)}>
      {children}
    </a>
  ),
}))

import GnetPartnersPanel from '@/components/admin/gnet/GnetPartnersPanel'
import AdminSidebar from '@/components/admin/AdminSidebar'
import GnetTabs from '@/components/admin/gnet/GnetTabs'
import GnetLayout from '@/app/(internal)/admin/(dashboard)/gnet/layout'

function partner(over: Partial<GnetPartnerRow> & { id: string }): GnetPartnerRow {
  return {
    account_number: 'ACC-1',
    name: 'Alpha Travel',
    contact_name: null,
    contact_email: null,
    contact_phone: null,
    note: null,
    review_state: 'reviewed',
    source: 'auto',
    created_at: '2026-12-01T10:00:00.000Z',
    updated_at: '2026-12-01T10:00:00.000Z',
    ...over,
  }
}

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

describe('AdminSidebar GNet entry (D-10)', () => {
  it('sits directly after Drivers and before Promos, separate from Accounts', () => {
    nav.pathname = '/admin/bookings'
    render(<AdminSidebar />)
    const hrefs = screen.getAllByRole('link').map((l) => l.getAttribute('href'))
    const i = hrefs.indexOf('/admin/gnet')
    expect(i).toBeGreaterThan(-1)
    expect(hrefs[i - 1]).toBe('/admin/drivers')
    expect(hrefs[i + 1]).toBe('/admin/promo-codes')
  })

  it.each(['/admin/gnet', '/admin/gnet/partners', '/admin/gnet/vehicle-types'])(
    'stays highlighted on %s',
    (path) => {
      nav.pathname = path
      render(<AdminSidebar />)
      const current = screen.getAllByRole('link').filter((l) => l.getAttribute('aria-current') === 'page')
      expect(current.map((l) => l.getAttribute('href'))).toEqual(['/admin/gnet'])
    },
  )
})

describe('GnetPartnersPanel list (Task 1)', () => {
  it('fetches the partners once on mount and renders one row per partner, in-review first then newest', async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({
        partners: [
          partner({ id: 'old', name: 'Old reviewed', created_at: '2026-11-01T10:00:00.000Z' }),
          partner({ id: 'new', name: 'New reviewed', created_at: '2026-12-05T10:00:00.000Z' }),
          partner({
            id: 'rev1',
            name: 'In review old',
            review_state: 'to_review',
            created_at: '2026-11-20T10:00:00.000Z',
          }),
          partner({
            id: 'rev2',
            name: 'In review new',
            review_state: 'to_review',
            created_at: '2026-12-10T10:00:00.000Z',
          }),
        ],
      }),
    )
    render(<GnetPartnersPanel />)
    await screen.findByTestId('gnet-partner-row-rev2')
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0][0]).toBe('/api/admin/gnet/partners')

    const rows = screen.getAllByTestId(/^gnet-partner-row-/)
    expect(rows.map((r) => r.getAttribute('data-testid'))).toEqual([
      'gnet-partner-row-rev2',
      'gnet-partner-row-rev1',
      'gnet-partner-row-new',
      'gnet-partner-row-old',
    ])
  })

  it('shows New partner for to_review and Reviewed for reviewed', async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({
        partners: [
          partner({ id: 'a', name: 'Needs a look', review_state: 'to_review' }),
          partner({ id: 'b', name: 'Settled', account_number: 'ACC-2' }),
        ],
      }),
    )
    render(<GnetPartnersPanel />)
    const a = await screen.findByTestId('gnet-partner-row-a')
    const b = screen.getByTestId('gnet-partner-row-b')
    expect(within(a).getAllByText('New partner').length).toBeGreaterThan(0)
    expect(within(a).queryByText('Reviewed')).toBeNull()
    expect(within(b).getByText('Reviewed')).toBeInTheDocument()
    expect(within(b).queryByText('New partner')).toBeNull()
  })

  it('renders the service record with its chip, name and a muted dash account number', async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({
        partners: [partner({ id: 'svc', account_number: null, name: 'GNet - no account', source: 'migration' })],
      }),
    )
    render(<GnetPartnersPanel />)
    const row = await screen.findByTestId('gnet-partner-row-svc')
    expect(within(row).getByText('GNet - no account')).toBeInTheDocument()
    expect(within(row).getByText('Service record')).toBeInTheDocument()
    const dash = within(row).getByTestId('gnet-partner-account-svc')
    expect(dash.textContent).toBe('-')
  })

  it('shows one Loading... row spanning all columns while the request is pending and keeps the toolbar', async () => {
    fetchMock.mockReturnValueOnce(new Promise(() => {}))
    render(<GnetPartnersPanel />)
    const cell = screen.getByText('Loading...')
    expect(cell.closest('td')?.getAttribute('colspan')).toBe('6')
    expect(screen.getByRole('button', { name: 'Add partner' })).toBeInTheDocument()
  })

  it('shows the empty state heading and body for an empty list', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ partners: [] }))
    render(<GnetPartnersPanel />)
    expect(await screen.findByText('No partners yet')).toBeInTheDocument()
    expect(
      screen.getByText(
        'A partner appears here when its first reservation arrives. You can also add one ahead of time with Add partner.',
      ),
    ).toBeInTheDocument()
  })

  it('shows a role=alert on a failed load and Refresh partners refetches', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ error: 'DB read failed' }, 500))
    render(<GnetPartnersPanel />)
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain('Could not load partners. Refresh to retry.')
    // the Add partner button stays usable
    expect(screen.getByRole('button', { name: 'Add partner' })).not.toBeDisabled()

    fetchMock.mockResolvedValueOnce(jsonResponse({ partners: [partner({ id: 'z', name: 'After retry' })] }))
    screen.getByRole('button', { name: 'Refresh partners' }).click()
    await screen.findByTestId('gnet-partner-row-z')
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('also treats a network rejection as a failed load', async () => {
    fetchMock.mockRejectedValueOnce(new Error('offline'))
    render(<GnetPartnersPanel />)
    await waitFor(() => expect(screen.getByRole('alert')).toBeInTheDocument())
  })

  it('renders partner text literally, never as markup (T-95-28)', async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({
        partners: [
          partner({
            id: 'xss',
            name: '<b>x</b>',
            account_number: '<img src=x onerror=alert(1)>',
            contact_name: '<i>c</i>',
          }),
        ],
      }),
    )
    const { container } = render(<GnetPartnersPanel />)
    const row = await screen.findByTestId('gnet-partner-row-xss')
    expect(within(row).getByText('<b>x</b>')).toBeInTheDocument()
    expect(container.querySelector('b')).toBeNull()
    expect(container.querySelector('img')).toBeNull()
    expect(container.querySelector('i')).toBeNull()
  })

  it('shows a muted dash when a partner has no contact data and collapses empty contact fields', async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({
        partners: [
          partner({ id: 'none' }),
          partner({ id: 'some', account_number: 'ACC-2', contact_email: 'a@b.cz' }),
        ],
      }),
    )
    render(<GnetPartnersPanel />)
    const none = await screen.findByTestId('gnet-partner-row-none')
    const some = screen.getByTestId('gnet-partner-row-some')
    expect(within(none).getByTestId('gnet-partner-contact-none').textContent).toBe('-')
    expect(within(some).getByTestId('gnet-partner-contact-some').textContent).toBe('a@b.cz')
  })
})

describe('GNet shell (Task 2)', () => {
  it('GnetTabs renders the labelled nav with both route links, aria-current on the active one', () => {
    nav.pathname = '/admin/gnet/partners'
    const { rerender } = render(<GnetTabs />)
    const navEl = screen.getByRole('navigation', { name: 'GNet sections' })
    const partners = within(navEl).getByRole('link', { name: 'Partners' })
    const vehicles = within(navEl).getByRole('link', { name: 'Vehicle types' })
    expect(partners.getAttribute('href')).toBe('/admin/gnet/partners')
    expect(vehicles.getAttribute('href')).toBe('/admin/gnet/vehicle-types')
    expect(partners.getAttribute('aria-current')).toBe('page')
    expect(vehicles.getAttribute('aria-current')).toBeNull()

    nav.pathname = '/admin/gnet/vehicle-types'
    rerender(<GnetTabs />)
    expect(screen.getByRole('link', { name: 'Vehicle types' }).getAttribute('aria-current')).toBe('page')
    expect(screen.getByRole('link', { name: 'Partners' }).getAttribute('aria-current')).toBeNull()
  })

  it('GnetTabs is plain route links, not an ARIA tablist', () => {
    nav.pathname = '/admin/gnet/partners'
    render(<GnetTabs />)
    expect(screen.queryByRole('tablist')).toBeNull()
    expect(screen.queryByRole('tab')).toBeNull()
  })

  it('the layout renders the GNet heading, the subtitle, the tabs and its children', () => {
    nav.pathname = '/admin/gnet/partners'
    render(
      <GnetLayout>
        <div data-testid="child">content</div>
      </GnetLayout>,
    )
    expect(screen.getByRole('heading', { level: 1, name: 'GNet' })).toBeInTheDocument()
    expect(
      screen.getByText('Partner accounts and vehicle types for reservations that arrive from GNet.'),
    ).toBeInTheDocument()
    expect(screen.getByRole('navigation', { name: 'GNet sections' })).toBeInTheDocument()
    expect(screen.getByTestId('child')).toBeInTheDocument()
  })

  it('/admin/gnet redirects to /admin/gnet/partners', async () => {
    const navigation = await import('next/navigation')
    const { default: GnetIndexPage } = await import('@/app/(internal)/admin/(dashboard)/gnet/page')
    GnetIndexPage()
    expect(navigation.redirect).toHaveBeenCalledWith('/admin/gnet/partners')
  })
})
