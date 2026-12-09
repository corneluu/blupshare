import type { FeatureCollection } from 'geojson'
import type { ExpressionSpecification, GeoJSONSource, Map as MlMap } from 'maplibre-gl'

// MapLibre layers for indoor mode.
// Only the chosen floor is drawn. 2D: fill + outlines + labels. 3D: the floor lifted to its real height
// (a cutaway). Extrusions can't go below 0 m, so every floor is lifted by BASE_M:
// basement 0 m, ground 5 m, first floor 11 m, roof terrace 17 m.
export type IndoorView = {
  geojson: FeatureCollection
  floors: { id: string; h: number }[]
  floor: string
  threeD: boolean
  dark: boolean
  route: [number, number][] | null
  turn?: [number, number] | null // guidance: the next turn, ringed on the route
}

const SRC = 'ind'
const ROUTE = 'ind-route'
const BASE_M = 5
const built = new WeakMap<MlMap, string>()

// some shops have no colour in the official map: '' would paint them black
const shopColor: ExpressionSpecification = ['to-color', ['get', 'culoare'], '#94a3b8']
const isFloor = (f: string): ExpressionSpecification => ['==', ['get', 'etaj'], f]
const tip = (t: string): ExpressionSpecification => ['==', ['get', 'tip'], t]

function clear(map: MlMap) {
  for (const l of map.getStyle()?.layers ?? []) if (l.id.startsWith('ind-')) map.removeLayer(l.id)
}

// Indoor 3D: the street map's 3D buildings (the mall itself is ~20 m tall) would hide our floors, because 3D layers
// share depth, and its shop icons float over the mall. Hide both while indoor 3D is on; show only what we hid.
const hidden = new WeakMap<MlMap, Set<string>>()
function hideStreetLayers(map: MlMap, hide: boolean) {
  const set = hidden.get(map) ?? new Set<string>()
  hidden.set(map, set)
  for (const l of map.getStyle()?.layers ?? []) {
    if (l.id.startsWith('ind-') || !(l.type === 'fill-extrusion' || (l.type === 'symbol' && /poi/.test(l.id)))) continue
    const vis = map.getLayoutProperty(l.id, 'visibility') ?? 'visible'
    if (hide && vis !== 'none') {
      map.setLayoutProperty(l.id, 'visibility', 'none')
      set.add(l.id)
    } else if (!hide && set.has(l.id)) {
      map.setLayoutProperty(l.id, 'visibility', 'visible')
      set.delete(l.id)
    }
  }
}

// Safe to call any time: before the style is ready it does nothing, and 'style.load' calls it again.
export function syncIndoor(map: MlMap, v: IndoorView | null) {
  try {
    sync(map, v)
  } catch {
    built.set(map, '')
  }
}

