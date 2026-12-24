/**
 * Phase 100: the rules and the words of the test flag, shared by every surface (admin screens, driver screens, the
 * assign route, the senders and the office emails). Pure and client-safe: no server imports, no I/O.
 *
 * The flag changes nothing GNet sees (D-04): lib/gnet-client.ts and lib/gnet-push.ts never read it.
 */

type TestFlags = { bookingIsTest: boolean; driverIsTest: boolean }

// == Rules ===========================================================================================================

/** D-09: a driver who is not a test driver gets nothing about a booking that is test. */
export function canNotifyDriver({ bookingIsTest, driverIsTest }: TestFlags): boolean {
  return !(bookingIsTest && !driverIsTest)
}

export type AssignmentRuleError = 'test_driver_required' | 'test_driver_not_allowed'

/** D-09: who may be put on which trip, in both directions. null means the pair is allowed. */
export function assignmentRuleError({ bookingIsTest, driverIsTest }: TestFlags): AssignmentRuleError | null {
  if (bookingIsTest && !driverIsTest) return 'test_driver_required'
  if (!bookingIsTest && driverIsTest) return 'test_driver_not_allowed'
  return null
}

/** D-12: a row without the field (or with anything but true) is not test. */
export function isTestBooking(row: { is_test?: unknown } | null | undefined): boolean {
  return row?.is_test === true
}

/** D-13: the only two values that travel; the default ("With test") sends nothing. */
export const TEST_FILTER_VALUES = ['hide', 'only'] as const
export type TestFilter = (typeof TEST_FILTER_VALUES)[number]

/** D-13: exact match; anything else is the default. */
export function parseTestFilter(value: string | null | undefined): TestFilter | null {
  return (TEST_FILTER_VALUES as readonly string[]).includes(value ?? '') ? (value as TestFilter) : null
}

export const TEST_SUBJECT_PREFIX = '[TEST] '

/** D-11: the office subject of a test reservation starts with "[TEST] ", once. */
export function testSubject(subject: string, isTest: boolean): string {
  if (!isTest || subject.startsWith(TEST_SUBJECT_PREFIX)) return subject
  return `${TEST_SUBJECT_PREFIX}${subject}`
}

// == Words (100-UI-SPEC.md "Copywriting Contract") ===================================================================

/** D-12: the mark beside the booking reference, its title, and the phrase used in calendar titles. */
export const TEST_MARK = 'TEST'
export const TEST_MARK_TITLE =
  'Test booking. Not counted in statistics, not in the office calendar. Only a test driver can be assigned.'
export const TEST_BOOKING_LABEL = 'Test booking'

/** D-12: the partner record. */
export const TEST_SENDER_LABEL = 'Test sender'

/** D-08: the driver record. */
export const TEST_DRIVER_LABEL = 'Test driver'
export const TEST_DRIVER_HELPER =
  'A test driver can take only TEST reservations and gets their notices on his own phone and mailbox. Real drivers are never put on a TEST reservation.'

/** A-06: an assignment made before the reservation became test. */
export const NOT_TEST_DRIVER_LABEL = 'Not a test driver'
export const NOT_TEST_DRIVER_TEXT =
  'This driver gets no notices about this TEST reservation. Change the driver to a test driver.'

/** D-13: the list filter. */
export const TEST_FILTER_GROUP_LABEL = 'Test bookings'
export const TEST_FILTER_CHIPS = [
  { value: null, label: 'With test' },
  { value: 'hide', label: 'Hide test' },
  { value: 'only', label: 'Only test' },
] as const
export const TEST_FILTER_EMPTY = {
  heading: 'No test bookings',
  body: 'Test bookings come from partners marked Test sender. Try Past or All, or switch back to With test.',
} as const
/** SWR-04: the database could not apply the test filter; the list route filtered the rows of the page only. */
export const TEST_FILTER_UNAVAILABLE = {
  heading: 'Test filter unavailable',
  body: 'The database could not filter by test bookings. The rows on this page are filtered; the page count includes every booking. Reload the page to try again.',
} as const

/** D-09: the server refusals, keyed by the codes of assignmentRuleError. */
export const ASSIGNMENT_RULE_MESSAGES = {
  test_driver_required: 'This is a test booking. Choose a driver marked Test driver.',
  test_driver_not_allowed: 'This driver is a test driver and cannot take a real booking.',
} as const satisfies Record<AssignmentRuleError, string>

/** D-09: the assignment dialog of a test booking; the last two are for any booking whose driver list was not read. */
export const ASSIGN_DRIVER_TEXT = {
  hint: 'Test booking: only drivers marked Test driver are listed.',
  noDriverOption: 'No test driver',
  noDriverLine: 'No driver is marked Test driver.',
  openDriversLink: 'Open Drivers',
  listNotLoadedLine: 'Could not load the drivers. Close this window and open the booking again.',
  listNotLoadedOption: 'Drivers unavailable',
} as const

/** A-06: why the Test driver switch of the driver form was refused. */
export const DRIVER_SWITCH_REFUSAL = {
  hasRealTrips: 'This driver has trips that are not test. Finish or reassign them first.',
  hasTestTrips: 'This driver is on TEST reservations. Reassign them first.',
} as const

/** D-10: the driver's own screens. */
export const DRIVER_SCREEN_TEXT = {
  chip: TEST_MARK,
  rideRowNamePrefix: 'Test trip, ',
  bookingSuffix: ` · ${TEST_MARK}`,
  responseLabel: 'Booking',
  responseValue: 'Test trip',
} as const
