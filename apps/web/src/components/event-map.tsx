import { useEffect, useMemo, useRef } from 'react'
import {
  LngLatBounds,
  MapLibreMap,
  Marker,
  NavigationControl,
  setWorkerUrl,
} from 'maplibre-gl'
import maplibreWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url'
import 'maplibre-gl/dist/maplibre-gl.css'
import {
  MARKER_BASE,
  MARKER_IDLE,
  MARKER_INTERACTIVE,
  MARKER_SELECTED,
} from '#/lib/map/marker'
import { useTranslate } from '#/lib/i18n/context'
import { cameraFitKey, pinLabel, pinsBounds } from '#/lib/map/points'
import {
  FALLBACK_CAMERA,
  FIT_MAX_ZOOM,
  FIT_PADDING,
  basemapStyle,
} from '#/lib/map/style'
import type { MapPin } from '#/lib/map/points'

// maplibre touches `window` on construction: only this module imports it,
// behind a client-only lazy mount.

// maplibre resolves its worker at runtime against import.meta.url, which no
// bundler emits; hand it Vite's.
setWorkerUrl(maplibreWorkerUrl)

export default function EventMap({
  pins,
  fitToken,
  pinsStale,
  selectedKey,
  onSelect,
  className,
}: {
  pins: MapPin[]
  // The camera refits on this, not on the pins, so a background refetch can't
  // move a panned map.
  fitToken: string
  pinsStale: boolean
  selectedKey: string | null
  onSelect: (key: string | null) => void
  className?: string
}) {
  // Memoized on the locale, so it can sit in the marker effect's deps without
  // rebuilding every marker.
  const t = useTranslate()
  const containerRef = useRef<HTMLDivElement | null>(null)
  const mapRef = useRef<MapLibreMap | null>(null)
  const buttonsRef = useRef(new Map<string, HTMLButtonElement>())
  const markersRef = useRef(new Map<string, Marker>())
  const lastFitRef = useRef<string | null>(null)
  // Not `map.loaded()`: that is also false while tiles refetch, deferring a fit
  // to a 'load' that already fired.
  const loadedRef = useRef(false)
  const pendingFitRef = useRef<(() => void) | null>(null)
  // Read through a ref: marker click handlers are bound once, at creation.
  const onSelectRef = useRef(onSelect)
  useEffect(() => {
    onSelectRef.current = onSelect
  }, [onSelect])

  useEffect(() => {
    const container = containerRef.current
    if (!container) return
    const map = new MapLibreMap({
      container,
      style: basemapStyle(),
      ...FALLBACK_CAMERA,
      cooperativeGestures: true,
      dragRotate: false,
      pitchWithRotate: false,
      touchPitch: false,
    })
    map.addControl(new NavigationControl({ showCompass: false }), 'top-right')
    map.on('error', (e) => console.warn('map error', e.error))
    // Markers stop their own clicks, so a canvas click missed every pin.
    map.on('click', () => onSelectRef.current(null))
    map.on('load', () => {
      loadedRef.current = true
      const pending = pendingFitRef.current
      pendingFitRef.current = null
      pending?.()
    })
    mapRef.current = map
    return () => {
      map.remove()
      mapRef.current = null
      markersRef.current.clear()
      buttonsRef.current.clear()
      // Reset per map: a carried-over key would skip the fit on a StrictMode
      // double-mount or route re-entry.
      lastFitRef.current = null
      loadedRef.current = false
      pendingFitRef.current = null
    }
  }, [])

  useEffect(() => {
    const map = mapRef.current
    if (!map) return
    const markers = markersRef.current
    const buttons = buttonsRef.current
    const next = new Set(pins.map((p) => p.key))
    for (const [key, marker] of markers) {
      if (next.has(key)) continue
      marker.remove()
      markers.delete(key)
      buttons.delete(key)
    }
    for (const pin of pins) {
      const existing = buttons.get(pin.key)
      if (existing) {
        existing.textContent =
          pin.events.length > 1 ? String(pin.events.length) : ''
        existing.setAttribute('aria-label', pinLabel(t, pin))
        continue
      }
      const element = document.createElement('div')
      const button = document.createElement('button')
      button.type = 'button'
      button.className = `${MARKER_BASE} ${MARKER_INTERACTIVE} ${MARKER_IDLE}`
      button.textContent =
        pin.events.length > 1 ? String(pin.events.length) : ''
      button.setAttribute('aria-label', pinLabel(t, pin))
      button.addEventListener('click', (event) => {
        // Or maplibre's map-level click listener deselects it.
        event.stopPropagation()
        onSelectRef.current(pin.key)
        map.easeTo({ center: [pin.lng, pin.lat], duration: 400 })
      })
      element.appendChild(button)
      markers.set(
        pin.key,
        new Marker({ element }).setLngLat([pin.lng, pin.lat]).addTo(map),
      )
      buttons.set(pin.key, button)
    }
  }, [pins, t])

  // An empty map is never recorded as fitted, so the first pins still fit.
  const bounds = useMemo(() => pinsBounds(pins), [pins])
  useEffect(() => {
    const map = mapRef.current
    if (!map) return
    const key = cameraFitKey(fitToken, bounds, pinsStale)
    if (key === null || lastFitRef.current === key) return
    const duration = lastFitRef.current === null ? 0 : 600
    lastFitRef.current = key
    const run = () => {
      if (!bounds) {
        map.easeTo({ ...FALLBACK_CAMERA, duration })
        return
      }
      map.fitBounds(
        new LngLatBounds(
          [bounds.west, bounds.south],
          [bounds.east, bounds.north],
        ),
        { padding: FIT_PADDING, maxZoom: FIT_MAX_ZOOM, duration },
      )
    }
    // Before 'load' the map has no style or viewport, and a camera move is
    // silently dropped.
    if (loadedRef.current) run()
    else pendingFitRef.current = run
  }, [bounds, fitToken, pinsStale])

  useEffect(() => {
    for (const [key, button] of buttonsRef.current) {
      const selected = key === selectedKey
      button.className = `${MARKER_BASE} ${MARKER_INTERACTIVE} ${
        selected ? MARKER_SELECTED : MARKER_IDLE
      }`
      button.setAttribute('aria-pressed', String(selected))
      const marker = markersRef.current.get(key)
      if (marker) marker.getElement().style.zIndex = selected ? '2' : ''
    }
  }, [selectedKey, pins])

  return <div ref={containerRef} className={className} />
}
