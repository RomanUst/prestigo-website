'use client'

import { Navigation } from 'lucide-react'
import type { DriverPositionState } from './useDriverPosition'

/** Phase 101 (D-07): the driver's status line. It maps the state of the hook to one sentence and never shows a place. */
export default function PositionStatusLine({ state }: { state: DriverPositionState }) {
  if (state === 'off') return null
  return (
    <div role="status" data-testid="driver-position-line" data-state={state}>
      <Navigation size={20} aria-hidden="true" />
      <p style={{ margin: 0 }}>{state === 'sharing' ? 'Sharing your position with the partner' : 'Getting your position…'}</p>
    </div>
  )
}
