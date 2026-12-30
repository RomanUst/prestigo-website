// Phase 104 plan 104-14: tells a caller that a query failed although the loader above it hides that.
//
// The loaders of the web cabinet answer an empty list or null when the database fails, which is right for a page. An
// installed app keeps what it is told, so its routes hand the loaders a watched client and answer 503 when any query
// failed. Asking the database a second time would not do: the fault may be gone by then and the wrong answer stands.

/** PostgREST's answer of .single() when no row matches: an answer, not a failure. */
const NO_ROW_CODE = 'PGRST116'

/** The same service client; `onFailure` is called for every query that ends in a database error or an exception. */
export function watchReads<T extends object>(client: T, onFailure: () => void): T {
  const noticed = (answer: unknown): unknown => {
    const error = (answer as { error?: { code?: string } | null } | null)?.error
    if (error && error.code !== NO_ROW_CODE) onFailure()
    return answer
  }
  const failed = (reason: unknown): never => {
    onFailure()
    throw reason
  }

  // Every builder a query passes through is watched too; a query runs when its last builder is awaited.
  const watch = <O extends object>(target: O): O =>
    new Proxy(target, {
      get(inner, key) {
        const value = Reflect.get(inner, key, inner) as unknown
        if (typeof value !== 'function') return value
        if (key === 'then') {
          return (resolve?: (answer: unknown) => unknown, reject?: (reason: unknown) => unknown) =>
            Promise.resolve(inner).then(noticed, failed).then(resolve, reject)
        }
        return (...args: unknown[]) => {
          try {
            const next = value.apply(inner, args) as unknown
            return next !== null && typeof next === 'object' ? watch(next) : next
          } catch (reason) {
            return failed(reason)
          }
        }
      },
    })
  return watch(client)
}
