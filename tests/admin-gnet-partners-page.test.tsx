import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, waitFor, within, fireEvent, act } from '@testing-library/react'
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
import {
  validatePartnerFields,
  reservationCountLine,
  alreadyMarkedLine,
  realDriverHeading,
  staysTestLine,
  testSenderAnnouncement,
  restoreAnnouncement,
  restoreBlockedLine,
  restoreButtonLabel,
  restoreHeading,
  restoreWarning,
} from '@/components/admin/gnet/GnetPartnerForm'
import { PARTNER_LIMITS } from '@/lib/gnet-admin-schemas'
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
  // Phase 98 D-03: Fleet sits right after Drivers, so GNet now follows Fleet.
  it('sits after Drivers and Fleet and before Promos, separate from Accounts', () => {
    nav.pathname = '/admin/bookings'
    render(<AdminSidebar />)
    const hrefs = screen.getAllByRole('link').map((l) => l.getAttribute('href'))
    const i = hrefs.indexOf('/admin/gnet')
    expect(i).toBeGreaterThan(-1)
    expect(hrefs[i - 2]).toBe('/admin/drivers')
    expect(hrefs[i - 1]).toBe('/admin/fleet')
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

describe('Test sender mark (Phase 100, D-12)', () => {
  it.each(['app/api/admin/gnet/partners/route.ts', 'app/api/admin/gnet/partners/[id]/route.ts'])(
    '%s selects is_test and neither the hold nor the switch trace',
    (file) => {
      const source = readFileSync(join(process.cwd(), file), 'utf8')
      const literal = source.match(/const PARTNER_COLUMNS =\s*'([^']+)'/)?.[1] ?? ''
      const columns = literal.split(',').map((c) => c.trim())
      expect(columns).toContain('is_test')
      expect(columns.filter((c) => /hold|test_changed/.test(c))).toEqual([])
    },
  )

  it('shows the chip after the name of a test sender only, beside Service record when both apply', async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({
        partners: [
          partner({ id: 'bot', name: 'Robot Co', is_test: true }),
          partner({ id: 'real', name: 'Real Co', account_number: 'ACC-2', is_test: false }),
          partner({ id: 'old', name: 'No field', account_number: 'ACC-3' }),
          partner({ id: 'svc', name: 'Service', account_number: null, is_test: true }),
        ],
      }),
    )
    render(<GnetPartnersPanel />)
    const bot = await screen.findByTestId('gnet-partner-row-bot')
    const chip = within(bot).getByTestId('gnet-partner-test-bot')
    expect(chip).toHaveTextContent('Test sender')
    const name = within(bot).getByText('Robot Co')
    expect(name.compareDocumentPosition(chip) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    // the Status column is unchanged
    expect(within(bot).getByText('Reviewed')).toBeInTheDocument()

    expect(screen.queryByTestId('gnet-partner-test-real')).toBeNull()
    expect(screen.queryByTestId('gnet-partner-test-old')).toBeNull()

    const svc = screen.getByTestId('gnet-partner-row-svc')
    expect(within(svc).getByText('Service record')).toBeInTheDocument()
    expect(within(svc).getByTestId('gnet-partner-test-svc')).toHaveTextContent('Test sender')
  })
})

