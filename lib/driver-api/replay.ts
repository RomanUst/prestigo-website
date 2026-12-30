// Phase 104 plan 104-07 (API-05, API-06): once-only execution with a stored answer.
// Placeholder of the RED commit: nothing is recorded yet.

export const ACTION_KINDS = [] as readonly string[]

export type ActionKind = string

export interface ActionKey {
  driverId: string
  actionId: string
  assignmentId: string
  bookingId: string
  kind: ActionKind
  detail: string | null
  hash: string
  receivedAt: Date
  tapAgeMs: number
}

export type Executed = {
  status: number
  body: Record<string, unknown>
  keep?: boolean
  effects?: () => Promise<void>
  doneBefore?: boolean
}

export interface Answer {
  status: number
  body: Record<string, unknown>
  retryAfterSeconds?: number
}

export function payloadHash(_kind: string, _assignmentId: string, _content: Record<string, unknown>): string {
  return ''
}

export async function findStoredAnswer(
  _supabase: unknown,
  _key: Omit<ActionKey, 'bookingId'>,
): Promise<Answer | 'reused' | 'open' | 'none' | 'error'> {
  return 'none'
}

export async function runOnce(
  _supabase: unknown,
  _key: ActionKey,
  _execute: (ctx: { takeover: boolean }) => Promise<Executed>,
): Promise<Answer> {
  return { status: 501, body: {} }
}
