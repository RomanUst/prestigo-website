'use client'

import React, { useEffect, useRef, useState } from 'react'
import { inputBaseStyle, labelStyle, errorStyle, focusRingHandlers } from '@/components/admin/adminFieldStyles'
import { NO_CRLF, PARTNER_LIMITS, type GnetPartnerRow, type GnetPartnerTestPreview } from '@/lib/gnet-admin-schemas'
import { TEST_SENDER_LABEL } from '@/lib/gnet-test-flag'
import { BOOKING_STATUS_LABELS, TERMINAL_BOOKING_STATUSES, isBookingStatus } from '@/lib/booking-status'

// Phase 95-09 (MAP-02, D-05): add / edit form for a GNet partner, rendered inside <Modal> by GnetPartnersPanel.
// Client-side validation is UX only (T-95-29): the server schemas of plan 95-04 stay authoritative.
// Admin copy is English literals; no colour literals (admin-no-hardcoded-colors guard).
//
// Phase 100 plan 16 (D-03): the Test sender switch of the edit form. It never flips by itself and is not part of
// Save changes: a press shows a confirm step inside the same modal, which reads the counts first and then sends one
// request to the partner's own test route. References and dates are React text only (T-100-75).
//
// Phase 100 plan 40 (WR-02): switching off un-marks nothing (D-03), so the same step then asks whether the TEST
// reservations stay TEST or go back to real. A partner that is off opens the same question from a control under its
// switch. The restore button needs the typed account number, and what was typed is sent: the route checks it again.

const PARTNERS_API = '/api/admin/gnet/partners'

const SAVE_ERROR = 'Could not save the partner. Check your connection and try again.'
const DUPLICATE_ERROR = 'A partner with this account number already exists.'
const ACCOUNT_HELPER_ADD =
  'Exactly as GNet sends it in account.accountNumber. The next reservation with this number lands on this partner.'
const ACCOUNT_HELPER_EDIT = 'The account number cannot be changed after the partner is created.'

const TEST_HELPER_OFF =
  "Turn on for GNet's robot or another test account. Its reservations are marked TEST and stay out of statistics, the office calendar and real drivers' notices."
const TEST_HELPER_ON =
  'On. New reservations from this partner arrive marked TEST. Turning it off affects only new reservations; restoring the marked ones to real is a separate step.'
const TEST_SERVICE_RECORD = 'The service record cannot be a test sender.'
const COUNTING = 'Counting the reservations of this partner...'
const COUNT_ERROR = 'Could not count the reservations. Go back and try again.'
// Said only when it is proven: the server refused, or the state read after a failure shows the old state.
const SWITCH_ERROR = 'Could not change the test sender setting. Nothing was changed. Try again.'
const SWITCH_UNKNOWN = 'Could not confirm the change. Close this window and check the partner before trying again.'
const TURN_ON_LINES = [
  'New reservations from this partner arrive marked TEST.',
  'TEST reservations stay out of statistics. Their events are removed from the office calendar.',
  'Only a driver marked Test driver can be assigned to them.',
  'GNet still receives every answer and every status as usual.',
  'Turning the switch off later affects only new reservations. Restoring the marked ones to real is a separate step.',
]
const TURN_OFF_LINE = 'New reservations from this partner will count as real: statistics, office calendar and real drivers.'
const UNDER_LIST =
  'These drivers stay assigned and get no more notices about these trips. Change each of them to a test driver.'
// The list is not filtered by status, so it can hold finished trips: the advice above is not for them.
const FINISHED_NOTE = 'Completed, cancelled and no-show trips need no change.'
// The preview lists at most 200 of them; the heading gives the full number.
const CUT_LIST = 'The first 200 are listed.'
const RESTORE_CONTROL = 'Restore TEST reservations to real...'
const RESTORE_BODY =
  'Restore them only if this partner was marked as a test sender by mistake. If this is the certification test sender, leave them TEST. Switching the sender on again marks them TEST again.'
const RESTORE_FIELD_ID = 'gnet-partner-restore-confirm'
const RESTORE_FIELD_LABEL = 'Type the account number to restore'
const LEAVE_TEST = 'Leave them TEST'
const NOTHING_TO_RESTORE = 'This partner has no reservations marked TEST.'
const STILL_TEST = 'This partner is a test sender again. Turn the switch off first.'
const ACCOUNT_MISMATCH = 'The account number does not match this partner. Nothing was restored.'

/** How many reservations turning the switch on will mark. */
export function reservationCountLine(total: number, toMark: number): string {
  if (total === 0) return 'This partner has no reservations yet.'
  if (toMark === 1) return '1 existing reservation of this partner will be marked TEST.'
  return `${toMark} existing reservations of this partner will be marked TEST.`
}

