'use client'

import type { CSSProperties } from 'react'
import { Navigation, TriangleAlert } from 'lucide-react'
import type { DriverPositionState } from './useDriverPosition'

type ShownState = Exclude<DriverPositionState, 'off'>

/** Phase 101 (D-07, A-13): what the driver reads in each state. Provisional owner copy. */
export const POSITION_LINE_TEXT: Record<ShownState, string> = {
  starting: 'Getting your position…',
  sharing: 'Sharing your position with the partner',
  denied:
    'Location is off for this app, so your position is not shared with the partner. To turn it on, open your phone settings, find this app or your browser, and allow Location. Your trip steps work as usual.',
  unavailable:
    'Your phone has no position right now. Sharing starts again by itself when it has one. Your trip steps work as usual.',
  paused: 'Sharing was paused while this screen was off or another app was open. Starting again…',
  offline: 'No connection to the office, so your position is not shared right now. It starts again by itself.',
  waiting:
    'Your phone has a position, but it is not shared with the partner yet. There is nothing to change on your phone. Sharing starts by itself.',
}

/** The states the driver may have to act on or wait out; the others are calm. */
const PROBLEM_STATES: ReadonlySet<ShownState> = new Set<ShownState>(['denied', 'unavailable', 'offline', 'waiting'])

const calmStyle: CSSProperties = { color: 'var(--admin-text-muted)' }

const problemStyle: CSSProperties = {
  padding: '8px 16px',
  borderRadius: 'var(--admin-radius-md)',
  background: 'var(--status-amber-bg)',
  color: 'var(--status-amber-fg)',
}

/**
 * The region with nothing to say: out of the flow, so the sheet's gap does not count it, and clipped to nothing. It is
 * not hidden (no `display: none`): a region that is not rendered would be announced as new when it appears.
 */
const emptyStyle: CSSProperties = {
  position: 'absolute',
  width: 1,
  height: 1,
  overflow: 'hidden',
  clipPath: 'inset(50%)',
  whiteSpace: 'nowrap',
  padding: 0,
  borderWidth: 0,
}

/** The icon and the sentence of one state. */
function sentence(state: ShownState, Icon: typeof Navigation) {
  return (
    <>
      <span style={{ flexShrink: 0, paddingTop: 2 }}>
        <Icon size={20} aria-hidden="true" />
      </span>
      <p
        style={{
          margin: 0,
          minWidth: 0,
          fontSize: 'var(--driver-fs-body)',
          fontWeight: 400,
          lineHeight: 1.5,
          overflowWrap: 'anywhere',
        }}
      >
        {POSITION_LINE_TEXT[state]}
      </p>
    </>
  )
}

/**
 * The driver's status line of the position feed: it maps the state of the hook to one sentence and never shows a place.
 * It holds no state of its own. The sheet's own gap spaces it from the blocks around it.
 *
 * `enabled` is what the hook gets: position sharing is possible for this trip. Without it nothing is rendered. With it
 * the live region is mounted for the whole life of the sheet, empty at `off`, because many screen readers announce only
 * a change inside a region that already exists: a region that appears together with its first sentence stays silent.
 */
export default function PositionStatusLine({ enabled, state }: { enabled: boolean; state: DriverPositionState }) {
  if (!enabled) return null
  const shown = state === 'off' ? null : state
  const problem = shown !== null && PROBLEM_STATES.has(shown)
  return (
    <div
      role="status"
      data-testid="driver-position-line"
      data-state={state}
      style={
        shown === null
          ? emptyStyle
          : { display: 'flex', alignItems: 'flex-start', gap: 8, ...(problem ? problemStyle : calmStyle) }
      }
    >
      {shown === null ? null : sentence(shown, problem ? TriangleAlert : Navigation)}
    </div>
  )
}
