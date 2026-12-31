// Is this version of the app still supported (APP-10)? The server only tells
// the oldest supported version; the app decides. A version that cannot be read
// never locks a driver out.
import { isVersionSupported } from '../../../../shared/driver-api'
import { createBox, type Watched } from './ports'

export interface VersionGate {
  /** True while an update is needed. */
  outdated: Watched<boolean>
  note(minimum: string): void
}

export function createVersionGate(installed: string | null): VersionGate {
  const outdated = createBox(false)
  return {
    outdated,
    note(minimum) {
      // The last answer counts in both directions: a minimum raised by mistake can be taken back.
      if (installed !== null) outdated.set(!isVersionSupported(installed, minimum))
    },
  }
}
