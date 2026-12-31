// Every answer of the driver API has one of four meanings for the app.

/** The answer is there and has the agreed form. */
export interface Ok<T> {
  kind: 'ok'
  data: T
}

/** The API said no. Final for this request; `code` is one of its fixed words. */
export interface Refused {
  kind: 'refused'
  status: number
  code: string
  /** The rest of the refusal, not checked: read it with the contract. */
  body: unknown
}

/** The API cannot answer now: too many requests, a fault, an answer that cannot be read. Ask again later. */
export interface Busy {
  kind: 'busy'
  /** 429 is told apart, because the driver gets another sentence. */
  limited: boolean
  retryAfterMs: number | null
}

/** No answer came. */
export interface Offline {
  kind: 'offline'
}

export type ApiResult<T> = Ok<T> | Refused | Busy | Offline

/** True for the one refusal that ends the session. */
export function isSessionEnd(result: ApiResult<unknown>): boolean {
  return result.kind === 'refused' && result.status === 401
}

/** True when the ride or offer is no longer the driver's. */
export function isGone(result: ApiResult<unknown>): boolean {
  return result.kind === 'refused' && result.code === 'not_available'
}
