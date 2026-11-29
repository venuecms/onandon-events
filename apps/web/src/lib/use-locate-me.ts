import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslate } from '#/lib/i18n/context'
import type { PlainMessageKey } from '#/lib/i18n/messages'

// The permission prompt outlives the component, so a late grant must not act
// after unmount or overwrite a region the viewer picked while it was open.
export function useLocateMe(
  onLocated: (coords: { latitude: number; longitude: number }) => void,
): {
  locateMe: () => void
  locating: boolean
  geoError: string | null
  cancelLocate: () => void
} {
  const t = useTranslate()
  const [locating, setLocating] = useState(false)
  // The key, not the sentence, so a language switch retranslates it.
  const [geoErrorKey, setGeoErrorKey] = useState<PlainMessageKey | null>(null)

  const onLocatedRef = useRef(onLocated)
  useEffect(() => {
    onLocatedRef.current = onLocated
  }, [onLocated])

  // One token is superseded by a newer request, a cancel, or unmount.
  const requestRef = useRef(0)
  useEffect(
    () => () => {
      requestRef.current++
    },
    [],
  )

  function locateMe() {
    if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
      setGeoErrorKey('location.unavailable')
      return
    }
    const request = ++requestRef.current
    const live = () => requestRef.current === request
    setLocating(true)
    setGeoErrorKey(null)
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        if (!live()) return
        setLocating(false)
        onLocatedRef.current(pos.coords)
      },
      () => {
        if (!live()) return
        setLocating(false)
        setGeoErrorKey('location.denied')
      },
      { maximumAge: 60_000, timeout: 10_000 },
    )
  }

  const cancelLocate = useCallback(() => {
    requestRef.current++
    setLocating(false)
    setGeoErrorKey(null)
  }, [])

  return {
    locateMe,
    locating,
    geoError: geoErrorKey === null ? null : t(geoErrorKey),
    cancelLocate,
  }
}
