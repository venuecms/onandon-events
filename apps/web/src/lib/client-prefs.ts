// One guarded localStorage seam for every client preference (first-run
// state, the feed's activity-column toggle, whatever comes next), so each
// new preference doesn't re-invent the try/catch ritual — and can't forget
// it. localStorage access can throw at every layer: SSR has no window,
// privacy modes deny the property itself, writes hit quota. A preference is
// never worth crashing a page over, so every failure degrades to "unset".

export type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

export function defaultStorage(): StorageLike | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage
  } catch {
    return null
  }
}

export function readPref(
  key: string,
  storage: StorageLike | null = defaultStorage(),
): string | null {
  try {
    return storage?.getItem(key) ?? null
  } catch {
    return null
  }
}

// null clears the preference; storing "unset" as a value would make every
// reader distinguish missing from cleared for no benefit.
export function writePref(
  key: string,
  value: string | null,
  storage: StorageLike | null = defaultStorage(),
): void {
  try {
    if (value === null) storage?.removeItem(key)
    else storage?.setItem(key, value)
  } catch {
    // Nowhere to persist — the preference holds for the session only.
  }
}
