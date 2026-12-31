// The phone's part of the alerts: channels, permission and push token. Nothing
// here runs in the background, and the app itself never makes an alert.
import * as Notifications from 'expo-notifications'
import { Linking, Platform } from 'react-native'

import { ALERT_CHANNEL_IDS } from '@shared/driver-api'

import type { AlertsPhone } from '@/core/alerts'
import { S } from '@/strings'

const { AndroidImportance, AndroidNotificationVisibility } = Notifications

// Sound, vibration and importance can never be changed under the same id: a new one needs a new id in the contract.
// No `sound` means the default sound of the phone.
const LOUD = {
  importance: AndroidImportance.MAX,
  vibrationPattern: [0, 300, 200, 300],
  enableVibrate: true,
  // The texts hold no name and no phone number (D-06).
  lockscreenVisibility: AndroidNotificationVisibility.PUBLIC,
}
const CHANNELS: [string, Notifications.NotificationChannelInput][] = [
  [ALERT_CHANNEL_IDS.offers, { name: S.alerts.channels.offers, ...LOUD }],
  [ALERT_CHANNEL_IDS.trips, { name: S.alerts.channels.trips, ...LOUD }],
  [ALERT_CHANNEL_IDS.reminders, { name: S.alerts.channels.reminders, ...LOUD, importance: AndroidImportance.HIGH }],
]

/** Nobody is signed in on this phone. */
let nobody = false

// An alert is also shown while the app is open.
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: !nobody,
    shouldShowList: !nobody,
    shouldPlaySound: !nobody,
    shouldSetBadge: false,
  }),
})

let channels: Promise<unknown> | null = null

/** Before the question and before the token: Android 13 asks nothing, and shows nothing, without a channel. */
function makeChannels(): Promise<unknown> {
  if (Platform.OS !== 'android') return Promise.resolve()
  channels ??= Promise.all(CHANNELS.map(([id, channel]) => Notifications.setNotificationChannelAsync(id, channel))).catch(
    error => {
      channels = null
      throw error
    },
  )
  return channels
}

/** The phone's own token, as it was last told or read. */
let deviceToken: string | null = null
let reading: Promise<unknown> | null = null
let forgetting: Promise<boolean> = Promise.resolve(true)

const FORGET_AGAIN_MS = 60_000
const READING_WAIT_MS = 10_000

/** Calls back when the phone got another token. The event also comes for every reading, with the token already known. */
export function onNewToken(changed: () => void): () => void {
  const subscription = Notifications.addPushTokenListener(({ data }) => {
    const token = String(data)
    const known = deviceToken
    deviceToken = token
    if (known !== null && known !== token) changed()
  })
  return () => subscription.remove()
}

async function forget(): Promise<boolean> {
  await Notifications.dismissAllNotificationsAsync().catch(() => undefined)
  try {
    // Otherwise the package asks for a token by itself at the next start. Reading a token turns this on again.
    await Notifications.setAutoServerRegistrationEnabledAsync(false)
    // An iPhone that is told to stop in the middle of a reading may never answer it, and every later reading waits
    // for that same answer.
    if (reading !== null) {
      await Promise.race([reading, new Promise(resolve => setTimeout(resolve, READING_WAIT_MS))])
      if (reading !== null) return false
    }
    await Notifications.unregisterForNotificationsAsync()
    deviceToken = null
    return true
  } catch {
    // Android needs a connection for this.
    return false
  }
}

/**
 * Nobody is signed in: the alerts of the last driver go from the screen, and the phone gives its token back. The
 * server forgets it at the sign-out, but without a connection it does not hear of that. Tried until it works or
 * until somebody signs in, which calls the returned function.
 */
export function forgetPhone(): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined
  let over = false
  nobody = true
  const run = () => {
    forgetting = forget()
    void forgetting.then(done => {
      if (!done && !over) timer = setTimeout(run, FORGET_AGAIN_MS)
    })
  }
  run()
  return () => {
    over = true
    nobody = false
    clearTimeout(timer)
  }
}

/** The driver can silence one kind of alert, or the banners, and leave the rest on. */
async function someSilenced(ios: Notifications.NotificationPermissionsStatus['ios']): Promise<boolean> {
  if (Platform.OS !== 'android') return ios?.allowsAlert === false
  const made = await Promise.all(CHANNELS.map(([id]) => Notifications.getNotificationChannelAsync(id)))
  return made.some(channel => channel?.importance === AndroidImportance.NONE)
}

export const alertsPhone: AlertsPhone = {
  async permission() {
    await makeChannels()
    const { granted, canAskAgain, status, ios } = await Notifications.getPermissionsAsync()
    // Android 13 can say "granted" while the alerts of the app are switched off: the status knows.
    if (granted && status === 'granted') return (await someSilenced(ios)) ? 'some' : 'on'
    return canAskAgain && !granted ? 'ask' : 'off'
  },
  async request() {
    await makeChannels()
    const { granted, canAskAgain } = await Notifications.getPermissionsAsync()
    if (canAskAgain && !granted) await Notifications.requestPermissionsAsync({ ios: { allowAlert: true, allowSound: true, allowBadge: false } })
    else await Linking.openSettings()
  },
  async token() {
    await makeChannels()
    await forgetting
    const mine = Notifications.getExpoPushTokenAsync()
    const ended = mine.then(
      () => undefined,
      () => undefined,
    )
    reading = ended
    void ended.then(() => {
      if (reading === ended) reading = null
    })
    return (await mine).data
  },
}
