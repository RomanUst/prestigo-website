// The one running app: src/core with the parts of this phone.
import { randomUUID } from 'expo-crypto'
import { fetch } from 'expo/fetch'

import { getClientInfo } from '@/build-info'
import { API_ADDRESS } from '@/config'
import { createDriverApp } from '@/core/driver-app'

import { alertsPhone } from './alerts'
import { plainStore, ridesTextStore, secureStore } from './stores'

const client = getClientInfo()

export const driver = createDriverApp({
  // The fetch of Expo, by name: the one of React Native does not know redirect 'error'.
  fetch: (url, init) => fetch(url, { ...init, credentials: 'omit' }),
  baseUrl: API_ADDRESS,
  client: client.ok ? client.info : null,
  secure: secureStore,
  plain: plainStore,
  rides: ridesTextStore,
  alerts: alertsPhone,
  newId: randomUUID,
  now: Date.now,
  clock: () => performance.now(),
})
