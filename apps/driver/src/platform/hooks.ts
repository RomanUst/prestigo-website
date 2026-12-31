// Small ties between src/core and the screens.
import { useFocusEffect } from 'expo-router'
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react'
import { AppState } from 'react-native'

import type { Watched } from '@/core/ports'

import { driver } from './driver'

export const REFRESH_MS = 30_000

export function useWatched<T>(watched: Watched<T>): T {
  return useSyncExternalStore(watched.subscribe, watched.get, watched.get)
}

const appState: Watched<boolean> = {
  // 'inactive' is the short moment of a call banner or of a question of the phone: the app is still in front.
  get: () => AppState.currentState !== 'background',
  subscribe(listener) {
    const subscription = AppState.addEventListener('change', listener)
    return () => subscription.remove()
  },
}

/** True while the app is open. */
export function useAppOpen(): boolean {
  return useWatched(appState)
}

/** True while this screen is the one in front. */
export function useInFront(): boolean {
  const [front, setFront] = useState(false)
  useFocusEffect(
    useCallback(() => {
      setFront(true)
      return () => setFront(false)
    }, []),
  )
  return front
}

/** Runs whenever the screen comes to the front, and with `repeat` every 30 seconds while it stays there. */
export function useRefresh(refresh: () => Promise<void>, repeat = false): void {
  const shown = useInFront()
  const open = useAppOpen()
  useEffect(() => {
    if (!shown || !open) return
    void refresh()
    if (!repeat) return
    const timer = setInterval(() => void refresh(), REFRESH_MS)
    return () => clearInterval(timer)
  }, [shown, open, refresh, repeat])
}

/** Tells the office that these offers, or this trip, are on the screen in front of the driver. */
export function useSeen(screen: string, data: object | null, assignmentIds: string[]): void {
  const shown = useInFront()
  const open = useAppOpen()
  useEffect(() => {
    if (shown && open && data !== null) driver.alerts.shown(screen, data, assignmentIds)
    // The ids come from the data.
  }, [shown, open, data])
}

/** The time, renewed every 30 seconds and exactly at the given instant: a lock opens without a new answer. */
export function useNow(next: number | null = null): number {
  const [now, setNow] = useState(Date.now)
  const open = useAppOpen()
  useEffect(() => {
    if (!open) return
    const tick = () => setNow(Date.now())
    tick()
    const timer = setInterval(tick, REFRESH_MS)
    const left = next === null ? 0 : next - Date.now()
    const exact = left > 0 && left < 86_400_000 ? setTimeout(tick, left + 50) : undefined
    return () => {
      clearInterval(timer)
      clearTimeout(exact)
    }
  }, [open, next])
  return now
}