export function alreadyMarkedLine(count: number): string | null {
  if (count <= 0) return null
  return count === 1 ? '1 is already marked TEST.' : `${count} are already marked TEST.`
}

export function staysTestLine(count: number): string | null {
  if (count <= 0) return null
  return count === 1
    ? '1 reservation already marked TEST stays TEST.'
    : `${count} reservations already marked TEST stay TEST.`
}

export function realDriverHeading(count: number): string | null {
  if (count <= 0) return null
  return count === 1
    ? '1 of these reservations has a driver who is not a test driver:'
    : `${count} of these reservations have a driver who is not a test driver:`
}

/** The sentence announced by the panel once the server has answered. `testTotal`: TEST reservations of the partner. */
export function testSenderAnnouncement(name: string, isTest: boolean, marked: number, testTotal = 0): string {
  if (!isTest) return `${name} is no longer a test sender.`
  const base = `${name} is now a test sender.`
  if (marked > 0) return `${base} ${marked === 1 ? '1 reservation' : `${marked} reservations`} marked TEST.`
  // Nothing marked by this switch does not mean that nothing is TEST (SIN-09).
  if (testTotal <= 0) return base
  return testTotal === 1
    ? `${base} 1 reservation of this partner is marked TEST.`
    : `${base} ${testTotal} reservations of this partner are marked TEST.`
}

export function restoreHeading(count: number): string {
  return count === 1
    ? '1 reservation of this partner is still marked TEST.'
    : `${count} reservations of this partner are still marked TEST.`
}

export function restoreWarning(count: number): string {
  const subject = count === 1 ? 'it, this 1 reservation' : `them, these ${count} reservations`
  return `If you restore ${subject} will count in revenue statistics, appear in the office calendar and take real drivers again.`
}

export function restoreButtonLabel(count: number): string {
  return `Also restore its ${count === 1 ? '1 reservation' : `${count} reservations`} to real`
}

export function restoreBlockedLine(count: number): string {
  return `${count === 1 ? '1 of them has' : `${count} of them have`} a test driver assigned. Change the driver first.`
}

/** The sentence announced by the panel once reservations were restored. */
export function restoreAnnouncement(name: string, restored: number): string {
  return `${restored === 1 ? '1 reservation' : `${restored} reservations`} of ${name} restored to real.`
}

/** 'on' and 'off' confirm the switch; 'restore' opens the restore question of a partner that is off. */
type TestStep = 'on' | 'off' | 'restore'

/** The read-only preview answer of one partner, or null when it cannot be read. */
async function readPreview(partnerId: string): Promise<Partial<GnetPartnerTestPreview> | null> {
  try {
    const res = await fetch(`${PARTNERS_API}/${partnerId}/test`)
    if (!res.ok) return null
    return (await res.json()) as Partial<GnetPartnerTestPreview>
  } catch {
    return null
  }
}

/** The preview the step works with; null without the two counts, because then there is nothing to confirm. */
function toPreview(json: Partial<GnetPartnerTestPreview> | null): GnetPartnerTestPreview | null {
  if (typeof json?.reservationsTotal !== 'number' || typeof json.reservationsToMark !== 'number') return null
  return {
    isServiceRecord: json.isServiceRecord === true,
    isTest: json.isTest === true,
    reservationsTotal: json.reservationsTotal,
    reservationsToMark: json.reservationsToMark,
    withRealDriverCount: typeof json.withRealDriverCount === 'number' ? json.withRealDriverCount : 0,
    withRealDriver: Array.isArray(json.withRealDriver) ? json.withRealDriver : [],
    reservationsToRestore: typeof json.reservationsToRestore === 'number' ? json.reservationsToRestore : 0,
    withTestDriverCount: typeof json.withTestDriverCount === 'number' ? json.withTestDriverCount : 0,
  }
}

export type PartnerFormMode = 'add' | 'edit'

export interface PartnerFormValues {
  accountNumber: string
  name: string
  contactName: string
  contactEmail: string
  contactPhone: string
  note: string
}

export type PartnerFormErrors = Partial<Record<keyof PartnerFormValues, string>>

// Same shape check as DriverForm; the server's zod .email() is the real gate.
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

function lineProblem(value: string, max: number): boolean {
  return value.length > max || !NO_CRLF.test(value)
}