function sync(map: MlMap, v: IndoorView | null) {
  const key = v ? `${v.floor}|${v.threeD}|${v.dark}` : ''
  hideStreetLayers(map, !!v?.threeD)

  if (!v) {
    if (built.get(map)) {
      clear(map)
      built.set(map, '')
    }
    return
  }
  if (!map.getSource(SRC)) {
    map.addSource(SRC, { type: 'geojson', data: v.geojson })
    built.set(map, '') // a new style dropped our layers
  }
  if (!map.getSource(ROUTE)) map.addSource(ROUTE, { type: 'geojson', data: emptyLine() })
  ;(map.getSource(ROUTE) as GeoJSONSource).setData(v.route ? line(v.route, v.turn) : emptyLine())
  if (built.get(map) === key && map.getLayer('ind-route-line')) return
  clear(map)
  built.set(map, key)

  const ink = v.dark ? '#e2e8f0' : '#1e293b'
  const floorFill = v.dark ? '#1e293b' : '#f8fafc'
  if (v.threeD) {
    // cutaway: only the chosen floor, lifted to its height. Floors above would wash it out, floors below hide under its slab.
    const f = v.floors.find((x) => x.id === v.floor) ?? v.floors[0]
    const base = f.h + BASE_M
    map.addLayer({
      id: 'ind-3d-slab',
      type: 'fill-extrusion',
      source: SRC,
      filter: ['all', tip('etaj'), isFloor(f.id)],
      paint: { 'fill-extrusion-color': floorFill, 'fill-extrusion-base': base - 0.6, 'fill-extrusion-height': base, 'fill-extrusion-opacity': 1 },
    })
    map.addLayer({
      id: 'ind-3d-shops',
      type: 'fill-extrusion',
      source: SRC,
      filter: ['all', tip('magazin'), isFloor(f.id)],
      paint: { 'fill-extrusion-color': shopColor, 'fill-extrusion-base': base, 'fill-extrusion-height': base + 2.5, 'fill-extrusion-opacity': v.dark ? 0.45 : 0.6 },
    })
  } else {
    map.addLayer({ id: 'ind-floor', type: 'fill', source: SRC, filter: ['all', tip('etaj'), isFloor(v.floor)], paint: { 'fill-color': floorFill, 'fill-opacity': 1 } }) // opaque: hides the street map's shop names
    map.addLayer({
      id: 'ind-shops',
      type: 'fill',
      source: SRC,
      filter: ['all', tip('magazin'), isFloor(v.floor)],
      // soft tint of the official category colour: the map stays calm, friends and the route stand out
      paint: { 'fill-color': shopColor, 'fill-opacity': v.dark ? 0.28 : 0.22 },
    })
    map.addLayer({
      id: 'ind-shops-line',
      type: 'line',
      source: SRC,
      filter: ['all', tip('magazin'), isFloor(v.floor)],
      paint: { 'line-color': shopColor, 'line-opacity': 0.7, 'line-width': 1 },
    })
    map.addLayer({
      id: 'ind-floor-line',
      type: 'line',
      source: SRC,
      filter: ['all', tip('etaj'), isFloor(v.floor)],
      paint: { 'line-color': ink, 'line-opacity': 0.5, 'line-width': 1.5 },
    })
  }
  map.addLayer({
    id: 'ind-route-line',
    type: 'line',
    source: ROUTE,
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': '#2563eb', 'line-width': 5, 'line-opacity': 0.9 },
  })
  map.addLayer({
    id: 'ind-route-end',
    type: 'circle',
    source: ROUTE,
    filter: ['all', ['==', ['geometry-type'], 'Point'], ['!', ['has', 'turn']]],
    paint: { 'circle-radius': 7, 'circle-color': '#2563eb', 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 3 },
  })
  map.addLayer({
    id: 'ind-route-turn',
    type: 'circle',
    source: ROUTE,
    filter: ['has', 'turn'],
    paint: { 'circle-radius': 12, 'circle-color': '#ffffff', 'circle-opacity': 0.9, 'circle-stroke-color': '#2563eb', 'circle-stroke-width': 4 },
  })
  map.addLayer({
    id: 'ind-labels',
    type: 'symbol',
    source: SRC,
    minzoom: 16.8,
    filter: ['all', tip('pin'), isFloor(v.floor)],
    layout: {
      'text-field': ['get', 'nume'],
      'text-font': ['Noto Sans Regular'], // the OpenFreeMap styles ship Noto Sans glyphs
      'text-size': ['interpolate', ['linear'], ['zoom'], 16.8, 9.5, 20, 13],
      'text-max-width': 7,
      'text-padding': 1,
    },
    paint: { 'text-color': v.dark ? '#cbd5e1' : '#334155', 'text-halo-color': floorFill, 'text-halo-width': 1.5 },
  })
}

const emptyLine = (): FeatureCollection => ({ type: 'FeatureCollection', features: [] })
// the route line + a dot where it ends
const line = (coords: [number, number][], turn?: [number, number] | null): FeatureCollection => ({
  type: 'FeatureCollection',
  features: [
    { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: coords } },
    { type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: coords[coords.length - 1] } },
    ...(turn ? [{ type: 'Feature' as const, properties: { turn: 1 }, geometry: { type: 'Point' as const, coordinates: turn } }] : []),
  ],
})
