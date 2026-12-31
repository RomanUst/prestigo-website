// Ties the alerts of the phone to the app. Draws nothing.
import * as Notifications from 'expo-notifications'
import { useRouter } from 'expo-router'
import { useEffect } from 'react'

import type { AlertTarget } from '@/core/alerts'
import { forgetPhone, onNewToken } from '@/platform/alerts'
import { driver } from '@/platform/driver'
import { useWatched } from '@/platform/hooks'

const { alerts } = driver

/** `ready`: the driver is signed in, so the screens of the rides are there. */
export function AlertsHost({ ready }: { ready: boolean }) {
  const router = useRouter()
  const response = Notifications.useLastNotificationResponse()
  const tap = useWatched(alerts.tap)
  const signedOut = useWatched(driver.session).phase === 'signed_out'

  // Also the tap that started the app. Forgotten at once: it opens its screen one time.
  useEffect(() => {
    if (!response) return
    const { date, request } = response.notification
    void alerts.tapped(request.content.data, `${request.identifier} ${date}`)
    Notifications.clearLastNotificationResponse()
  }, [response])

  useEffect(() => {
    if (!ready || tap === null) return
    void alerts.openTapped((target: AlertTarget) => {
      if (target.to === 'ride') router.navigate({ pathname: '/ride/[id]', params: { id: target.assignmentId } })
      else router.dismissTo(target.to === 'offers' ? '/offers' : '/')
    })
  }, [ready, tap, router])

  useEffect(() => {
    const endToken = onNewToken(alerts.tokenChanged)
    const arrival = Notifications.addNotificationReceivedListener(alert => alerts.arrived(alert.request.content.data))
    return () => {
      endToken()
      arrival.remove()
    }
  }, [])

  useEffect(() => {
    if (signedOut) return forgetPhone()
  }, [signedOut])

  return null
}