/** Mirrors the server limits (PARTNER_LIMITS, NO_CRLF). The account number is a lookup key: not checked in edit mode. */
export function validatePartnerFields(values: PartnerFormValues, mode: PartnerFormMode): PartnerFormErrors {
  const errors: PartnerFormErrors = {}
  const account = values.accountNumber.trim()
  const name = values.name.trim()
  const contactName = values.contactName.trim()
  const email = values.contactEmail.trim()
  const phone = values.contactPhone.trim()
  const note = values.note.trim()

  if (mode === 'add') {
    if (!account) errors.accountNumber = 'Account number is required.'
    else if (lineProblem(account, PARTNER_LIMITS.accountNumber)) {
      errors.accountNumber = `Use up to ${PARTNER_LIMITS.accountNumber} characters on one line.`
    }
  }
  if (!name) errors.name = 'Name is required.'
  else if (lineProblem(name, PARTNER_LIMITS.name)) errors.name = `Use up to ${PARTNER_LIMITS.name} characters on one line.`
  if (contactName && lineProblem(contactName, PARTNER_LIMITS.contactName)) {
    errors.contactName = `Use up to ${PARTNER_LIMITS.contactName} characters on one line.`
  }
  if (email && (!EMAIL_RE.test(email) || lineProblem(email, PARTNER_LIMITS.contactEmail))) {
    errors.contactEmail = 'Enter a valid email address.'
  }
  if (phone && lineProblem(phone, PARTNER_LIMITS.contactPhone)) {
    errors.contactPhone = `Use up to ${PARTNER_LIMITS.contactPhone} characters on one line.`
  }
  if (note.length > PARTNER_LIMITS.note) errors.note = `Use up to ${PARTNER_LIMITS.note} characters.`
  return errors
}

interface GnetPartnerFormProps {
  /** Present in edit mode, absent when adding. */
  partner?: GnetPartnerRow | null
  onSaved: (partner: GnetPartnerRow) => void
  onClose: () => void
  /** The modal title of the confirm step, or null when the form is back. The modal belongs to the panel. */
  onStepTitle: (title: string | null) => void
  /** True while the switch request runs: the panel must not close the modal. */
  onTestPending: (pending: boolean) => void
  /** The server has set the flag; `marked` reservations became TEST, `testTotal` of the partner's are TEST now. */
  onTestChanged: (partner: GnetPartnerRow, isTest: boolean, marked: number, testTotal: number) => void
  /** A change could not be confirmed: what the list shows may be wrong. */
  onTestUnconfirmed: () => void
  /** The server has made `restored` reservations of the sender real again. */
  onTestRestored: (partner: GnetPartnerRow, restored: number) => void
}

