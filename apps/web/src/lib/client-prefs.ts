// Every client preference goes through here: localStorage can throw (SSR,
// privacy modes, quota), and any failure degrades to "unset".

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

export function writePref(
  key: string,
  value: string | null,
  storage: StorageLike | null = defaultStorage(),
): void {
  try {
    if (value === null) storage?.removeItem(key)
    else storage?.setItem(key, value)
  } catch {
    // Nowhere to persist; the preference holds for the session only.
  }
}
