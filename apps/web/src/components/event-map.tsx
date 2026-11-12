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

// The renderer. maplibre is a ~900 kB WebGL library that touches `window` on
// construction, so this module is the only one that imports it and the route
// reaches it through a lazy, client-only mount — nothing here runs during SSR
// and none of it lands in the bundle for any other page.
//
// Pins are DOM markers rather than a GeoJSON symbol layer, so each pin is a
// real <button> that can be focused, labelled, and styled with the same
// Tailwind tokens as the rest of the page. The cost is one DOM node per pin,
// and the pin set has no upper bound.

// maplibre locates its worker by resolving a filename it builds at runtime
// against `import.meta.url`. A bundler can't see through that, so nothing
// emits the worker and every map load 404s and logs "Worker failed to load".
// Hand it a URL Vite does emit — `?worker&url` bundles the worker with its
// own sibling imports resolved. Raster tiles happen to decode on the main
// thread, so the map looked fine without this; the first vector or GeoJSON
// source added to the style would not have been.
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
  // Changes whenever the viewer changes what they asked to see. Refitting the
  // camera is tied to this rather than to the pin data, so a background
  // refetch can't move a map they panned.
  fitToken: string
  // True while `pins` are still the previous filter's, shown until the read
  // for `fitToken` lands. The camera waits for the real ones.
  pinsStale: boolean
  selectedKey: string | null
  onSelect: (key: string | null) => void
  className?: string
}) {
  // The marker labels are written into maplibre's own DOM from the effect
  // below, so `t` is read here and passed down rather than used in JSX. It is
  // memoized on the locale (see useTranslate), which is what lets it sit in
  // that effect's dependencies without rebuilding every marker each render.
  const t = useTranslate()
  const containerRef = useRef<HTMLDivElement | null>(null)
  const mapRef = useRef<MapLibreMap | null>(null)
  // The inner buttons by pin key, so selection restyles in place instead of
  // tearing down and rebuilding every marker.
  const buttonsRef = useRef(new Map<string, HTMLButtonElement>())
  const markersRef = useRef(new Map<string, Marker>())
  // What the camera was last fitted for, or null when the current map has
  // never been fitted. Scoped to the map's lifetime — see the teardown.
  const lastFitRef = useRef<string | null>(null)
  // Whether the map has finished its first load, and the camera move waiting
  // on it. Not `map.loaded()`: that also reports false whenever sources are
  // merely re-fetching tiles, so a fit issued during a tile window would be
  // deferred to a 'load' event that has already fired and will never fire
  // again — the fit would be dropped for good.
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
      // The map sits in a scrolling page, so the wheel must scroll the page
      // until the viewer asks for zoom with a modifier.
      cooperativeGestures: true,
      // Nothing here reads a bearing or pitch, and both only make pins
      // harder to hit.
      dragRotate: false,
      pitchWithRotate: false,
      touchPitch: false,
    })
    map.addControl(new NavigationControl({ showCompass: false }), 'top-right')
    // Tile and style failures are reported here rather than thrown; the pins
    // still render over the background, so log and carry on.
    map.on('error', (e) => console.warn('map error', e.error))
    // A click that reaches the canvas missed every pin (markers stop their
    // own clicks), so it means "dismiss the card".
    map.on('click', () => onSelectRef.current(null))
    // The only moment the deferral below is waiting for: before it, the map
    // has no style or measured viewport to compute a camera against.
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
      // Everything below describes the camera of the map being torn down.
      // Carrying it into the next one made the fit effect see its own key
      // already recorded and skip the fit, which left the replacement map
      // stuck on the world view — exactly what a StrictMode double-mount or
      // a route re-entry produces.
      lastFitRef.current = null
      loadedRef.current = false
      pendingFitRef.current = null
    }
  }, [])

  // Rebuild the marker set whenever the pins change. Markers are keyed, so a
  // refetch that returns the same pins reuses them and the viewer sees no
  // flicker.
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
        // Same coordinate, possibly a different number of events now.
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
        // Keep it off the canvas: maplibre's own map-level click listener
        // would otherwise read this as a background click and deselect.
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

  // Frame the pins. Keyed on `fitToken` — what the viewer asked to see —
  // rather than on the pins themselves: the camera moves when they change a
  // filter, and a background refetch under unchanged filters never yanks a
  // camera they have panned, even if the data shifted the bounding box.
  // Pins arriving for the first time still fit, because an empty map is not
  // recorded as having been fitted. The first fit is instant; later ones ease,
  // because by then they are the visible result of changing a filter.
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
    // The very first fit lands in the same commit as the map's construction,
    // before it has a style or a measured viewport to compute a camera
    // against — issued then, the move is silently dropped and the map stays
    // on the world view no matter how tightly the pins cluster. Queue it for
    // the load instead, replacing any fit already queued.
    if (loadedRef.current) run()
    else pendingFitRef.current = run
  }, [bounds, fitToken, pinsStale])

  // Selection is pure presentation on an already-mounted marker.
  useEffect(() => {
    for (const [key, button] of buttonsRef.current) {
      const selected = key === selectedKey
      button.className = `${MARKER_BASE} ${MARKER_INTERACTIVE} ${
        selected ? MARKER_SELECTED : MARKER_IDLE
      }`
      button.setAttribute('aria-pressed', String(selected))
      // Lift the selected pin out of the overlapping cluster around it.
      const marker = markersRef.current.get(key)
      if (marker) marker.getElement().style.zIndex = selected ? '2' : ''
    }
  }, [selectedKey, pins])

  return <div ref={containerRef} className={className} />
}