export default function GnetPartnerForm({
  partner,
  onSaved,
  onClose,
  onStepTitle,
  onTestPending,
  onTestChanged,
  onTestUnconfirmed,
  onTestRestored,
}: GnetPartnerFormProps) {
  const mode: PartnerFormMode = partner ? 'edit' : 'add'
  const [values, setValues] = useState<PartnerFormValues>({
    accountNumber: partner ? (partner.account_number ?? '-') : '',
    name: partner?.name ?? '',
    contactName: partner?.contact_name ?? '',
    contactEmail: partner?.contact_email ?? '',
    contactPhone: partner?.contact_phone ?? '',
    note: partner?.note ?? '',
  })
  // Validation copy appears only after a submit attempt.
  const [errors, setErrors] = useState<PartnerFormErrors>({})
  const [duplicate, setDuplicate] = useState(false)
  const [saveError, setSaveError] = useState(false)
  const [saving, setSaving] = useState(false)
  const submittingRef = useRef(false)
  const accountRef = useRef<HTMLInputElement>(null)
  const nameRef = useRef<HTMLInputElement>(null)
  // The stored flag, as last confirmed by the server.
  const [isTest, setIsTest] = useState(partner?.is_test === true)
  // Non-null while the step is shown; the value says what it was opened for.
  const [step, setStep] = useState<TestStep | null>(null)
  const switchRef = useRef<HTMLInputElement>(null)
  const backToSwitchRef = useRef(false)

  useEffect(() => {
    // The first editable field: the account number when adding, the name when editing.
    ;(mode === 'add' ? accountRef : nameRef).current?.focus()
  }, [mode])

  useEffect(() => {
    // Coming back from the confirm step, focus returns to the control that opened it.
    if (step !== null || !backToSwitchRef.current) return
    backToSwitchRef.current = false
    switchRef.current?.focus()
  }, [step])

  function openTestStep() {
    if (!partner) return
    const turnOn = !isTest
    setStep(turnOn ? 'on' : 'off')
    onStepTitle(
      turnOn ? `Mark ${partner.name} as test sender?` : `Stop marking ${partner.name} as test sender?`,
    )
  }

  function leaveTestStep() {
    backToSwitchRef.current = true
    setStep(null)
    onStepTitle(null)
  }

  function set<K extends keyof PartnerFormValues>(key: K, value: PartnerFormValues[K]) {
    setValues((prev) => ({ ...prev, [key]: value }))
    if (key === 'accountNumber') setDuplicate(false)
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (submittingRef.current) return
    setSaveError(false)
    setDuplicate(false)

    const found = validatePartnerFields(values, mode)
    setErrors(found)
    if (Object.keys(found).length > 0) return

    submittingRef.current = true
    setSaving(true)
    try {
      const trimmed = {
        name: values.name.trim(),
        contact_name: values.contactName.trim(),
        contact_email: values.contactEmail.trim(),
        contact_phone: values.contactPhone.trim(),
        note: values.note.trim(),
      }
      let res: Response
      if (partner) {
        // Edit: empty optional fields clear the stored value (NULL).
        res = await fetch(`${PARTNERS_API}/${partner.id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: trimmed.name,
            contact_name: trimmed.contact_name || null,
            contact_email: trimmed.contact_email || null,
            contact_phone: trimmed.contact_phone || null,
            note: trimmed.note || null,
          }),
        })
      } else {
        const body: Record<string, string> = { account_number: values.accountNumber.trim(), name: trimmed.name }
        if (trimmed.contact_name) body.contact_name = trimmed.contact_name
        if (trimmed.contact_email) body.contact_email = trimmed.contact_email
        if (trimmed.contact_phone) body.contact_phone = trimmed.contact_phone
        if (trimmed.note) body.note = trimmed.note
        res = await fetch(PARTNERS_API, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        })
      }

      if (res.status === 409) {
        setDuplicate(true)
        return
      }
      if (!res.ok) {
        setSaveError(true)
        return
      }
      const json = (await res.json()) as { partner?: GnetPartnerRow }
      if (!json.partner) {
        setSaveError(true)
        return
      }
      onSaved(json.partner)
      onClose()
    } catch {
      setSaveError(true)
    } finally {
      submittingRef.current = false
      setSaving(false)
    }
  }

  const accountError = duplicate ? DUPLICATE_ERROR : errors.accountNumber
  const accountHelper = mode === 'add' ? ACCOUNT_HELPER_ADD : ACCOUNT_HELPER_EDIT

  // The step replaces the form inside the same modal. The typed values live in this component's state, so they are
  // still there when the form comes back.
  if (partner && step !== null) {
    return (
      <TestSenderStep
        partnerId={partner.id}
        accountNumber={partner.account_number ?? ''}
        mode={step}
        onBack={leaveTestStep}
        onPending={onTestPending}
        onUnconfirmed={onTestUnconfirmed}
        onSwitched={(marked, testTotal) => {
          setIsTest(step === 'on')
          onTestChanged(partner, step === 'on', marked, testTotal)
        }}
        // The switch is done: the title of its confirm step would be wrong over the restore question.
        onAsk={() => onStepTitle(null)}
        onRestored={(restored) => onTestRestored(partner, restored)}
      />
    )
  }

  return (
    <form onSubmit={handleSubmit} noValidate>
      <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
        <div>
          <label htmlFor="gnet-partner-account" style={labelStyle}>
            Account number
          </label>
          <input
            ref={accountRef}
            id="gnet-partner-account"
            type="text"
            value={values.accountNumber}
            onChange={(e) => set('accountNumber', e.target.value)}
            maxLength={PARTNER_LIMITS.accountNumber}
            readOnly={mode === 'edit'}
            aria-readonly={mode === 'edit' ? true : undefined}
            aria-invalid={accountError ? true : undefined}
            aria-describedby={
              accountError ? 'gnet-partner-account-error gnet-partner-account-help' : 'gnet-partner-account-help'
            }
            autoComplete="off"
            style={{
              ...inputBaseStyle,
              fontWeight: 400,
              fontFamily: 'monospace',
              ...(mode === 'edit' ? { backgroundColor: 'var(--admin-hover)' } : null),
            }}
            {...focusRingHandlers}
          />
          <div id="gnet-partner-account-help" style={helperStyle}>
            {accountHelper}
          </div>
          {accountError && (
            <div id="gnet-partner-account-error" style={errorStyle}>
              {accountError}
            </div>
          )}
        </div>

        <TextField
          id="gnet-partner-name"
          label="Name"
          value={values.name}
          onChange={(v) => set('name', v)}
          max={PARTNER_LIMITS.name}
          error={errors.name}
          inputRef={nameRef}
        />
        <TextField
          id="gnet-partner-contact-name"
          label="Contact name"
          value={values.contactName}
          onChange={(v) => set('contactName', v)}
          max={PARTNER_LIMITS.contactName}
          error={errors.contactName}
        />
        <TextField
          id="gnet-partner-contact-email"
          label="Contact email"
          type="email"
          value={values.contactEmail}
          onChange={(v) => set('contactEmail', v)}
          max={PARTNER_LIMITS.contactEmail}
          error={errors.contactEmail}
        />
        <TextField
          id="gnet-partner-contact-phone"
          label="Contact phone"
          type="tel"
          value={values.contactPhone}
          onChange={(v) => set('contactPhone', v)}
          max={PARTNER_LIMITS.contactPhone}
          error={errors.contactPhone}
        />

        <div>
          <label htmlFor="gnet-partner-note" style={labelStyle}>
            Note
          </label>
          <textarea
            id="gnet-partner-note"
            rows={3}
            value={values.note}
            onChange={(e) => set('note', e.target.value)}
            maxLength={PARTNER_LIMITS.note}
            aria-invalid={errors.note ? true : undefined}
            aria-describedby={errors.note ? 'gnet-partner-note-error' : undefined}
            style={{ ...inputBaseStyle, fontWeight: 400, resize: 'vertical', fontFamily: 'var(--font-montserrat)' }}
            onFocus={(e) => {
              e.currentTarget.style.outline = '2px solid var(--admin-focus)'
              e.currentTarget.style.outlineOffset = '2px'
            }}
            onBlur={(e) => {
              e.currentTarget.style.outline = 'none'
            }}
          />
          {errors.note && (
            <div id="gnet-partner-note-error" style={errorStyle}>
              {errors.note}
            </div>
          )}
        </div>

        {/* Test sender (S6): edit form only. The service record can never be one. */}
        {partner &&
          (partner.account_number === null ? (
            <p style={{ ...helperStyle, margin: 0 }}>{TEST_SERVICE_RECORD}</p>
          ) : (
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minHeight: '44px' }}>
                <input
                  ref={switchRef}
                  id="gnet-partner-is-test"
                  type="checkbox"
                  role="switch"
                  aria-checked={isTest}
                  checked={isTest}
                  onChange={openTestStep}
                  disabled={saving}
                  aria-describedby="gnet-partner-is-test-help"
                  style={{ accentColor: 'var(--admin-accent)', cursor: 'pointer' }}
                />
                <label htmlFor="gnet-partner-is-test" style={switchLabelStyle}>
                  {TEST_SENDER_LABEL}
                </label>
              </div>
              <div id="gnet-partner-is-test-help" style={helperStyle}>
                {isTest ? TEST_HELPER_ON : TEST_HELPER_OFF}
              </div>
              {!isTest && (
                <button type="button" onClick={() => setStep('restore')} disabled={saving} style={textButton}>
                  {RESTORE_CONTROL}
                </button>
              )}
            </div>
          ))}

        {saveError && (
          <div role="alert" style={{ ...errorStyle, marginTop: 0 }}>
            {SAVE_ERROR}
          </div>
        )}
      </div>

      {/* The action row is the form's last child: the sticky rule in admin-theme.css keeps it visible. */}
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', paddingTop: '16px' }}>
        <button type="button" onClick={onClose} style={secondaryButton}>
          Cancel
        </button>
        <button
          type="submit"
          disabled={saving}
          style={{ ...primaryButton, opacity: saving ? 0.6 : 1, cursor: saving ? 'default' : 'pointer' }}
        >
          {saving ? 'Saving...' : mode === 'add' ? 'Add partner' : 'Save changes'}
        </button>
      </div>
    </form>
  )
}

/**
 * The confirm step (D-03). It reads the counts first; the confirm button stays disabled until they are in (T11).
 * The server does the whole switch in one call. After a lost answer or a server failure the state is read once, and
 * the step shows success, a proven "Nothing was changed", or "Could not confirm" (UWR-04).
 * After a switch OFF, and when opened in 'restore' mode, it asks the restore question (WR-02).
 */
function TestSenderStep({
  partnerId,
  accountNumber,
  mode,
  onBack,
  onPending,
  onUnconfirmed,
  onSwitched,
  onAsk,
  onRestored,
}: {
  partnerId: string
  accountNumber: string
  mode: TestStep
  onBack: () => void
  onPending: (pending: boolean) => void
  onUnconfirmed: () => void
  onSwitched: (marked: number, testTotal: number) => void
  /** The step stays open after a switch OFF, now as the restore question. */
  onAsk: () => void
  onRestored: (restored: number) => void
}) {
  const turnOn = mode === 'on'
  // True while the restore question is shown.
  const [asking, setAsking] = useState(mode === 'restore')
  const [typed, setTyped] = useState('')
  // How many have a test driver, when the restore answer said so; the preview's number otherwise.
  const [refusedWithTestDriver, setRefusedWithTestDriver] = useState<number | null>(null)
  const [preview, setPreview] = useState<GnetPartnerTestPreview | null>(null)
  const [countError, setCountError] = useState(false)
  const [pending, setPending] = useState(false)
  const [switchError, setSwitchError] = useState<string | null>(null)
  // A second click before React re-renders must not send a second request (T-100-73).
  const inFlight = useRef(false)
  const safeRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    // Default focus on the safe choice: on opening, and again when the restore question replaces the confirm.
    safeRef.current?.focus()
  }, [asking])

  useEffect(() => {
    let cancelled = false
    void readPreview(partnerId).then((json) => {
      if (cancelled) return
      const counts = toPreview(json)
      if (counts) setPreview(counts)
      else setCountError(true)
    })
    return () => {
      cancelled = true
    }
  }, [partnerId])

  /** The switch happened. After OFF the step stays open while some reservations are still TEST (D-03, WR-02). */
  function finishSwitch(marked: number, testTotal: number, counts: GnetPartnerTestPreview) {
    onSwitched(marked, testTotal)
    if (turnOn || counts.reservationsToRestore <= 0) {
      onBack()
      return
    }
    setPreview(counts)
    setAsking(true)
    onAsk()
  }

  /** The write may have happened: read the state once before saying anything about it. */
  async function settleUnknownSwitch(before: GnetPartnerTestPreview) {
    const json = await readPreview(partnerId)
    const state = json?.isTest
    if (state === turnOn) {
      // How many reservations this request marked is not known; the state read tells how many are TEST.
      const now = toPreview(json)
      finishSwitch(0, now ? now.reservationsTotal - now.reservationsToMark : 0, now ?? before)
    } else if (typeof state === 'boolean') {
      setSwitchError(SWITCH_ERROR)
    } else {
      setSwitchError(SWITCH_UNKNOWN)
      onUnconfirmed()
    }
  }

  async function confirm() {
    if (!preview || inFlight.current) return
    inFlight.current = true
    setPending(true)
    onPending(true)
    setSwitchError(null)
    try {
      // null: the request threw, so whether it reached the server is not known.
      const res = await fetch(`${PARTNERS_API}/${partnerId}/test`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ is_test: turnOn }),
      }).catch(() => null)
      if (!res || res.status >= 500) {
        await settleUnknownSwitch(preview)
        return
      }
      const json = (await res.json().catch(() => ({}))) as { marked?: unknown; testTotal?: unknown; error?: unknown }
      if (!res.ok) {
        setSwitchError(res.status === 422 && json.error === 'service_record' ? TEST_SERVICE_RECORD : SWITCH_ERROR)
        return
      }
      const marked = typeof json.marked === 'number' ? json.marked : 0
      finishSwitch(marked, typeof json.testTotal === 'number' ? json.testTotal : 0, preview)
    } finally {
      inFlight.current = false
      setPending(false)
      onPending(false)
    }
  }

  const toRestore = preview?.reservationsToRestore ?? 0
  const withTestDriver = refusedWithTestDriver ?? preview?.withTestDriverCount ?? 0
  // The screen's own guard; the route compares the sent value with the stored number again.
  const typedMatches = accountNumber !== '' && typed.trim() === accountNumber
  const restoreDisabled = pending || toRestore <= 0 || withTestDriver > 0 || !typedMatches

  async function restore() {
    if (restoreDisabled || inFlight.current) return
    inFlight.current = true
    setPending(true)
    onPending(true)
    setSwitchError(null)
    try {
      const res = await fetch(`${PARTNERS_API}/${partnerId}/test`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ restore: true, accountNumber: typed }),
      }).catch(() => null)
      const json = (res ? await res.json().catch(() => null) : null) as {
        status?: unknown
        restored?: unknown
        error?: unknown
        withTestDriver?: unknown
      } | null

      if (res?.ok && json?.status === 'restored' && typeof json.restored === 'number') {
        onRestored(json.restored)
        onBack()
        return
      }
      // Anything that is not a refusal (4xx) may have written: claim nothing.
      if (!res || res.status < 400 || res.status >= 500) {
        setSwitchError(SWITCH_UNKNOWN)
        onUnconfirmed()
        return
      }
      if (json?.error === 'test_driver_assigned' && typeof json.withTestDriver === 'number') {
        setRefusedWithTestDriver(json.withTestDriver)
      } else if (json?.error === 'account_number_mismatch') {
        setSwitchError(ACCOUNT_MISMATCH)
      } else if (json?.error === 'still_test') {
        setSwitchError(STILL_TEST)
        // Someone switched it on since the list was read.
        onUnconfirmed()
      } else {
        setSwitchError(json?.error === 'service_record' ? TEST_SERVICE_RECORD : SWITCH_ERROR)
      }
    } finally {
      inFlight.current = false
      setPending(false)
      onPending(false)
    }
  }

  const alreadyMarked = preview ? preview.reservationsTotal - preview.reservationsToMark : 0
  const realHeading = preview && turnOn && !asking ? realDriverHeading(preview.withRealDriverCount) : null
  const hasFinishedTrip = (preview?.withRealDriver ?? []).some(
    (t) => isBookingStatus(t.status) && TERMINAL_BOOKING_STATUSES.has(t.status),
  )
  const confirmDisabled = preview === null || pending
  const confirmLabel = turnOn
    ? pending
      ? 'Marking...'
      : 'Mark as test sender'
    : pending
      ? 'Saving...'
      : 'Stop marking as test'
  // The restore question keeps them TEST by default; with nothing to restore there is nothing to leave.
  let safeLabel = turnOn ? 'Keep as it is' : 'Keep as test sender'
  if (asking) safeLabel = preview && toRestore <= 0 ? 'Keep as it is' : LEAVE_TEST

  return (
    // A form only for the sticky action row of the modal; nothing is ever submitted through it.
    <form noValidate onSubmit={(e) => e.preventDefault()}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
        {preview === null && !countError && <p style={paragraph}>{COUNTING}</p>}

        {countError && (
          <div role="alert" style={{ ...errorStyle, marginTop: 0, fontSize: 'var(--admin-fs-body)' }}>
            {COUNT_ERROR}
          </div>
        )}

        {preview && turnOn && !asking && (
          <>
            <p style={paragraph}>{reservationCountLine(preview.reservationsTotal, preview.reservationsToMark)}</p>
            {alreadyMarked > 0 && <p style={paragraph}>{alreadyMarkedLine(alreadyMarked)}</p>}
            {TURN_ON_LINES.map((line) => (
              <p key={line} style={paragraph}>
                {line}
              </p>
            ))}
          </>
        )}

        {preview && !turnOn && !asking && (
          <>
            <p style={paragraph}>{TURN_OFF_LINE}</p>
            {alreadyMarked > 0 && <p style={paragraph}>{staysTestLine(alreadyMarked)}</p>}
          </>
        )}

        {preview && realHeading && (
          <>
            <p style={{ ...paragraph, fontWeight: 'var(--admin-fw-strong)' }}>{realHeading}</p>
            <div
              style={{
                maxHeight: '280px',
                overflow: 'auto',
                flexShrink: 0,
                border: '1px solid var(--admin-border)',
                borderRadius: 'var(--admin-radius-md)',
              }}
            >
              <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                <thead>
                  <tr>
                    {['Reference', 'Pickup', 'Status'].map((c) => (
                      <th key={c} scope="col" style={headCell}>
                        {c}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {preview.withRealDriver.map((t, i) => (
                    <tr key={`${t.reference}-${i}`} style={{ borderBottom: '1px solid var(--admin-border)' }}>
                      <td style={bodyCell}>{t.reference}</td>
                      <td style={{ ...bodyCell, fontVariantNumeric: 'tabular-nums' }}>{t.pickupDate}</td>
                      <td style={bodyCell}>
                        {isBookingStatus(t.status) ? BOOKING_STATUS_LABELS[t.status] : t.status}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {preview.withRealDriverCount > preview.withRealDriver.length && (
              <p style={{ ...paragraph, color: 'var(--admin-text-muted)' }}>{CUT_LIST}</p>
            )}
            <p style={paragraph}>{UNDER_LIST}</p>
            {hasFinishedTrip && <p style={{ ...paragraph, color: 'var(--admin-text-muted)' }}>{FINISHED_NOTE}</p>}
          </>
        )}

        {preview && asking && toRestore <= 0 && <p style={paragraph}>{NOTHING_TO_RESTORE}</p>}

        {preview && asking && toRestore > 0 && (
          <>
            <p style={{ ...paragraph, fontWeight: 'var(--admin-fw-strong)' }}>{restoreHeading(toRestore)}</p>
            <p style={paragraph}>{restoreWarning(toRestore)}</p>
            <p style={paragraph}>{RESTORE_BODY}</p>
            {withTestDriver > 0 && (
              <p role={refusedWithTestDriver === null ? undefined : 'alert'} style={blockedParagraph}>
                {restoreBlockedLine(withTestDriver)}
              </p>
            )}
            <p style={paragraph}>{`Account number of this partner: ${accountNumber}`}</p>
            <div>
              <label htmlFor={RESTORE_FIELD_ID} style={labelStyle}>
                {RESTORE_FIELD_LABEL}
              </label>
              <input
                id={RESTORE_FIELD_ID}
                type="text"
                value={typed}
                onChange={(e) => setTyped(e.target.value)}
                autoComplete="off"
                spellCheck={false}
                style={{ ...inputBaseStyle, minHeight: '44px', fontWeight: 400, fontFamily: 'monospace' }}
                {...focusRingHandlers}
              />
            </div>
          </>
        )}

        {switchError && (
          <div role="alert" style={{ ...errorStyle, marginTop: 0, fontSize: 'var(--admin-fs-body)' }}>
            {switchError}
          </div>
        )}
      </div>

      <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'flex-end', gap: '8px', paddingTop: '16px' }}>
        <button
          ref={safeRef}
          type="button"
          onClick={onBack}
          disabled={pending}
          style={{ ...secondaryButton, opacity: pending ? 0.6 : 1, cursor: pending ? 'default' : 'pointer' }}
        >
          {safeLabel}
        </button>
        {!asking && (
          <button
            key="switch"
            type="button"
            onClick={() => void confirm()}
            disabled={confirmDisabled}
            style={{
              ...(turnOn ? dangerButton : primaryButton),
              opacity: confirmDisabled ? 0.6 : 1,
              cursor: confirmDisabled ? 'default' : 'pointer',
            }}
          >
            {confirmLabel}
          </button>
        )}
        {/* Its own key: a second click on the confirm button must not land on this one. */}
        {asking && toRestore > 0 && (
          <button
            key="restore"
            type="button"
            onClick={() => void restore()}
            disabled={restoreDisabled}
            style={{
              ...dangerButton,
              opacity: restoreDisabled ? 0.6 : 1,
              cursor: restoreDisabled ? 'default' : 'pointer',
            }}
          >
            {pending ? 'Restoring...' : restoreButtonLabel(toRestore)}
          </button>
        )}
      </div>
    </form>
  )
}

function TextField({
  id,
  label,
  value,
  onChange,
  max,
  error,
  type = 'text',
  inputRef,
}: {
  id: string
  label: string
  value: string
  onChange: (v: string) => void
  max: number
  error?: string
  type?: 'text' | 'email' | 'tel'
  inputRef?: React.Ref<HTMLInputElement>
}) {
  return (
    <div>
      <label htmlFor={id} style={labelStyle}>
        {label}
      </label>
      <input
        ref={inputRef}
        id={id}
        type={type}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        maxLength={max}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : undefined}
        style={{ ...inputBaseStyle, fontWeight: 400 }}
        {...focusRingHandlers}
      />
      {error && (
        <div id={`${id}-error`} style={errorStyle}>
          {error}
        </div>
      )}
    </div>
  )
}

const helperStyle: React.CSSProperties = {
  fontFamily: 'var(--font-montserrat)',
  fontSize: 'var(--admin-fs-label)',
  fontWeight: 400,
  color: 'var(--admin-text-muted)',
  marginTop: '4px',
}

const textButton: React.CSSProperties = {
  minHeight: '44px',
  padding: 0,
  background: 'transparent',
  border: 'none',
  textAlign: 'left',
  fontFamily: 'var(--font-montserrat)',
  fontSize: 'var(--admin-fs-body)',
  fontWeight: 'var(--admin-fw-strong)',
  color: 'var(--admin-accent-text)',
  cursor: 'pointer',
}

const switchLabelStyle: React.CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  minHeight: '44px',
  fontFamily: 'var(--font-montserrat)',
  fontSize: 'var(--admin-fs-body)',
  fontWeight: 400,
  color: 'var(--admin-text)',
  cursor: 'pointer',
}

const paragraph: React.CSSProperties = {
  fontFamily: 'var(--font-montserrat)',
  fontSize: 'var(--admin-fs-body)',
  fontWeight: 400,
  lineHeight: 1.5,
  color: 'var(--admin-text)',
  margin: 0,
  overflowWrap: 'anywhere',
}

const blockedParagraph: React.CSSProperties = {
  ...paragraph,
  color: 'var(--status-danger-fg)',
}

const headCell: React.CSSProperties = {
  position: 'sticky',
  top: 0,
  background: 'var(--admin-surface)',
  borderBottom: '1px solid var(--admin-border-strong)',
  padding: '8px 16px',
  textAlign: 'left',
  fontFamily: 'var(--font-montserrat)',
  fontSize: 'var(--admin-fs-label)',
  fontWeight: 'var(--admin-fw-strong)',
  lineHeight: 1.4,
  color: 'var(--admin-text-muted)',
}

const bodyCell: React.CSSProperties = {
  ...paragraph,
  padding: '8px 16px',
  textAlign: 'left',
  verticalAlign: 'top',
}

const buttonBase: React.CSSProperties = {
  minHeight: '44px',
  padding: '0 24px',
  borderRadius: 'var(--admin-radius-md)',
  fontFamily: 'var(--font-montserrat)',
  fontSize: 'var(--admin-fs-body)',
  lineHeight: 1.5,
}

const primaryButton: React.CSSProperties = {
  ...buttonBase,
  background: 'var(--admin-accent)',
  color: 'var(--admin-on-accent)',
  border: 'none',
  fontWeight: 'var(--admin-fw-strong)',
}

const secondaryButton: React.CSSProperties = {
  ...buttonBase,
  background: 'transparent',
  color: 'var(--admin-text)',
  border: '1px solid var(--admin-border)',
  fontWeight: 400,
  cursor: 'pointer',
}

const dangerButton: React.CSSProperties = {
  ...buttonBase,
  background: 'var(--admin-danger-solid)',
  color: 'var(--admin-on-danger)',
  border: 'none',
  fontWeight: 'var(--admin-fw-strong)',
}
