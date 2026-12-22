// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  ASSIGNMENT_RULE_MESSAGES,
  ASSIGN_DRIVER_TEXT,
  DRIVER_SCREEN_TEXT,
  DRIVER_SWITCH_REFUSAL,
  NOT_TEST_DRIVER_LABEL,
  NOT_TEST_DRIVER_TEXT,
  TEST_BOOKING_LABEL,
  TEST_DRIVER_HELPER,
  TEST_DRIVER_LABEL,
  TEST_FILTER_CHIPS,
  TEST_FILTER_EMPTY,
  TEST_FILTER_GROUP_LABEL,
  TEST_FILTER_VALUES,
  TEST_MARK,
  TEST_MARK_TITLE,
  TEST_SENDER_LABEL,
  TEST_SUBJECT_PREFIX,
  assignmentRuleError,
  canNotifyDriver,
  isTestBooking,
  parseTestFilter,
  testSubject,
} from '@/lib/gnet-test-flag'

// The four pairs of D-09: [booking is test, driver is a test driver, may notify, assignment error]
const PAIRS = [
  [false, false, true, null],
  [false, true, true, 'test_driver_not_allowed'],
  [true, false, false, 'test_driver_required'],
  [true, true, true, null],
] as const

describe('the driver rules (D-09)', () => {
  it.each(PAIRS)('booking test=%s, driver test=%s: may notify %s', (bookingIsTest, driverIsTest, notify) => {
    expect(canNotifyDriver({ bookingIsTest, driverIsTest })).toBe(notify)
  })

  it.each(PAIRS)('booking test=%s, driver test=%s: assignment error', (bookingIsTest, driverIsTest, _notify, error) => {
    expect(assignmentRuleError({ bookingIsTest, driverIsTest })).toBe(error)
  })

  it('holds the two office sentences, keyed by the two codes', () => {
    expect(ASSIGNMENT_RULE_MESSAGES).toEqual({
      test_driver_required: 'This is a test booking. Choose a driver marked Test driver.',
      test_driver_not_allowed: 'This driver is a test driver and cannot take a real booking.',
    })
  })
})

describe('what counts as a test booking (D-12)', () => {
  it('is true only for is_test === true', () => {
    expect(isTestBooking({ is_test: true })).toBe(true)
  })

  it.each([undefined, null, false, 'true', 1])('is false for is_test = %s', (value) => {
    expect(isTestBooking({ is_test: value })).toBe(false)
  })

  it('is false for a row without the field and for no row', () => {
    expect(isTestBooking({})).toBe(false)
    expect(isTestBooking(null)).toBe(false)
    expect(isTestBooking(undefined)).toBe(false)
  })
})

describe('the list filter values (D-13)', () => {
  it('sends two values only', () => {
    expect(TEST_FILTER_VALUES).toEqual(['hide', 'only'])
  })

  it('has three chips and the default sends nothing', () => {
    expect(TEST_FILTER_CHIPS).toEqual([
      { value: null, label: 'With test' },
      { value: 'hide', label: 'Hide test' },
      { value: 'only', label: 'Only test' },
    ])
  })

  it.each(['hide', 'only'])('parses %s', (value) => {
    expect(parseTestFilter(value)).toBe(value)
  })

  it.each([null, undefined, '', 'all', 'HIDE', 'only ', 'with', 'hide,only'])('answers null for %s', (value) => {
    expect(parseTestFilter(value)).toBeNull()
  })
})

describe('the office subject prefix (D-11)', () => {
  const subject = 'GNet status not delivered: X'

  it('puts the prefix in front of a test subject and keeps the rest', () => {
    expect(testSubject(subject, true)).toBe(`[TEST] ${subject}`)
  })

  it('leaves a real subject unchanged', () => {
    expect(testSubject(subject, false)).toBe(subject)
  })

  it('never doubles the prefix', () => {
    expect(testSubject(testSubject(subject, true), true)).toBe(`[TEST] ${subject}`)
    expect(TEST_SUBJECT_PREFIX).toBe('[TEST] ')
  })
})

describe('the vocabulary of the UI contract (D-11, D-12, D-13)', () => {
  it('names the mark and its title', () => {
    expect(TEST_MARK).toBe('TEST')
    expect(TEST_MARK_TITLE).toBe(
      'Test booking. Not counted in statistics, not in the office calendar. Only a test driver can be assigned.',
    )
    expect(TEST_BOOKING_LABEL).toBe('Test booking')
  })

  it('names the sender and the driver', () => {
    expect(TEST_SENDER_LABEL).toBe('Test sender')
    expect(TEST_DRIVER_LABEL).toBe('Test driver')
    expect(TEST_DRIVER_HELPER).toBe(
      'A test driver can take only TEST reservations and gets their notices on his own phone and mailbox. Real drivers are never put on a TEST reservation.',
    )
    expect(NOT_TEST_DRIVER_LABEL).toBe('Not a test driver')
    expect(NOT_TEST_DRIVER_TEXT).toBe(
      'This driver gets no notices about this TEST reservation. Change the driver to a test driver.',
    )
  })

  it('holds the filter texts', () => {
    expect(TEST_FILTER_GROUP_LABEL).toBe('Test bookings')
    expect(TEST_FILTER_EMPTY).toEqual({
      heading: 'No test bookings',
      body: 'Test bookings come from partners marked Test sender. Try Past or All, or switch back to With test.',
    })
  })

  it('holds the assignment and switch texts', () => {
    expect(ASSIGN_DRIVER_TEXT).toEqual({
      hint: 'Test booking: only drivers marked Test driver are listed.',
      noDriverOption: 'No test driver',
      noDriverLine: 'No driver is marked Test driver.',
      openDriversLink: 'Open Drivers',
    })
    expect(DRIVER_SWITCH_REFUSAL).toEqual({
      hasRealTrips: 'This driver has trips that are not test. Finish or reassign them first.',
      hasTestTrips: 'This driver is on TEST reservations. Reassign them first.',
    })
  })

  it('holds the driver screen texts', () => {
    expect(DRIVER_SCREEN_TEXT).toEqual({
      chip: 'TEST',
      rideRowNamePrefix: 'Test trip, ',
      bookingSuffix: ' · TEST',
      responseLabel: 'Booking',
      responseValue: 'Test trip',
    })
  })
})

describe('D-04: nothing GNet receives depends on the flag', () => {
  const read = (path: string) => readFileSync(join(process.cwd(), path), 'utf8')

  it('lib/gnet-client.ts never mentions the flag', () => {
    const source = read('lib/gnet-client.ts')
    expect(source).toContain('pushGnetStatus')
    expect(source).not.toContain('is_test')
    expect(source).not.toContain('isTest')
  })

  it('lib/gnet-push.ts never reads the column', () => {
    const source = read('lib/gnet-push.ts')
    expect(source).toContain('drainGnetPushes')
    expect(source).not.toContain('is_test')
  })

  it('buildGnetPushRequest does not mention the flag at all', () => {
    const source = read('lib/gnet-push.ts')
    const start = source.indexOf('export function buildGnetPushRequest(')
    expect(start).toBeGreaterThan(-1)
    const body = source.slice(start, source.indexOf('\n}\n', start))
    expect(body).toContain('providerNote')
    expect(body).not.toContain('is_test')
    expect(body).not.toContain('isTest')
  })
})
