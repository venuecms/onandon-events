import type { MapOptions } from 'maplibre-gl'

// The basemap. maplibre is imported for its types only here — the value
// import lives in the lazily-loaded map component, so this module stays free
// of the renderer and can be read by anything.

// Esri's Dark Gray Canvas, served without an API key. It is drawn as a
// backdrop for data rather than as a map to read on its own, which is exactly
// what a field of pins wants, and it is already in the register of the App
// View v0 theme.
//
// Not CARTO's dark_all, the obvious first choice: it now stamps
// "API KEY REQUIRED" across every tile served without one.
// Not a hosted vector style.json either — keeping the style inline means the
// whole definition lives in this file (no second endpoint that can change
// shape underneath us, no glyph or sprite fetches, since pins are DOM markers
// and the style has no text layers of its own).
const ESRI_CANVAS =
  'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas'

// Base and labels ship as separate services so that labels can sit at full
// strength over a dimmed base.
const BASE_TILES = `${ESRI_CANVAS}/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}`
const LABEL_TILES = `${ESRI_CANVAS}/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}`

// The service stops here; maplibre overzooms past it rather than going blank.
const MAX_TILE_ZOOM = 16

// Requesting tiles carries the provider's attribution obligation; the map
// mounts an AttributionControl that renders this.
export const ATTRIBUTION =
  'Tiles <a href="https://www.esri.com" target="_blank" rel="noreferrer">© Esri</a> — Esri, HERE, Garmin, <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">© OpenStreetMap</a> contributors, and the GIS user community'

// Matches --background in styles.css. It shows through the base tiles (see
// raster-opacity) to pull Esri's neutral grey toward the theme's green-black,
// and it backs the map wherever a tile is missing or still loading so gaps
// read as background rather than as a white flash.
const BACKGROUND = '#131c1c'

// Where the camera sits when there are no pins to frame: the whole world,
// rather than an arbitrary city that would read as a failed location guess.
export const FALLBACK_CAMERA = { center: [0, 25] as [number, number], zoom: 1 }

// Zoom to stop at when fitting the pins, so a single pin — a zero-area
// bounding box — lands at neighbourhood scale instead of maximum zoom.
export const FIT_MAX_ZOOM = 13

export const FIT_PADDING = 56

export function darkBasemapStyle(): MapOptions['style'] {
  return {
    version: 8,
    sources: {
      basemap: {
        type: 'raster',
        tiles: [BASE_TILES],
        tileSize: 256,
        maxzoom: MAX_TILE_ZOOM,
        attribution: ATTRIBUTION,
      },
      labels: {
        type: 'raster',
        tiles: [LABEL_TILES],
        tileSize: 256,
        maxzoom: MAX_TILE_ZOOM,
      },
    },
    layers: [
      {
        id: 'background',
        type: 'background',
        paint: { 'background-color': BACKGROUND },
      },
      {
        id: 'basemap',
        type: 'raster',
        source: 'basemap',
        paint: {
          // Esri's canvas is a mid grey, several stops lighter than the
          // theme. Pulling the top of its range down and letting the themed
          // background show through brings it to the page's near-black,
          // which is also what makes white pins read as pins.
          'raster-opacity': 0.55,
          'raster-brightness-max': 0.45,
          'raster-saturation': -0.25,
        },
      },
      // Place names stay bright: dimming them along with the base is what
      // turns a dark basemap into an unreadable one.
      {
        id: 'labels',
        type: 'raster',
        source: 'labels',
        paint: { 'raster-opacity': 0.9 },
      },
    ],
  }
}
