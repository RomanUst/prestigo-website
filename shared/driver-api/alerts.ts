// Phase 106 (PUSH-01, PUSH-03, PUSH-04, PUSH-06): alerts on the driver's phone.
// Rules for everything under shared/: imports are relative or from 'zod' only.
//
// Installed apps cannot be changed later, so these words are promises:
//   channel ids  an Android phone does not show an alert whose channel it does not have, and the importance and the
//                sound of a channel can not be changed after it was created. The app creates all three before it asks for
//                the permission. A different sound or importance needs a NEW id (v2), and the server keeps sending the
//                old id to apps that do not know the new one.
//   loadedAgeMs  milliseconds since the app SENT the request that brought the data on the screen (not since the answer
//                arrived), measured on a clock that does not jump. An alert newer than that data is not marked as seen.
//                It grows with every repeat. The server keeps it between 0 and MAX_LOADED_AGE_MS.
//   an alert is only a hint: the app reads the offer or the trip from the server when it is opened.
//
// Requests are strict (an unknown key is refused). What the app reads is tolerant: kind is a plain string, so an
// installed app survives a new kind and opens the list of rides for it.
import { z } from 'zod'

export const ALERT_KINDS = [
  'offer',
  'trip_changed',
  'vehicle_changed',
  'trip_cancelled',
  'trip_removed',
  'reminder_evening',
  'reminder_2h',
] as const
export type AlertKind = (typeof ALERT_KINDS)[number]

export const ALERT_CHANNEL_IDS = {
  offers: 'offers-v1',
  trips: 'trips-v1',
  reminders: 'reminders-v1',
} as const
export type AlertChannelId = (typeof ALERT_CHANNEL_IDS)[keyof typeof ALERT_CHANNEL_IDS]

/** The Android channel of each kind of alert. */
export const ALERT_CHANNEL_BY_KIND: Record<AlertKind, AlertChannelId> = {
  offer: ALERT_CHANNEL_IDS.offers,
  trip_changed: ALERT_CHANNEL_IDS.trips,
  vehicle_changed: ALERT_CHANNEL_IDS.trips,
  trip_cancelled: ALERT_CHANNEL_IDS.trips,
  trip_removed: ALERT_CHANNEL_IDS.trips,
  reminder_evening: ALERT_CHANNEL_IDS.reminders,
  reminder_2h: ALERT_CHANNEL_IDS.reminders,
}

// The `data` of an alert, as the app gets it when the driver taps it. No text and no personal data.
export const alertDataSchema = z.object({
  alertId: z.string().nullable(),
  kind: z.string(),
  assignmentId: z.string().nullable(),
})
export type AlertData = z.infer<typeof alertDataSchema>

// PUT /api/driver/v1/device: after sign-in, on every start and whenever the token changes. pushToken is null when the
// driver did not allow alerts: the server then stops sending to this phone. Answer: {ok: true}.
export const registerDeviceSchema = z.strictObject({
  platform: z.enum(['ios', 'android']),
  appVersion: z.string().regex(/^\d+\.\d+\.\d+$/).max(20),
  buildNumber: z.string().regex(/^\d{1,10}$/),
  pushToken: z
    .string()
    .max(200)
    .regex(/^Expo(nent)?PushToken\[[^\s\]]+\]$/)
    .nullable(),
})
export type RegisterDevice = z.infer<typeof registerDeviceSchema>

// The oldest data the server counts with: 24 hours. An older age is taken as 24 hours.
export const MAX_LOADED_AGE_MS = 86_400_000

// POST /api/driver/v1/alerts/seen
//   opened  the driver tapped the alert
//   seen    offers or a trip were on the screen (the app in front), also when the driver came without the alert
// The answer is {ok: true} for every well-formed request, also when there was nothing to mark.
export const alertSeenSchema = z.discriminatedUnion('via', [
  z.strictObject({ via: z.literal('opened'), alertId: z.uuid() }),
  z.strictObject({
    via: z.literal('seen'),
    assignmentIds: z.array(z.uuid()).min(1).max(50),
    loadedAgeMs: z.number(),
  }),
])
export type AlertSeen = z.infer<typeof alertSeenSchema>
