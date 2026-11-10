import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslate } from '#/lib/i18n/context'

// One geolocation flow for every "near me" button (the feed's filter bar,
// the welcome screen's region step), so the capability check, the error
// wording, and the prompt options cannot drift between routes.
//
// The permission prompt outlives the component: the viewer can open it,
// navigate away or pick a city instead, and only then grant permission. The
// mounted guard keeps the late callback from acting on an unmounted screen,
// and the request token lets callers cancel an in-flight request — without
// it, a late grant would overwrite the city the viewer explicitly picked
// while the prompt was open.
export function useLocateMe(
  onLocated: (coords: { latitude: number; longitude: number }) => void,
): {
  locateMe: () => void
  locating: boolean
  geoError: string | null
  // Drop any in-flight request and clear the error — call when another
  // region choice supersedes the "near me" flow.
  cancelLocate: () => void
} {
  const t = useTranslate()
  const [locating, setLocating] = useState(false)
  const [geoError, setGeoError] = useState<string | null>(null)

  // Through a ref so an inline callback from the caller doesn't need to be
  // stable across renders to reach the one position response.
  const onLocatedRef = useRef(onLocated)
  useEffect(() => {
    onLocatedRef.current = onLocated
  }, [onLocated])

  // One token guards every way a request can be superseded: a newer request,
  // an explicit cancel, or unmount (the cleanup below is just a cancel).
  const requestRef = useRef(0)
  useEffect(
    () => () => {
      requestRef.current++
    },
    [],
  )

  function locateMe() {
    if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
      setGeoError(t('location.unavailable'))
      return
    }
    const request = ++requestRef.current
    const live = () => requestRef.current === request
    setLocating(true)
    setGeoError(null)
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        if (!live()) return
        setLocating(false)
        onLocatedRef.current(pos.coords)
      },
      () => {
        if (!live()) return
        setLocating(false)
        setGeoError(t('location.denied'))
      },
      { maximumAge: 60_000, timeout: 10_000 },
    )
  }

  const cancelLocate = useCallback(() => {
    requestRef.current++
    setLocating(false)
    setGeoError(null)
  }, [])

  return { locateMe, locating, geoError, cancelLocate }
}
