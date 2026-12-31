// Shared contract of the driver app and the site's driver API.
// Imports here are relative or from 'zod' only: this folder is bundled by the
// app (Metro) and type-checked by the site, so nothing site- or Node-specific.
import { z } from 'zod'

export { DRIVER_API_VERSION } from './version'
export * from './headers'
export * from './auth'
export * from './views'
export * from './meta'
export * from './actions'
export * from './position'
export * from './alerts'
export * from './help'
export * from './account'

// Describes the app build that talks to the API.
export const clientInfoSchema = z.strictObject({
  platform: z.enum(['ios', 'android']),
  // Three numbers with dots, for example 1.0.0
  appVersion: z.string().regex(/^\d+\.\d+\.\d+$/),
  // Store build number, kept as text
  buildNumber: z.string().regex(/^\d{1,10}$/),
})

export type ClientInfo = z.infer<typeof clientInfoSchema>
