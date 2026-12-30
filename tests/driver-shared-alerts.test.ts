// @vitest-environment node
import { describe, it, expect } from 'vitest'
import {
  ALERT_CHANNEL_BY_KIND,
  ALERT_CHANNEL_IDS,
  ALERT_KINDS,
  alertDataSchema,
  alertSeenSchema,
  registerDeviceSchema,
} from '@/shared/driver-api'

// Phase 106 (106-01): the words that installed apps will know for ever.

const ID = 'c0000001-0000-4000-8000-000000000001'
const DEVICE = { platform: 'ios', appVersion: '1.0.0', buildNumber: '4', pushToken: 'ExponentPushToken[abcDEF-123_x]' }

describe('alerts contract', () => {
  it('keeps the channel ids that phones will have created', () => {
    expect(ALERT_CHANNEL_IDS).toEqual({ offers: 'offers-v1', trips: 'trips-v1', reminders: 'reminders-v1' })
  })

  it('gives every kind a channel', () => {
    for (const kind of ALERT_KINDS) expect(Object.values(ALERT_CHANNEL_IDS)).toContain(ALERT_CHANNEL_BY_KIND[kind])
  })

  it.each(['ExponentPushToken[a]', 'ExpoPushToken[a-b_c]', null])('takes the token %s', (pushToken) => {
    expect(registerDeviceSchema.safeParse({ ...DEVICE, pushToken }).success).toBe(true)
  })

  it.each([
    ['another service', { pushToken: 'fcm-token' }],
    ['a line break in the token', { pushToken: 'ExponentPushToken[a\nb]' }],
    ['a long token', { pushToken: `ExponentPushToken[${'a'.repeat(200)}]` }],
    ['no token field', { pushToken: undefined }],
    ['a driver id', { driverId: ID }],
    ['another platform', { platform: 'web' }],
    ['a version with a word', { appVersion: '1.0.0-beta' }],
  ])('refuses %s', (_label, change) => {
    expect(registerDeviceSchema.safeParse({ ...DEVICE, ...change }).success).toBe(false)
  })

  it('takes both ways of having seen an alert, strictly', () => {
    expect(alertSeenSchema.safeParse({ via: 'opened', alertId: ID }).success).toBe(true)
    expect(alertSeenSchema.safeParse({ via: 'seen', assignmentIds: [ID], loadedAgeMs: 1.5 }).success).toBe(true)
    expect(alertSeenSchema.safeParse({ via: 'seen', assignmentIds: [ID], loadedAgeMs: -5 }).success).toBe(true)
    for (const bad of [
      { via: 'opened', alertId: 'x' },
      { via: 'opened', alertId: ID, driverId: ID },
      { via: 'seen', assignmentIds: [], loadedAgeMs: 0 },
      { via: 'seen', assignmentIds: Array(51).fill(ID), loadedAgeMs: 0 },
      { via: 'seen', assignmentIds: [ID] },
      { via: 'answered', alertId: ID },
    ]) {
      expect(alertSeenSchema.safeParse(bad).success).toBe(false)
    }
  })

  it('lets an installed app read a new kind and a new field', () => {
    expect(alertDataSchema.parse({ alertId: ID, kind: 'something_new', assignmentId: null, more: 1 })).toEqual({
      alertId: ID,
      kind: 'something_new',
      assignmentId: null,
    })
  })
})
