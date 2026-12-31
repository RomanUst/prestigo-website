// What the logic of the app needs from the phone. src/platform/ gives the real
// ones, the tests give simple ones. Nothing in src/core imports React Native.

/** A place that keeps texts under names. Any call may fail. */
export interface TextStore {
  get(key: string): Promise<string | null>
  set(key: string, value: string): Promise<void>
  remove(key: string): Promise<void>
}

/** A place that can also list its names. */
export interface ListedTextStore extends TextStore {
  keys(): Promise<string[]>
}

/** The part of fetch that the app uses. */
export type FetchPort = (
  url: string,
  init: {
    method: string
    headers: Record<string, string>
    body?: string
    redirect: 'error'
    signal: AbortSignal
  },
) => Promise<{ status: number; headers: { get(name: string): string | null }; text(): Promise<string> }>

/** A value that screens can watch. */
export interface Watched<T> {
  get(): T
  subscribe(listener: () => void): () => void
}

export interface Box<T> extends Watched<T> {
  set(value: T): void
}

export function createBox<T>(initial: T): Box<T> {
  let value = initial
  const listeners = new Set<() => void>()
  return {
    get: () => value,
    set(next) {
      if (Object.is(next, value)) return
      value = next
      for (const listener of [...listeners]) listener()
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}
