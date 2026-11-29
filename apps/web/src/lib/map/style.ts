import type { MapOptions } from 'maplibre-gl'

// maplibre is a type import only, so this module stays free of the renderer.
// Esri's canvas needs no API key; CARTO stamps "API KEY REQUIRED" on unkeyed tiles.
const ESRI_CANVAS =
  'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas'

const BASE_TILES = `${ESRI_CANVAS}/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}`
const LABEL_TILES = `${ESRI_CANVAS}/World_Light_Gray_Reference/MapServer/tile/{z}/{y}/{x}`

// The service stops here; maplibre overzooms past it rather than going blank.
const MAX_TILE_ZOOM = 16

type AttributionPart = string | { text: string; href: string }

const ATTRIBUTION_PARTS: readonly AttributionPart[] = [
  'Tiles ',
  { text: '© Esri', href: 'https://www.esri.com' },
  ' — Esri, HERE, Garmin, ',
  {
    text: '© OpenStreetMap',
    href: 'https://www.openstreetmap.org/copyright',
  },
  ' contributors, and the GIS user community',
]

export const ATTRIBUTION = ATTRIBUTION_PARTS.map((part) =>
  typeof part === 'string'
    ? part
    : `<a href="${part.href}" target="_blank" rel="noreferrer">${part.text}</a>`,
).join('')

// Matches --background in styles.css.
const BACKGROUND = '#fafafa'

const BASE_OPACITY = 0.72
const BASE_BRIGHTNESS_MAX = 1
const BASE_SATURATION = -0.25
const LABEL_OPACITY = 0.9

export const FALLBACK_CAMERA = { center: [0, 25] as [number, number], zoom: 1 }

// So a single pin (a zero-area box) lands at neighbourhood scale.
export const FIT_MAX_ZOOM = 13

export const FIT_PADDING = 56

export function basemapStyle(): MapOptions['style'] {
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
          'raster-opacity': BASE_OPACITY,
          'raster-brightness-max': BASE_BRIGHTNESS_MAX,
          'raster-saturation': BASE_SATURATION,
        },
      },
      {
        id: 'labels',
        type: 'raster',
        source: 'labels',
        paint: { 'raster-opacity': LABEL_OPACITY },
      },
    ],
  }
}