describe('GNet shell (Task 2)', () => {
  it('GnetTabs renders the labelled nav with the route links, aria-current on the active one', () => {
    nav.pathname = '/admin/gnet/partners'
    const { rerender } = render(<GnetTabs />)
    const navEl = screen.getByRole('navigation', { name: 'GNet sections' })
    const partners = within(navEl).getByRole('link', { name: 'Partners' })
    const vehicles = within(navEl).getByRole('link', { name: 'Vehicle types' })
    expect(partners.getAttribute('href')).toBe('/admin/gnet/partners')
    expect(vehicles.getAttribute('href')).toBe('/admin/gnet/vehicle-types')
    expect(within(navEl).getByRole('link', { name: 'Exchange log' }).getAttribute('href')).toBe(
      '/admin/gnet/exchange-log',
    )
    expect(within(navEl).getAllByRole('link')).toHaveLength(3)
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
      screen.getByText('Partner accounts, vehicle types and the exchange log for reservations that arrive from GNet.'),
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

// ---------------------------------------------------------------------------------------------
// Task 3: add, edit, mark reviewed
// ---------------------------------------------------------------------------------------------

async function renderLoaded(partners: GnetPartnerRow[]) {
  fetchMock.mockResolvedValueOnce(jsonResponse({ partners }))
  const view = render(<GnetPartnersPanel />)
  await waitFor(() => expect(screen.queryByText('Loading...')).toBeNull())
  return view
}

function openAdd() {
  fireEvent.click(screen.getByRole('button', { name: 'Add partner' }))
  return screen.getByRole('dialog')
}

function fill(dialog: HTMLElement, label: string, value: string) {
  fireEvent.change(within(dialog).getByLabelText(label), { target: { value } })
}

function submitButton(dialog: HTMLElement, name: string) {
  return within(dialog).getByRole('button', { name })
}

describe('GnetPartnerForm: add (Task 3)', () => {
  it('opens a modal titled Add partner with the six fields in order, all empty, first field focused', async () => {
    await renderLoaded([])
    const dialog = openAdd()
    expect(within(dialog).getByRole('heading', { name: 'Add partner' })).toBeInTheDocument()
    const labels = Array.from(dialog.querySelectorAll('label')).map((l) => l.textContent)
    expect(labels).toEqual(['Account number', 'Name', 'Contact name', 'Contact email', 'Contact phone', 'Note'])
    for (const label of labels) {
      expect((within(dialog).getByLabelText(label as string) as HTMLInputElement).value).toBe('')
    }
    expect(within(dialog).getByLabelText('Note').tagName).toBe('TEXTAREA')
    expect(within(dialog).getByLabelText('Note').getAttribute('rows')).toBe('3')
    expect(within(dialog).getByLabelText('Account number')).toHaveFocus()
    expect(
      within(dialog).getByText(
        'Exactly as GNet sends it in account.accountNumber. The next reservation with this number lands on this partner.',
      ),
    ).toBeInTheDocument()
  })

  it('every input has a maxLength from PARTNER_LIMITS', async () => {
    await renderLoaded([])
    const dialog = openAdd()
    const max = (label: string) => within(dialog).getByLabelText(label).getAttribute('maxlength')
    expect(max('Account number')).toBe(String(PARTNER_LIMITS.accountNumber))
    expect(max('Name')).toBe(String(PARTNER_LIMITS.name))
    expect(max('Contact name')).toBe(String(PARTNER_LIMITS.contactName))
    expect(max('Contact email')).toBe(String(PARTNER_LIMITS.contactEmail))
    expect(max('Contact phone')).toBe(String(PARTNER_LIMITS.contactPhone))
    expect(max('Note')).toBe(String(PARTNER_LIMITS.note))
  })

  it('shows no validation copy until a submit attempt, then the required messages and aria-invalid links', async () => {
    await renderLoaded([])
    const dialog = openAdd()
    expect(within(dialog).queryByText('Account number is required.')).toBeNull()
    fireEvent.click(submitButton(dialog, 'Add partner'))
    expect(within(dialog).getByText('Account number is required.')).toBeInTheDocument()
    expect(within(dialog).getByText('Name is required.')).toBeInTheDocument()
    const account = within(dialog).getByLabelText('Account number')
    expect(account.getAttribute('aria-invalid')).toBe('true')
    const describedBy = account.getAttribute('aria-describedby') ?? ''
    expect(describedBy.length).toBeGreaterThan(0)
    expect(describedBy.split(' ').some((id) => document.getElementById(id)?.textContent === 'Account number is required.')).toBe(true)
    expect(fetchMock).toHaveBeenCalledTimes(1) // only the initial GET
  })

  it('rejects a 101-character account number and a malformed email without calling the API', async () => {
    await renderLoaded([])
    const dialog = openAdd()
    fill(dialog, 'Account number', 'x'.repeat(101))
    fill(dialog, 'Name', 'Acme')
    fill(dialog, 'Contact email', 'not-an-email')
    fireEvent.click(submitButton(dialog, 'Add partner'))
    expect(within(dialog).getByText('Use up to 100 characters on one line.')).toBeInTheDocument()
    expect(within(dialog).getByText('Enter a valid email address.')).toBeInTheDocument()
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('validatePartnerFields mirrors the server: line breaks, lengths, email shape', () => {
    const ok = { accountNumber: 'A1', name: 'N', contactName: '', contactEmail: '', contactPhone: '', note: '' }
    expect(validatePartnerFields(ok, 'add')).toEqual({})
    expect(validatePartnerFields({ ...ok, accountNumber: 'a\nb' }, 'add').accountNumber).toBe(
      'Use up to 100 characters on one line.',
    )
    expect(validatePartnerFields({ ...ok, accountNumber: '   ' }, 'add').accountNumber).toBe('Account number is required.')
    // the account number is not validated in edit mode (read-only)
    expect(validatePartnerFields({ ...ok, accountNumber: '' }, 'edit').accountNumber).toBeUndefined()
    expect(validatePartnerFields({ ...ok, name: '' }, 'edit').name).toBe('Name is required.')
    expect(validatePartnerFields({ ...ok, contactEmail: 'a b@c.d' }, 'add').contactEmail).toBe('Enter a valid email address.')
  })

  it('POSTs the trimmed values, disables the button with Saving..., ignores a second submit, then closes and adds the row without a refetch', async () => {
    await renderLoaded([])
    let resolvePost: (r: Response) => void = () => {}
    fetchMock.mockReturnValueOnce(new Promise<Response>((r) => (resolvePost = r)))
    const dialog = openAdd()
    fill(dialog, 'Account number', '  ACC-77  ')
    fill(dialog, 'Name', 'Gamma Tours')
    fill(dialog, 'Contact email', 'ops@gamma.cz')
    const form = dialog.querySelector('form') as HTMLFormElement
    fireEvent.submit(form)
    fireEvent.submit(form)
    expect(fetchMock).toHaveBeenCalledTimes(2) // GET + exactly one POST
    const [url, init] = fetchMock.mock.calls[1]
    expect(url).toBe('/api/admin/gnet/partners')
    expect(init.method).toBe('POST')
    expect(JSON.parse(init.body)).toEqual({ account_number: 'ACC-77', name: 'Gamma Tours', contact_email: 'ops@gamma.cz' })
    const saving = within(dialog).getByRole('button', { name: 'Saving...' })
    expect(saving).toBeDisabled()

    await act(async () => {
      resolvePost(
        jsonResponse(
          { partner: partner({ id: 'p-new', account_number: 'ACC-77', name: 'Gamma Tours', source: 'admin' }) },
          201,
        ),
      )
    })
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    const row = screen.getByTestId('gnet-partner-row-p-new')
    expect(within(row).getByText('Gamma Tours')).toBeInTheDocument()
    expect(within(row).getByText('Reviewed')).toBeInTheDocument() // admin-added partners start as reviewed
    expect(fetchMock).toHaveBeenCalledTimes(2) // no refetch
  })

  it('409 shows the duplicate message under Account number, keeps the modal open and the input intact', async () => {
    await renderLoaded([])
    fetchMock.mockResolvedValueOnce(jsonResponse({ error: 'duplicate_account' }, 409))
    const dialog = openAdd()
    fill(dialog, 'Account number', 'ACC-1')
    fill(dialog, 'Name', 'Dup Co')
    fireEvent.submit(dialog.querySelector('form') as HTMLFormElement)
    expect(await within(dialog).findByText('A partner with this account number already exists.')).toBeInTheDocument()
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect((within(dialog).getByLabelText('Account number') as HTMLInputElement).value).toBe('ACC-1')
    expect((within(dialog).getByLabelText('Name') as HTMLInputElement).value).toBe('Dup Co')
    expect(within(dialog).getByLabelText('Account number').getAttribute('aria-invalid')).toBe('true')
    // the button is usable again
    expect(within(dialog).getByRole('button', { name: 'Add partner' })).not.toBeDisabled()
  })

  it('a 500 shows the save error above the action row and keeps the modal open with the input', async () => {
    await renderLoaded([])
    fetchMock.mockResolvedValueOnce(jsonResponse({ error: 'DB insert failed' }, 500))
    const dialog = openAdd()
    fill(dialog, 'Account number', 'ACC-9')
    fill(dialog, 'Name', 'Err Co')
    fireEvent.submit(dialog.querySelector('form') as HTMLFormElement)
    const msg = await within(dialog).findByText('Could not save the partner. Check your connection and try again.')
    expect(msg).toBeInTheDocument()
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect((within(dialog).getByLabelText('Name') as HTMLInputElement).value).toBe('Err Co')
    // the message sits before the action row, and the action row is the form's last child
    const form = dialog.querySelector('form') as HTMLFormElement
    const last = form.lastElementChild as HTMLElement
    expect(within(last).getByRole('button', { name: 'Cancel' })).toBeInTheDocument()
    expect(last.contains(msg)).toBe(false)
  })

  it('a network failure also shows the save error', async () => {
    await renderLoaded([])
    fetchMock.mockRejectedValueOnce(new Error('offline'))
    const dialog = openAdd()
    fill(dialog, 'Account number', 'ACC-9')
    fill(dialog, 'Name', 'Err Co')
    fireEvent.submit(dialog.querySelector('form') as HTMLFormElement)
    expect(
      await within(dialog).findByText('Could not save the partner. Check your connection and try again.'),
    ).toBeInTheDocument()
  })

  it('Cancel closes the modal without a request', async () => {
    await renderLoaded([])
    const dialog = openAdd()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})

describe('GnetPartnerForm: edit (Task 3)', () => {
  const alpha = partner({
    id: 'alpha',
    name: 'Alpha Travel',
    account_number: 'ACC-1',
    contact_name: 'Jana',
    contact_email: 'jana@alpha.cz',
    contact_phone: '+420123',
    note: 'VIP',
    created_at: '2026-12-01T10:00:00.000Z',
  })

  it('opens Edit partner prefilled with a read-only account number and its helper, PATCHes on save and replaces the row in place', async () => {
    await renderLoaded([alpha])
    fireEvent.click(screen.getByRole('button', { name: 'Edit partner Alpha Travel' }))
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByRole('heading', { name: 'Edit partner' })).toBeInTheDocument()
    const account = within(dialog).getByLabelText('Account number') as HTMLInputElement
    expect(account.value).toBe('ACC-1')
    expect(account.readOnly).toBe(true)
    expect(account.getAttribute('aria-readonly')).toBe('true')
    expect(within(dialog).getByText('The account number cannot be changed after the partner is created.')).toBeInTheDocument()
    expect((within(dialog).getByLabelText('Contact name') as HTMLInputElement).value).toBe('Jana')

    fillEdit(dialog)
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ partner: { ...alpha, name: 'Alpha Renamed', contact_name: null } }),
    )
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save changes' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())

    const [url, init] = fetchMock.mock.calls[1]
    expect(url).toBe('/api/admin/gnet/partners/alpha')
    expect(init.method).toBe('PATCH')
    const body = JSON.parse(init.body)
    expect(body.name).toBe('Alpha Renamed')
    expect(body.contact_name).toBeNull()
    expect(body).not.toHaveProperty('account_number')
    expect(screen.getByTestId('gnet-partner-row-alpha')).toHaveTextContent('Alpha Renamed')
    expect(screen.getAllByTestId(/^gnet-partner-row-/)).toHaveLength(1)
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('the service record keeps an editable name and a read-only dash account', async () => {
    await renderLoaded([partner({ id: 'svc', account_number: null, name: 'GNet - no account', source: 'migration' })])
    fireEvent.click(screen.getByRole('button', { name: 'Edit partner GNet - no account' }))
    const dialog = screen.getByRole('dialog')
    const account = within(dialog).getByLabelText('Account number') as HTMLInputElement
    expect(account.value).toBe('-')
    expect(account.readOnly).toBe(true)
    expect((within(dialog).getByLabelText('Name') as HTMLInputElement).readOnly).toBe(false)
  })
})

function fillEdit(dialog: HTMLElement) {
  fill(dialog, 'Name', 'Alpha Renamed')
  fill(dialog, 'Contact name', '')
}

describe('Mark reviewed (Task 3)', () => {
  const pending = partner({ id: 'rev', name: 'Fresh Partner', account_number: 'ACC-R', review_state: 'to_review' })
  const settled = partner({ id: 'done', name: 'Settled Co', account_number: 'ACC-D' })

  it('is offered only on New partner rows, with an Edit button on every row and no delete control', async () => {
    await renderLoaded([pending, settled])
    expect(within(screen.getByTestId('gnet-partner-row-rev')).getByRole('button', { name: 'Mark reviewed' })).toBeInTheDocument()
    expect(within(screen.getByTestId('gnet-partner-row-done')).queryByRole('button', { name: 'Mark reviewed' })).toBeNull()
    expect(screen.getAllByRole('button', { name: /^Edit partner / })).toHaveLength(2)
    expect(screen.queryByRole('button', { name: /delete|remove|deactivate/i })).toBeNull()
  })

  it('PATCHes review_state, flips the chip, removes the button, announces politely and focuses the Edit button', async () => {
    await renderLoaded([pending])
    fetchMock.mockResolvedValueOnce(jsonResponse({ partner: { ...pending, review_state: 'reviewed' } }))
    fireEvent.click(screen.getByRole('button', { name: 'Mark reviewed' }))
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Mark reviewed' })).toBeNull())

    const [url, init] = fetchMock.mock.calls[1]
    expect(url).toBe('/api/admin/gnet/partners/rev')
    expect(init.method).toBe('PATCH')
    expect(JSON.parse(init.body)).toEqual({ review_state: 'reviewed' })

    const row = screen.getByTestId('gnet-partner-row-rev')
    expect(within(row).getByText('Reviewed')).toBeInTheDocument()
    expect(within(row).queryByText('New partner')).toBeNull()
    const live = screen.getByText('Partner marked as reviewed.')
    expect(live.closest('[aria-live]')?.getAttribute('aria-live')).toBe('polite')
    await waitFor(() => expect(screen.getByRole('button', { name: 'Edit partner Fresh Partner' })).toHaveFocus())
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('disables the button while the PATCH is in flight', async () => {
    await renderLoaded([pending])
    fetchMock.mockReturnValueOnce(new Promise(() => {}))
    const button = screen.getByRole('button', { name: 'Mark reviewed' })
    fireEvent.click(button)
    expect(button).toBeDisabled()
    fireEvent.click(button)
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('a failed PATCH shows the error under the button and leaves the chip as New partner', async () => {
    await renderLoaded([pending])
    fetchMock.mockResolvedValueOnce(jsonResponse({ error: 'DB update failed' }, 500))
    fireEvent.click(screen.getByRole('button', { name: 'Mark reviewed' }))
    expect(await screen.findByText('Could not mark as reviewed. Try again.')).toBeInTheDocument()
    const row = screen.getByTestId('gnet-partner-row-rev')
    expect(within(row).getByText('New partner')).toBeInTheDocument()
    expect(within(row).getByRole('button', { name: 'Mark reviewed' })).not.toBeDisabled()
    expect(screen.queryByText('Partner marked as reviewed.')).toBeNull()
  })
})

// ---------------------------------------------------------------------------------------------
// Phase 100 plan 16 (D-03; T11, T12, T-100-72, T-100-73, T-100-75): the Test sender switch and its confirm step
// ---------------------------------------------------------------------------------------------

const HELPER_OFF =
  "Turn on for GNet's robot or another test account. Its reservations are marked TEST and stay out of statistics, the office calendar and real drivers' notices."
const HELPER_ON =
  'On. New reservations from this partner arrive marked TEST. Turning it off affects only new reservations; restoring the marked ones to real is a separate step.'
const SERVICE_RECORD_TEXT = 'The service record cannot be a test sender.'
const COUNTING = 'Counting the reservations of this partner...'
const COUNT_ERROR = 'Could not count the reservations. Go back and try again.'
const SWITCH_ERROR = 'Could not change the test sender setting. Nothing was changed. Try again.'
const SWITCH_UNKNOWN = 'Could not confirm the change. Close this window and check the partner before trying again.'
const FIXED_LINES = [
  'New reservations from this partner arrive marked TEST.',
  'TEST reservations stay out of statistics. Their events are removed from the office calendar.',
  'Only a driver marked Test driver can be assigned to them.',
  'GNet still receives every answer and every status as usual.',
  'Turning the switch off later affects only new reservations. Restoring the marked ones to real is a separate step.',
]
const UNDER_LIST =
  'These drivers stay assigned and get no more notices about these trips. Change each of them to a test driver.'
const FINISHED_NOTE = 'Completed, cancelled and no-show trips need no change.'

const bot = partner({ id: 'bot', name: 'Robot Co', account_number: 'ACC-BOT', contact_name: 'Ops' })
const flagged = partner({ id: 'bot', name: 'Robot Co', account_number: 'ACC-BOT', is_test: true })

function preview(over: Record<string, unknown> = {}) {
  return {
    isServiceRecord: false,
    isTest: false,
    reservationsTotal: 5,
    reservationsToMark: 3,
    withRealDriverCount: 2,
    withRealDriver: [
      { reference: 'PRG-A', status: 'assigned', pickupDate: '2027-01-05' },
      { reference: 'PRG-B', status: 'en_route', pickupDate: '2027-01-06' },
    ],
    ...over,
  }
}

function openEdit(name = 'Robot Co') {
  fireEvent.click(screen.getByRole('button', { name: `Edit partner ${name}` }))
  return screen.getByRole('dialog')
}

const testSwitch = (dialog: HTMLElement) => within(dialog).getByRole('switch', { name: 'Test sender' }) as HTMLInputElement
const button = (dialog: HTMLElement, name: string) =>
  within(dialog).getByRole('button', { name }) as HTMLButtonElement

/** Opens the edit form of `row`, presses the switch and waits for the counts. */
async function openStep(row: GnetPartnerRow, counts: Record<string, unknown> = preview()) {
  await renderLoaded([row])
  fetchMock.mockResolvedValueOnce(jsonResponse(counts))
  const dialog = openEdit(row.name)
  fireEvent.click(testSwitch(dialog))
  await waitFor(() => expect(within(dialog).queryByText(COUNTING)).toBeNull())
  return dialog
}

describe('Test sender switch in the partner form (S6)', () => {
  it('is a labelled switch with its helper, after every other field of the edit form', async () => {
    await renderLoaded([bot])
    const dialog = openEdit()
    const control = testSwitch(dialog)
    expect(control.type).toBe('checkbox')
    expect(control.checked).toBe(false)
    expect(control.getAttribute('aria-checked')).toBe('false')
    const help = document.getElementById(control.getAttribute('aria-describedby') as string)
    expect(help?.textContent).toBe(HELPER_OFF)
    const note = within(dialog).getByLabelText('Note')
    expect(note.compareDocumentPosition(control) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    const save = button(dialog, 'Save changes')
    expect(control.compareDocumentPosition(save) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('shows the on state and its helper for a test sender', async () => {
    await renderLoaded([flagged])
    const dialog = openEdit()
    expect(testSwitch(dialog).checked).toBe(true)
    expect(testSwitch(dialog).getAttribute('aria-checked')).toBe('true')
    expect(within(dialog).getByText(HELPER_ON)).toBeInTheDocument()
  })

  it('offers the service record no switch, only the sentence (T12)', async () => {
    await renderLoaded([partner({ id: 'svc', account_number: null, name: 'GNet - no account' })])
    const dialog = openEdit('GNet - no account')
    expect(within(dialog).queryByRole('switch')).toBeNull()
    expect(within(dialog).getByText(SERVICE_RECORD_TEXT)).toBeInTheDocument()
  })

  it('offers the add form neither a switch nor the sentence', async () => {
    await renderLoaded([])
    const dialog = openAdd()
    expect(within(dialog).queryByRole('switch')).toBeNull()
    expect(within(dialog).queryByText(SERVICE_RECORD_TEXT)).toBeNull()
  })
})

describe('Test sender confirm step (S6)', () => {
  it('replaces the form inside the same modal, asks for the counts once and keeps the confirm disabled (T11)', async () => {
    await renderLoaded([bot])
    fetchMock.mockReturnValueOnce(new Promise(() => {}))
    const dialog = openEdit()
    fireEvent.click(testSwitch(dialog))

    expect(screen.getAllByRole('dialog')).toHaveLength(1)
    expect(within(dialog).getByRole('heading', { name: 'Mark Robot Co as test sender?' })).toBeInTheDocument()
    expect(within(dialog).queryByLabelText('Name')).toBeNull()
    expect(within(dialog).queryByRole('switch')).toBeNull()
    expect(within(dialog).getByText(COUNTING)).toBeInTheDocument()
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(fetchMock.mock.calls[1][0]).toBe('/api/admin/gnet/partners/bot/test')
    expect(fetchMock.mock.calls[1][1]?.method ?? 'GET').toBe('GET')

    expect(button(dialog, 'Mark as test sender')).toBeDisabled()
    expect(button(dialog, 'Keep as it is')).toHaveFocus()
    fireEvent.click(button(dialog, 'Mark as test sender'))
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it.each([
    ['an error answer', () => Promise.resolve(jsonResponse({ error: 'DB read failed' }, 500))],
    ['a network failure', () => Promise.reject(new Error('offline'))],
    ['an answer without counts', () => Promise.resolve(jsonResponse({}))],
  ])('a failed count (%s) shows the alert and keeps the confirm disabled', async (_name, answer) => {
    await renderLoaded([bot])
    fetchMock.mockImplementationOnce(answer)
    const dialog = openEdit()
    fireEvent.click(testSwitch(dialog))
    expect((await within(dialog).findByRole('alert')).textContent).toBe(COUNT_ERROR)
    expect(button(dialog, 'Mark as test sender')).toBeDisabled()
    expect(within(dialog).queryByText(COUNTING)).toBeNull()
  })

  it('turning on shows the counts, the fixed lines and the trips with a real driver', async () => {
    const dialog = await openStep(bot)
    const texts = [
      '3 existing reservations of this partner will be marked TEST.',
      '2 are already marked TEST.',
      ...FIXED_LINES,
      '2 of these reservations have a driver who is not a test driver:',
      UNDER_LIST,
    ]
    const nodes = texts.map((t) => within(dialog).getByText(t))
    nodes.reduce((a, b) => {
      expect(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
      return b
    })

    const table = within(dialog).getByRole('table')
    const heads = Array.from(table.querySelectorAll('th'))
    expect(heads.map((h) => h.textContent)).toEqual(['Reference', 'Pickup', 'Status'])
    expect(heads.every((h) => h.getAttribute('scope') === 'col')).toBe(true)
    const rows = Array.from(table.querySelectorAll('tbody tr')).map((tr) =>
      Array.from(tr.querySelectorAll('td')).map((td) => td.textContent),
    )
    expect(rows).toEqual([
      ['PRG-A', '2027-01-05', 'Assigned'],
      ['PRG-B', '2027-01-06', 'En Route'],
    ])
    expect((table.parentElement as HTMLElement).style.maxHeight).toBe('280px')
    expect(heads[0].style.position).toBe('sticky')
    expect(within(dialog).queryByText(FINISHED_NOTE)).toBeNull()

    const confirm = button(dialog, 'Mark as test sender')
    expect(confirm).not.toBeDisabled()
    expect(confirm.style.background).toBe('var(--admin-danger-solid)')
  })

  it('adds a line for finished trips in the list, so the advice does not apply to them', async () => {
    const dialog = await openStep(
      bot,
      preview({
        withRealDriverCount: 1,
        withRealDriver: [{ reference: 'PRG-C', status: 'completed', pickupDate: '2026-12-01' }],
      }),
    )
    expect(within(dialog).getByText('1 of these reservations has a driver who is not a test driver:')).toBeInTheDocument()
    expect(within(dialog).getByText(UNDER_LIST)).toBeInTheDocument()
    expect(within(dialog).getByText(FINISHED_NOTE)).toBeInTheDocument()
  })

  it('leaves out the heading, the list and the sentence under it when no driver is affected', async () => {
    const dialog = await openStep(
      bot,
      preview({ reservationsTotal: 1, reservationsToMark: 1, withRealDriverCount: 0, withRealDriver: [] }),
    )
    expect(within(dialog).getByText('1 existing reservation of this partner will be marked TEST.')).toBeInTheDocument()
    expect(within(dialog).queryByText(/already marked TEST/)).toBeNull()
    expect(within(dialog).queryByRole('table')).toBeNull()
    expect(within(dialog).queryByText(/not a test driver/)).toBeNull()
    expect(within(dialog).queryByText(UNDER_LIST)).toBeNull()
  })

  it('says so when the partner has no reservations, and the confirm stays available', async () => {
    const dialog = await openStep(
      bot,
      preview({ reservationsTotal: 0, reservationsToMark: 0, withRealDriverCount: 0, withRealDriver: [] }),
    )
    expect(within(dialog).getByText('This partner has no reservations yet.')).toBeInTheDocument()
    expect(button(dialog, 'Mark as test sender')).not.toBeDisabled()
  })

  it('shows a reference or a status containing markup as text (T-100-75)', async () => {
    const dialog = await openStep(
      bot,
      preview({
        withRealDriverCount: 1,
        withRealDriver: [{ reference: '<img src=x onerror=alert(1)>', status: '<b>x</b>', pickupDate: '<i>d</i>' }],
      }),
    )
    expect(within(dialog).getByText('<img src=x onerror=alert(1)>')).toBeInTheDocument()
    expect(within(dialog).getByText('<b>x</b>')).toBeInTheDocument()
    expect(dialog.querySelector('img, b, i')).toBeNull()
  })

  it('turning off shows the two lines and the accent button', async () => {
    const dialog = await openStep(flagged, preview({ isTest: true, reservationsTotal: 5, reservationsToMark: 1 }))
    expect(within(dialog).getByRole('heading', { name: 'Stop marking Robot Co as test sender?' })).toBeInTheDocument()
    expect(
      within(dialog).getByText(
        'New reservations from this partner will count as real: statistics, office calendar and real drivers.',
      ),
    ).toBeInTheDocument()
    expect(within(dialog).getByText('4 reservations already marked TEST stay TEST.')).toBeInTheDocument()
    expect(within(dialog).queryByRole('table')).toBeNull()
    expect(button(dialog, 'Keep as test sender')).toHaveFocus()
    expect(button(dialog, 'Stop marking as test').style.background).toBe('var(--admin-accent)')
    expect(button(dialog, 'Stop marking as test')).not.toBeDisabled()
  })

  it('turning off leaves the second line out when nothing is marked', async () => {
    const dialog = await openStep(flagged, preview({ isTest: true, reservationsTotal: 0, reservationsToMark: 0 }))
    expect(within(dialog).queryByText(/already marked TEST/)).toBeNull()
  })

  it('sends one request, locks both buttons and the modal while it runs (T11)', async () => {
    const dialog = await openStep(bot)
    let resolve: (r: Response) => void = () => {}
    fetchMock.mockReturnValueOnce(new Promise<Response>((r) => (resolve = r)))
    const confirm = button(dialog, 'Mark as test sender')
    act(() => {
      confirm.click()
      confirm.click()
    })
    fireEvent.click(confirm)

    expect(fetchMock).toHaveBeenCalledTimes(3) // list, counts, one switch
    const [url, init] = fetchMock.mock.calls[2]
    expect(url).toBe('/api/admin/gnet/partners/bot/test')
    expect(init.method).toBe('POST')
    expect(JSON.parse(init.body)).toEqual({ is_test: true })
    expect(button(dialog, 'Marking...')).toBeDisabled()
    expect(button(dialog, 'Keep as it is')).toBeDisabled()

    fireEvent.keyDown(document, { key: 'Escape' })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }))
    fireEvent.click(dialog) // the scrim
    expect(screen.getByRole('dialog')).toBeInTheDocument()

    await act(async () => resolve(jsonResponse({ status: 'on', marked: 3 })))
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('after turning on: the form again, the switch on and focused, the chip and one polite announcement', async () => {
    const dialog = await openStep(bot)
    fetchMock.mockResolvedValueOnce(jsonResponse({ status: 'on', marked: 3 }))
    fireEvent.click(button(dialog, 'Mark as test sender'))

    await waitFor(() => expect(within(dialog).queryByRole('button', { name: 'Keep as it is' })).toBeNull())
    expect(within(dialog).getByRole('heading', { name: 'Edit partner' })).toBeInTheDocument()
    expect(testSwitch(dialog).checked).toBe(true)
    expect(testSwitch(dialog)).toHaveFocus()
    expect(within(screen.getByTestId('gnet-partner-row-bot')).getByTestId('gnet-partner-test-bot')).toBeInTheDocument()
    const live = screen.getByText('Robot Co is now a test sender. 3 reservations marked TEST.')
    expect(live.getAttribute('aria-live')).toBe('polite')
    expect(document.querySelectorAll('[aria-live]')).toHaveLength(1)
    expect(screen.queryByRole('status')).toBeNull()
    expect(fetchMock).toHaveBeenCalledTimes(3) // no refetch of the list
  })

  it('after turning off: the chip goes and the announcement says so; reopening shows the switch off', async () => {
    const dialog = await openStep(flagged, preview({ isTest: true }))
    fetchMock.mockResolvedValueOnce(jsonResponse({ status: 'off', marked: 0 }))
    fireEvent.click(button(dialog, 'Stop marking as test'))

    expect(await screen.findByText('Robot Co is no longer a test sender.')).toBeInTheDocument()
    expect(screen.queryByTestId('gnet-partner-test-bot')).toBeNull()
    expect(testSwitch(dialog).checked).toBe(false)
    expect(JSON.parse(fetchMock.mock.calls[2][1].body)).toEqual({ is_test: false })

    fireEvent.click(button(dialog, 'Cancel'))
    expect(testSwitch(openEdit()).checked).toBe(false)
  })

  const answer = (status: number, body: unknown) => () => Promise.resolve(jsonResponse(body, status))
  const lost = () => Promise.reject(new Error('offline'))
  const UNKNOWN_OUTCOMES = [
    ['a network failure', lost],
    ['a 500', answer(500, { error: 'DB update failed' })],
    ['a 502', answer(502, {})],
  ] as const

  /** Every call of the switch route made after the counts: the switch itself and the state reads. */
  const laterCalls = () => fetchMock.mock.calls.slice(2).map(([, init]) => init?.method ?? 'GET')

  it.each([
    [
      '4xx: the partner is gone',
      answer(404, { error: 'Partner not found' }),
      SWITCH_ERROR,
    ],
    ['4xx: the service record refusal', answer(422, { error: 'service_record' }), SERVICE_RECORD_TEXT],
  ])('a refused switch (%s) shows its sentence and reads no state', async (_name, post, text) => {
    const dialog = await openStep(bot)
    fetchMock.mockImplementationOnce(post)
    fireEvent.click(button(dialog, 'Mark as test sender'))

    expect((await within(dialog).findByRole('alert')).textContent).toBe(text)
    expect(button(dialog, 'Mark as test sender')).not.toBeDisabled()
    expect(button(dialog, 'Keep as it is')).not.toBeDisabled()
    expect(screen.queryByTestId('gnet-partner-test-bot')).toBeNull()
    expect(laterCalls()).toEqual(['POST'])

    fireEvent.click(button(dialog, 'Keep as it is'))
    expect(testSwitch(dialog).checked).toBe(false)
    expect(testSwitch(dialog)).toHaveFocus()
  })

  it.each(UNKNOWN_OUTCOMES)('after %s, a state that changed counts as done (UWR-04)', async (_name, post) => {
    const dialog = await openStep(bot)
    fetchMock.mockImplementationOnce(post)
    fetchMock.mockResolvedValueOnce(jsonResponse(preview({ isTest: true, reservationsToMark: 0 })))
    fireEvent.click(button(dialog, 'Mark as test sender'))

    await waitFor(() => expect(within(dialog).queryByRole('button', { name: 'Keep as it is' })).toBeNull())
    expect(testSwitch(dialog).checked).toBe(true)
    expect(testSwitch(dialog)).toHaveFocus()
    expect(within(screen.getByTestId('gnet-partner-row-bot')).getByTestId('gnet-partner-test-bot')).toBeInTheDocument()
    const live = document.querySelector('[aria-live]') as HTMLElement
    // How many this request marked is not known; the state read tells how many reservations are TEST.
    expect(live.textContent).toBe('Robot Co is now a test sender. 5 reservations of this partner are marked TEST.')
    expect(laterCalls()).toEqual(['POST', 'GET'])
    expect(fetchMock.mock.calls[3][0]).toBe('/api/admin/gnet/partners/bot/test')
  })

  it('after a lost answer on turning off, the chip goes when the state shows it happened', async () => {
    const dialog = await openStep(flagged, preview({ isTest: true }))
    fetchMock.mockImplementationOnce(lost)
    fetchMock.mockResolvedValueOnce(jsonResponse(preview({ isTest: false })))
    fireEvent.click(button(dialog, 'Stop marking as test'))

    expect(await screen.findByText('Robot Co is no longer a test sender.')).toBeInTheDocument()
    expect(screen.queryByTestId('gnet-partner-test-bot')).toBeNull()
    expect(testSwitch(dialog).checked).toBe(false)
    expect(laterCalls()).toEqual(['POST', 'GET'])
  })

  it.each(UNKNOWN_OUTCOMES)('after %s, an unchanged state proves that nothing was changed', async (_name, post) => {
    const dialog = await openStep(bot)
    fetchMock.mockImplementationOnce(post)
    fetchMock.mockResolvedValueOnce(jsonResponse(preview({ isTest: false })))
    fireEvent.click(button(dialog, 'Mark as test sender'))

    expect((await within(dialog).findByRole('alert')).textContent).toBe(SWITCH_ERROR)
    expect(button(dialog, 'Mark as test sender')).not.toBeDisabled()
    expect(button(dialog, 'Keep as it is')).not.toBeDisabled()
    expect(screen.queryByTestId('gnet-partner-test-bot')).toBeNull()
    expect(laterCalls()).toEqual(['POST', 'GET'])

    fireEvent.click(button(dialog, 'Keep as it is'))
    expect(testSwitch(dialog).checked).toBe(false)
  })

  it.each([
    ['throws', lost],
    ['answers an error', answer(503, { error: 'DB read failed' })],
    ['answers no state', answer(200, {})],
    ['answers a state that is no boolean', answer(200, preview({ isTest: 'false' }))],
  ])('when the state read %s, the step claims neither outcome', async (_name, read) => {
    const dialog = await openStep(bot)
    fetchMock.mockImplementationOnce(lost)
    fetchMock.mockImplementationOnce(read)
    fireEvent.click(button(dialog, 'Mark as test sender'))

    expect((await within(dialog).findByRole('alert')).textContent).toBe(SWITCH_UNKNOWN)
    expect(within(dialog).queryByText(SWITCH_ERROR)).toBeNull()
    expect(screen.queryByTestId('gnet-partner-test-bot')).toBeNull()
    expect(button(dialog, 'Keep as it is')).not.toBeDisabled()
    expect(laterCalls()).toEqual(['POST', 'GET'])
  })

  it('reads the partner list again when the window closes after an unconfirmed change', async () => {
    const dialog = await openStep(bot)
    fetchMock.mockImplementationOnce(lost)
    fetchMock.mockImplementationOnce(lost)
    fireEvent.click(button(dialog, 'Mark as test sender'))
    await within(dialog).findByRole('alert')
    expect(fetchMock).toHaveBeenCalledTimes(4)

    // The write had happened: the row the office goes to check must say so.
    fetchMock.mockResolvedValueOnce(jsonResponse({ partners: [flagged] }))
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }))

    expect(await screen.findByTestId('gnet-partner-test-bot')).toBeInTheDocument()
    expect(fetchMock).toHaveBeenCalledTimes(5)
    expect(fetchMock.mock.calls[4][0]).toBe('/api/admin/gnet/partners')
  })

  it('stays locked while the state is read after a lost answer', async () => {
    const dialog = await openStep(bot)
    let resolve: (r: Response) => void = () => {}
    fetchMock.mockImplementationOnce(lost)
    fetchMock.mockReturnValueOnce(new Promise<Response>((r) => (resolve = r)))
    fireEvent.click(button(dialog, 'Mark as test sender'))
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(4))

    expect(button(dialog, 'Marking...')).toBeDisabled()
    expect(button(dialog, 'Keep as it is')).toBeDisabled()
    fireEvent.keyDown(document, { key: 'Escape' })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }))
    fireEvent.click(dialog) // the scrim
    expect(screen.getByRole('dialog')).toBeInTheDocument()

    await act(async () => resolve(jsonResponse(preview({ isTest: false }))))
    expect(within(dialog).getByRole('alert').textContent).toBe(SWITCH_ERROR)
  })

  it.each([
    [{ marked: 0, testTotal: 27 }, 'Robot Co is now a test sender. 27 reservations of this partner are marked TEST.'],
    [{ marked: 0, testTotal: 1 }, 'Robot Co is now a test sender. 1 reservation of this partner is marked TEST.'],
    [{ marked: 0, testTotal: 0 }, 'Robot Co is now a test sender.'],
    [{ marked: 0 }, 'Robot Co is now a test sender.'],
    [{ marked: 3, testTotal: 27 }, 'Robot Co is now a test sender. 3 reservations marked TEST.'],
  ])('announces a switch on answered with %o truthfully (SIN-09)', async (body, sentence) => {
    const dialog = await openStep(bot)
    fetchMock.mockResolvedValueOnce(jsonResponse({ status: 'on', ...body }))
    fireEvent.click(button(dialog, 'Mark as test sender'))
    expect((await screen.findByText(sentence)).getAttribute('aria-live')).toBe('polite')
  })

  it('says under a cut list that only the first 200 are listed (UIN-04)', async () => {
    const withRealDriver = Array.from({ length: 200 }, (_, i) => ({
      reference: `PRG-${i}`,
      status: 'assigned',
      pickupDate: '2027-01-05',
    }))
    const dialog = await openStep(bot, preview({ withRealDriverCount: 250, withRealDriver }))
    const note = within(dialog).getByText('The first 200 are listed.')
    expect(note.style.color).toBe('var(--admin-text-muted)')
    const table = within(dialog).getByRole('table')
    expect(table.compareDocumentPosition(note) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    const advice = within(dialog).getByText(UNDER_LIST)
    expect(note.compareDocumentPosition(advice) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('has no such line under a complete list', async () => {
    const withRealDriver = Array.from({ length: 12 }, (_, i) => ({
      reference: `PRG-${i}`,
      status: 'assigned',
      pickupDate: '2027-01-05',
    }))
    const dialog = await openStep(bot, preview({ withRealDriverCount: 12, withRealDriver }))
    expect(within(dialog).queryByText(/are listed/)).toBeNull()
  })

  it('keeps what was typed, and Save changes never carries a test field (T12)', async () => {
    await renderLoaded([bot])
    const dialog = openEdit()
    fill(dialog, 'Name', 'Robot Renamed')
    fill(dialog, 'Note', 'typed before the step')
    fetchMock.mockResolvedValueOnce(jsonResponse(preview()))
    fireEvent.click(testSwitch(dialog))
    // The title names the stored partner, not the unsaved input.
    expect(within(dialog).getByRole('heading', { name: 'Mark Robot Co as test sender?' })).toBeInTheDocument()
    fetchMock.mockResolvedValueOnce(jsonResponse({ status: 'on', marked: 1 }))
    await waitFor(() => expect(button(dialog, 'Mark as test sender')).not.toBeDisabled())
    fireEvent.click(button(dialog, 'Mark as test sender'))
    expect(await screen.findByText('Robot Co is now a test sender. 1 reservation marked TEST.')).toBeInTheDocument()

    expect((within(dialog).getByLabelText('Name') as HTMLInputElement).value).toBe('Robot Renamed')
    expect((within(dialog).getByLabelText('Note') as HTMLTextAreaElement).value).toBe('typed before the step')

    fetchMock.mockResolvedValueOnce(jsonResponse({ partner: { ...bot, name: 'Robot Renamed', is_test: true } }))
    fireEvent.click(button(dialog, 'Save changes'))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    const [url, init] = fetchMock.mock.calls[3]
    expect(url).toBe('/api/admin/gnet/partners/bot')
    expect(init.method).toBe('PATCH')
    expect(Object.keys(JSON.parse(init.body)).sort()).toEqual([
      'contact_email',
      'contact_name',
      'contact_phone',
      'name',
      'note',
    ])
    expect(screen.getByTestId('gnet-partner-test-bot')).toBeInTheDocument()
  })
})

// ---------------------------------------------------------------------------------------------
// Phase 100 plan 40 (WR-02): the restore question, after switching off and from a partner that is off
// ---------------------------------------------------------------------------------------------

const CONTROL = 'Restore TEST reservations to real...'
const LEAVE = 'Leave them TEST'
const FIELD = 'Type the account number to restore'
const ACCOUNT_LINE = 'Account number of this partner: ACC-BOT'
const HEADING_4 = '4 reservations of this partner are still marked TEST.'
const WARNING_4 =
  'If you restore them, these 4 reservations will count in revenue statistics, appear in the office calendar and take real drivers again.'
const RESTORE_BODY =
  'Restore them only if this partner was marked as a test sender by mistake. If this is the certification test sender, leave them TEST. Switching the sender on again marks them TEST again.'
const RESTORE_4 = 'Also restore its 4 reservations to real'
const BLOCKED_2 = '2 of them have a test driver assigned. Change the driver first.'
const NOTHING = 'This partner has no reservations marked TEST.'
const STILL_TEST = 'This partner is a test sender again. Turn the switch off first.'
const ACCOUNT_MISMATCH = 'The account number does not match this partner. Nothing was restored.'

/** The counts of a sender with 4 reservations to restore. */
const restorable = (over: Record<string, unknown> = {}) =>
  preview({
    reservationsTotal: 4,
    reservationsToMark: 0,
    withRealDriverCount: 0,
    withRealDriver: [],
    reservationsToRestore: 4,
    withTestDriverCount: 0,
    ...over,
  })

const field = (dialog: HTMLElement) => within(dialog).getByLabelText(FIELD) as HTMLInputElement
const typeAccount = (dialog: HTMLElement, value: string) =>
  fireEvent.change(field(dialog), { target: { value } })
const restorePosts = () =>
  fetchMock.mock.calls.filter(([, init]) => init?.method === 'POST' && String(init.body).includes('restore'))

/** Switches a test sender off and waits for the restore question. */
async function switchedOff(counts: Record<string, unknown> = restorable({ isTest: true })) {
  const dialog = await openStep(flagged, counts)
  fetchMock.mockResolvedValueOnce(jsonResponse({ status: 'off', marked: 0 }))
  fireEvent.click(button(dialog, 'Stop marking as test'))
  await within(dialog).findByRole('button', { name: LEAVE })
  return dialog
}

/** Opens the restore question from a partner that is off and waits for the counts. */
async function fromOffPartner(counts: Record<string, unknown> = restorable()) {
  await renderLoaded([bot])
  fetchMock.mockResolvedValueOnce(jsonResponse(counts))
  const dialog = openEdit()
  fireEvent.click(button(dialog, CONTROL))
  await waitFor(() => expect(within(dialog).queryByText(COUNTING)).toBeNull())
  return dialog
}

describe('Restoring the TEST reservations of a sender (WR-02)', () => {
  it('asks after switching off, with the count and the warning, and the switch is already off', async () => {
    const dialog = await switchedOff()

    const nodes = [HEADING_4, WARNING_4, RESTORE_BODY, ACCOUNT_LINE, FIELD].map((t) => within(dialog).getByText(t))
    nodes.reduce((a, b) => {
      expect(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
      return b
    })
    expect(within(dialog).queryByRole('button', { name: 'Stop marking as test' })).toBeNull()
    expect(within(dialog).getByRole('heading', { name: 'Edit partner' })).toBeInTheDocument()
    expect(button(dialog, LEAVE)).toHaveFocus()
    expect(button(dialog, RESTORE_4)).toBeDisabled()
    expect(button(dialog, RESTORE_4).style.background).toBe('var(--admin-danger-solid)')
    expect(field(dialog).getAttribute('autocomplete')).toBe('off')
    expect(field(dialog).style.minHeight).toBe('44px')
    expect(document.querySelectorAll('#gnet-partner-restore-confirm')).toHaveLength(1)

    // The OFF has happened: table, announcement and, behind the question, the switch.
    expect(screen.queryByTestId('gnet-partner-test-bot')).toBeNull()
    expect(screen.getByText('Robot Co is no longer a test sender.')).toBeInTheDocument()
    expect(document.querySelectorAll('[aria-live]')).toHaveLength(1)
    expect(screen.queryByRole('status')).toBeNull()
    expect(restorePosts()).toHaveLength(0)
  })

  it('enables the danger button only after the exact account number was typed', async () => {
    const dialog = await switchedOff()
    for (const wrong of ['', 'ACC-BO', 'acc-bot', 'Robot Co', 'ACC-BOT-2']) {
      typeAccount(dialog, wrong)
      expect(button(dialog, RESTORE_4)).toBeDisabled()
      fireEvent.click(button(dialog, RESTORE_4))
      fireEvent.keyDown(field(dialog), { key: 'Enter' })
      fireEvent.submit(field(dialog).closest('form') as HTMLFormElement)
    }
    expect(fetchMock).toHaveBeenCalledTimes(3) // list, counts, the OFF switch
    typeAccount(dialog, '  ACC-BOT ')
    expect(button(dialog, RESTORE_4)).not.toBeDisabled()
  })

  it('sends what the operator typed, for the server to check', async () => {
    const dialog = await switchedOff()
    fetchMock.mockResolvedValueOnce(jsonResponse({ status: 'restored', restored: 4 }))
    typeAccount(dialog, '  ACC-BOT ')
    fireEvent.click(button(dialog, RESTORE_4))
    await screen.findByText('4 reservations of Robot Co restored to real.')
    expect(restorePosts()).toHaveLength(1)
    expect(JSON.parse(restorePosts()[0][1].body)).toEqual({ restore: true, accountNumber: '  ACC-BOT ' })
  })

  it('closes on the safe button and sends nothing, whatever was typed', async () => {
    const dialog = await switchedOff()
    typeAccount(dialog, 'ACC-BOT')
    fireEvent.click(button(dialog, LEAVE))

    expect(within(dialog).queryByText(HEADING_4)).toBeNull()
    expect(testSwitch(dialog).checked).toBe(false)
    expect(testSwitch(dialog)).toHaveFocus()
    expect(fetchMock).toHaveBeenCalledTimes(3)
  })

  it('sends one restore request and announces the number of the answer', async () => {
    const dialog = await switchedOff()
    let resolve: (r: Response) => void = () => {}
    fetchMock.mockReturnValueOnce(new Promise<Response>((r) => (resolve = r)))
    typeAccount(dialog, 'ACC-BOT')
    const restore = button(dialog, RESTORE_4)
    act(() => {
      restore.click()
      restore.click()
    })
    fireEvent.click(restore)

    expect(fetchMock).toHaveBeenCalledTimes(4)
    const [url, init] = fetchMock.mock.calls[3]
    expect(url).toBe('/api/admin/gnet/partners/bot/test')
    expect(init.method).toBe('POST')
    expect(JSON.parse(init.body)).toEqual({ restore: true, accountNumber: 'ACC-BOT' })
    expect(button(dialog, 'Restoring...')).toBeDisabled()
    expect(button(dialog, LEAVE)).toBeDisabled()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    // The region is cleared while the request runs, so a repeated sentence is announced again.
    expect((document.querySelector('[aria-live]') as HTMLElement).textContent).toBe('')

    await act(async () => resolve(jsonResponse({ status: 'restored', restored: 3 })))
    const live = screen.getByText('3 reservations of Robot Co restored to real.')
    expect(live.getAttribute('aria-live')).toBe('polite')
    expect(within(dialog).queryByRole('button', { name: LEAVE })).toBeNull()
    expect(testSwitch(dialog)).toHaveFocus()
    expect(screen.queryByTestId('gnet-partner-test-bot')).toBeNull()
  })

  it('closes after switching off when there is nothing to restore', async () => {
    const dialog = await openStep(flagged, restorable({ isTest: true, reservationsToRestore: 0 }))
    fetchMock.mockResolvedValueOnce(jsonResponse({ status: 'off', marked: 0 }))
    fireEvent.click(button(dialog, 'Stop marking as test'))

    await screen.findByText('Robot Co is no longer a test sender.')
    expect(testSwitch(dialog).checked).toBe(false)
    expect(within(dialog).queryByRole('button', { name: LEAVE })).toBeNull()
  })

  it('asks too when a lost answer on switching off turns out to have happened', async () => {
    const dialog = await openStep(flagged, restorable({ isTest: true }))
    fetchMock.mockRejectedValueOnce(new Error('offline'))
    fetchMock.mockResolvedValueOnce(jsonResponse(restorable({ isTest: false, reservationsToRestore: 2 })))
    fireEvent.click(button(dialog, 'Stop marking as test'))

    expect(await within(dialog).findByText('2 reservations of this partner are still marked TEST.')).toBeInTheDocument()
    expect(button(dialog, LEAVE)).toHaveFocus()
    expect(screen.queryByTestId('gnet-partner-test-bot')).toBeNull()
  })

  it('is disabled with one explaining line while a test driver is assigned to some of them', async () => {
    const dialog = await switchedOff(restorable({ isTest: true, withTestDriverCount: 2 }))
    expect(within(dialog).getByText(BLOCKED_2)).toBeInTheDocument()
    typeAccount(dialog, 'ACC-BOT')
    expect(button(dialog, RESTORE_4)).toBeDisabled()
    fireEvent.click(button(dialog, RESTORE_4))
    expect(restorePosts()).toHaveLength(0)
  })

  const answer = (status: number, body: unknown) => () => Promise.resolve(jsonResponse(body, status))
  const lost = () => Promise.reject(new Error('offline'))

  it.each([
    [
      '409 test_driver_assigned',
      answer(409, { error: 'test_driver_assigned', withTestDriver: 1 }),
      '1 of them has a test driver assigned. Change the driver first.',
    ],
    ['409 still_test', answer(409, { error: 'still_test' }), STILL_TEST],
    ['422 account_number_mismatch', answer(422, { error: 'account_number_mismatch' }), ACCOUNT_MISMATCH],
    ['422', answer(422, { error: 'service_record' }), SERVICE_RECORD_TEXT],
    ['404', answer(404, { error: 'Partner not found' }), SWITCH_ERROR],
    ['a thrown request', lost, SWITCH_UNKNOWN],
    ['a 500', answer(500, { error: 'DB update failed' }), SWITCH_UNKNOWN],
    ['a 504 without JSON', () => Promise.resolve(new Response('gateway', { status: 504 })), SWITCH_UNKNOWN],
    ['a 200 without the status', answer(200, {}), SWITCH_UNKNOWN],
  ])('a restore answered with %s keeps the step open and says what is known', async (_name, post, text) => {
    const dialog = await switchedOff()
    fetchMock.mockImplementationOnce(post)
    typeAccount(dialog, 'ACC-BOT')
    fireEvent.click(button(dialog, RESTORE_4))

    expect((await within(dialog).findByRole('alert')).textContent).toBe(text)
    expect(within(dialog).getByText(HEADING_4)).toBeInTheDocument()
    expect(button(dialog, LEAVE)).not.toBeDisabled()
    expect(screen.queryByText(/restored to real/)).toBeNull()
    expect(fetchMock).toHaveBeenCalledTimes(4) // no state read and no second restore
  })

  it('stays disabled after the answer that a test driver is assigned', async () => {
    const dialog = await switchedOff()
    fetchMock.mockResolvedValueOnce(jsonResponse({ error: 'test_driver_assigned', withTestDriver: 2 }, 409))
    typeAccount(dialog, 'ACC-BOT')
    fireEvent.click(button(dialog, RESTORE_4))
    await within(dialog).findByText(BLOCKED_2)
    expect(button(dialog, RESTORE_4)).toBeDisabled()
  })

  it('offers a partner that is off a text control under its switch, and reads the counts first', async () => {
    await renderLoaded([bot])
    let resolve: (r: Response) => void = () => {}
    fetchMock.mockReturnValueOnce(new Promise<Response>((r) => (resolve = r)))
    const dialog = openEdit()
    const control = button(dialog, CONTROL)
    expect(control.type).toBe('button')
    expect(control.style.minHeight).toBe('44px')
    expect(testSwitch(dialog).compareDocumentPosition(control) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    fireEvent.click(control)

    expect(within(dialog).getByText(COUNTING)).toBeInTheDocument()
    expect(button(dialog, LEAVE)).toHaveFocus()
    expect(within(dialog).queryByRole('button', { name: /Also restore/ })).toBeNull()
    expect(within(dialog).queryByLabelText(FIELD)).toBeNull()

    await act(async () => resolve(jsonResponse(restorable())))
    expect(within(dialog).getByText(HEADING_4)).toBeInTheDocument()
    expect(within(dialog).getByText(WARNING_4)).toBeInTheDocument()
    expect(within(dialog).getByText(RESTORE_BODY)).toBeInTheDocument()
    expect(within(dialog).queryByText(/will count as real/)).toBeNull()
    fireEvent.click(button(dialog, LEAVE))
    expect(testSwitch(dialog)).toHaveFocus()
    expect(restorePosts()).toHaveLength(0)
  })

  it('restores from a partner that is off, with the singular forms', async () => {
    const dialog = await fromOffPartner(restorable({ reservationsToRestore: 1 }))
    expect(within(dialog).getByText('1 reservation of this partner is still marked TEST.')).toBeInTheDocument()
    expect(
      within(dialog).getByText(
        'If you restore it, this 1 reservation will count in revenue statistics, appear in the office calendar and take real drivers again.',
      ),
    ).toBeInTheDocument()
    fetchMock.mockResolvedValueOnce(jsonResponse({ status: 'restored', restored: 1 }))
    typeAccount(dialog, 'ACC-BOT')
    fireEvent.click(button(dialog, 'Also restore its 1 reservation to real'))
    expect(await screen.findByText('1 reservation of Robot Co restored to real.')).toBeInTheDocument()
    expect(restorePosts()).toHaveLength(1)
  })

  it('says so when there is nothing to restore, with only the back button', async () => {
    const dialog = await fromOffPartner(restorable({ reservationsToRestore: 0 }))
    expect(within(dialog).getByText(NOTHING)).toBeInTheDocument()
    expect(within(dialog).queryByLabelText(FIELD)).toBeNull()
    expect(within(dialog).queryByRole('button', { name: /restore/i })).toBeNull()
    fireEvent.click(button(dialog, 'Keep as it is'))
    expect(testSwitch(dialog)).toHaveFocus()
  })

  it('shows the count error when the counts cannot be read', async () => {
    await renderLoaded([bot])
    fetchMock.mockRejectedValueOnce(new Error('offline'))
    const dialog = openEdit()
    fireEvent.click(button(dialog, CONTROL))
    expect((await within(dialog).findByRole('alert')).textContent).toBe(COUNT_ERROR)
    expect(within(dialog).queryByRole('button', { name: /Also restore/ })).toBeNull()
  })

  it('has no such control for a partner that is on, the service record or the add form', async () => {
    await renderLoaded([flagged, partner({ id: 'svc', account_number: null, name: 'GNet - no account' })])
    expect(within(openEdit()).queryByRole('button', { name: CONTROL })).toBeNull()
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }))
    expect(within(openEdit('GNet - no account')).queryByRole('button', { name: CONTROL })).toBeNull()
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }))
    expect(within(openAdd()).queryByRole('button', { name: CONTROL })).toBeNull()
  })

  it('is never sent by the switch confirm or by Save changes', async () => {
    const dialog = await switchedOff()
    fireEvent.click(button(dialog, LEAVE))
    fetchMock.mockResolvedValueOnce(jsonResponse({ partner: bot }))
    fireEvent.click(button(dialog, 'Save changes'))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(restorePosts()).toHaveLength(0)
    expect(fetchMock.mock.calls[3][1].method).toBe('PATCH')
    expect(Object.keys(JSON.parse(fetchMock.mock.calls[3][1].body))).not.toContain('restore')
  })
})

describe('Test sender sentences (plural forms)', () => {
  it('counts the reservations to mark', () => {
    expect(reservationCountLine(0, 0)).toBe('This partner has no reservations yet.')
    expect(reservationCountLine(1, 1)).toBe('1 existing reservation of this partner will be marked TEST.')
    expect(reservationCountLine(9, 7)).toBe('7 existing reservations of this partner will be marked TEST.')
    // Repair path: reservations exist but all of them are marked already.
    expect(reservationCountLine(2, 0)).toBe('0 existing reservations of this partner will be marked TEST.')
  })

  it('counts the marked, the staying and the affected ones', () => {
    expect([0, 1, 4].map(alreadyMarkedLine)).toEqual([null, '1 is already marked TEST.', '4 are already marked TEST.'])
    expect([0, 1, 4].map(staysTestLine)).toEqual([
      null,
      '1 reservation already marked TEST stays TEST.',
      '4 reservations already marked TEST stay TEST.',
    ])
    expect([0, 1, 4].map(realDriverHeading)).toEqual([
      null,
      '1 of these reservations has a driver who is not a test driver:',
      '4 of these reservations have a driver who is not a test driver:',
    ])
  })

  it('words the restore question and its result', () => {
    expect(restoreHeading(1)).toBe('1 reservation of this partner is still marked TEST.')
    expect(restoreHeading(4)).toBe(HEADING_4)
    expect(restoreWarning(4)).toBe(WARNING_4)
    expect(restoreButtonLabel(1)).toBe('Also restore its 1 reservation to real')
    expect(restoreButtonLabel(4)).toBe(RESTORE_4)
    expect(restoreBlockedLine(2)).toBe(BLOCKED_2)
    expect(restoreAnnouncement('Robot Co', 1)).toBe('1 reservation of Robot Co restored to real.')
    expect(restoreAnnouncement('Robot Co', 4)).toBe('4 reservations of Robot Co restored to real.')
  })

  it('announces the result', () => {
    expect(testSenderAnnouncement('Robot Co', true, 0)).toBe('Robot Co is now a test sender.')
    expect(testSenderAnnouncement('Robot Co', true, 1)).toBe('Robot Co is now a test sender. 1 reservation marked TEST.')
    expect(testSenderAnnouncement('Robot Co', true, 2)).toBe('Robot Co is now a test sender. 2 reservations marked TEST.')
    expect(testSenderAnnouncement('Robot Co', false, 0)).toBe('Robot Co is no longer a test sender.')
    // A switch that marked nothing gives the number of TEST reservations of the partner, when there are some.
    expect(testSenderAnnouncement('Robot Co', true, 0, 27)).toBe(
      'Robot Co is now a test sender. 27 reservations of this partner are marked TEST.',
    )
    expect(testSenderAnnouncement('Robot Co', true, 0, 1)).toBe(
      'Robot Co is now a test sender. 1 reservation of this partner is marked TEST.',
    )
    expect(testSenderAnnouncement('Robot Co', true, 0, 0)).toBe('Robot Co is now a test sender.')
    expect(testSenderAnnouncement('Robot Co', true, 2, 27)).toBe(
      'Robot Co is now a test sender. 2 reservations marked TEST.',
    )
    expect(testSenderAnnouncement('Robot Co', false, 0, 27)).toBe('Robot Co is no longer a test sender.')
  })
})
