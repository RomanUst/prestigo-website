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
import { validatePartnerFields } from '@/components/admin/gnet/GnetPartnerForm'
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
