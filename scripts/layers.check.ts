// Checks the indoor MapLibre layers against the official style spec (no browser needed):
// node scripts/layers.check.ts
import { readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import { syncIndoor, type IndoorView } from '../src/lib/indoor/layers.ts'

const req = createRequire(import.meta.url)
const spec = req('@maplibre/maplibre-gl-style-spec')
const dir = process.env.INDOOR_DATA_DIR ?? join(import.meta.dirname, '../../../Iulius Mall Navigator/02 App/public/data')
const geojson = existsSync(join(dir, 'iulius-indoor.geojson')) ? JSON.parse(readFileSync(join(dir, 'iulius-indoor.geojson'), 'utf8')) : { type: 'FeatureCollection', features: [] }

let bad = 0
for (const threeD of [false, true]) {
  const layers: { id: string }[] = [], sources: Record<string, unknown> = {}
  const map = {
    getStyle: () => ({ layers }),
    getLayer: (id: string) => layers.find((l) => l.id === id),
    removeLayer: (id: string) => layers.splice(layers.findIndex((l) => l.id === id), 1),
    getSource: (id: string) => (sources[id] ? { setData: (d: unknown) => ((sources[id] as { data: unknown }).data = d) } : undefined),
    addSource: (id: string, s: unknown) => (sources[id] = s),
    addLayer: (l: { id: string }) => layers.push(l),
    setPaintProperty: () => {},
  }
  const v: IndoorView = { geojson, floors: [{ id: 'demisol', h: -5 }, { id: 'parter', h: 0 }, { id: 'etaj', h: 6 }, { id: 'terasa', h: 12 }], floor: 'parter', threeD, dark: false, route: [[21.227, 45.766], [21.228, 45.7665]], turn: [21.2275, 45.766] }
  syncIndoor(map as never, v)
  const style = { version: 8, glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf', sources, layers }
  const errs = spec.validateStyleMin(style)
  console.log(threeD ? '3D' : '2D', layers.length, 'layers:', layers.map((l) => l.id).join(', '))
  for (const e of errs) console.log('  ERROR', e.message)
  bad += errs.length
  if (!layers.length) bad++
}
if (bad) process.exit(1)
console.log('style spec: ok')
