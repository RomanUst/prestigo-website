import * as Application from 'expo-application'
import { Platform } from 'react-native'

import { clientInfoSchema, type ClientInfo } from '@shared/driver-api'

export type ClientInfoResult = { ok: true; info: ClientInfo } | { ok: false; error: string }

// Reads the installed build's version and build number and checks them against
// the shared contract. Never throws: the screen shows the error text instead.
export function getClientInfo(): ClientInfoResult {
  try {
    const parsed = clientInfoSchema.safeParse({
      platform: Platform.OS,
      appVersion: Application.nativeApplicationVersion,
      buildNumber: Application.nativeBuildVersion,
    })
    if (parsed.success) return { ok: true, info: parsed.data }
    const fields = parsed.error.issues.map((issue) => issue.path.join('.') || 'build').join(', ')
    return { ok: false, error: `Build details are not valid: ${fields}` }
  } catch {
    return { ok: false, error: 'Build details could not be read' }
  }
}
