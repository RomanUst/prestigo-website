// The position of the phone, only while the app is in use (D-14). Nothing here
// asks for a position in the background, and nothing is stored.
import * as Location from 'expo-location'

import { openPhoneSettings } from './links'
import type { StopGeo } from '@/core/outbox'
import type { Fix, PhoneFault } from '@/core/position'
import { POSITION_WAIT_MS } from '@/core/outbox'

export type LocationAnswer = 'open' | 'granted' | 'denied'

// No question of the phone about its settings: it would come again and again.
const OPTIONS: Location.LocationOptions = { accuracy: Location.Accuracy.High, mayShowUserSettingsDialog: false }

/** What the driver answered the phone. 'open': not asked yet. */
export async function locationAnswer(): Promise<LocationAnswer> {
  try {
    const { granted, status } = await Location.getForegroundPermissionsAsync()
    return granted ? 'granted' : status === Location.PermissionStatus.UNDETERMINED ? 'open' : 'denied'
  } catch {
    return 'denied'
  }
}

/**
 * The driver said no before and taps "Allow location". Android may ask again, also
 * after "Only this time" has run out. When the phone no longer asks, its settings open.
 */
export async function allowLocation(): Promise<LocationAnswer> {
  try {
    const { granted, canAskAgain } = await Location.getForegroundPermissionsAsync()
    if (granted) return 'granted'
    if (canAskAgain) return await askForLocation()
  } catch {
    // The settings are the way left.
  }
  openPhoneSettings()
  return 'denied'
}

export async function askForLocation(): Promise<LocationAnswer> {
  try {
    return (await Location.requestForegroundPermissionsAsync()).granted ? 'granted' : 'denied'
  } catch {
    return 'denied'
  }
}

function toFix({ coords, timestamp }: Location.LocationObject): Fix {
  return {
    lat: coords.latitude,
    lng: coords.longitude,
    accuracy: coords.accuracy,
    ageMs: Math.max(0, Date.now() - timestamp),
  }
}

/** Which of the two it was: Location is off for the app, or the phone has no position. */
async function faultKind(): Promise<PhoneFault> {
  return (await locationAnswer()) === 'granted' ? 'failed' : 'denied'
}

export function watchPosition(onFix: (fix: Fix) => void, onFault: (fault: PhoneFault) => void): () => void {
  let ended = false
  let subscription: Location.LocationSubscription | null = null
  const failed = async () => {
    const kind = await faultKind()
    if (!ended) onFault(kind)
  }
  void (async () => {
    // Never the phone's own question here: it comes only after the explanation.
    if ((await locationAnswer()) !== 'granted') return failed()
    if (ended) return
    try {
      const started = await Location.watchPositionAsync(
        { ...OPTIONS, timeInterval: 5_000, distanceInterval: 10 },
        location => {
          if (!ended) onFix(toFix(location))
        },
        () => void failed(),
      )
      if (ended) started.remove()
      else subscription = started
    } catch {
      await failed()
    }
  })()
  return () => {
    ended = true
    subscription?.remove()
    subscription = null
  }
}

export async function freshFix(): Promise<Fix | PhoneFault> {
  try {
    if ((await locationAnswer()) !== 'granted') return 'denied'
    return toFix(await Location.getCurrentPositionAsync(OPTIONS))
  } catch {
    return faultKind()
  }
}

/** The position for one stop mark, or null when the phone has none in time. */
export async function positionForMark(): Promise<StopGeo | null> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<null>(resolve => {
    timer = setTimeout(() => resolve(null), POSITION_WAIT_MS - 1_000)
  })
  const fix = await Promise.race([freshFix(), late])
  clearTimeout(timer)
  if (fix === null || typeof fix === 'string' || fix.accuracy === null) return null
  return { lat: fix.lat, lng: fix.lng, accuracy: fix.accuracy }
}
