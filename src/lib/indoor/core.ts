// Indoor mode: pure logic, no DOM, no React (tested with `node scripts/indoor.test.ts`).
// The venue data (shop outlines, corridor grid) is NOT in this repo: it is loaded at runtime from
// VITE_INDOOR_DATA_URL (see data.ts). Grid routing (A*, smoothing) is Iulius Navigator's nav.js, loaded at runtime (engine.ts).

import type { Engine } from './engine'

export type Affine = [number, number, number, number, number, number] // SVG-style [a b c d e f]
export type Floor = { id: string; nume: string; h: number; toGeo: Affine; unitatiPeMetru: number; rle: number[] }
export type GridFile = { venue: string; cell: number; w: number; h: number; floors: Floor[]; georef?: { rmsM: number; maxM: number } }
export type Grid = { w: number; h: number; cell: number; free: Uint8Array }
export type XY = { x: number; y: number }
export type LngLat = { lng: number; lat: number }
export type Place = { cod: string; nume: string; categorie: string; etaj: string; x: number; y: number; lng: number; lat: number; key: string }
export type Ring = [number, number][]

export type Venue = {
  id: string
  nav: Engine
  floors: (Floor & { grid: Grid; fromGeo: Affine })[]
  places: Place[]
  outline: Ring // the biggest floor outline, in lng/lat: "am I in the mall?"
  bbox: [number, number, number, number] // w s e n
}

// ─── text ───
export const norm = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .trim()

// ─── affine ───
export const apply = (m: Affine, x: number, y: number): [number, number] => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]
export function invert(m: Affine): Affine {
  const det = m[0] * m[3] - m[1] * m[2]
  const a = m[3] / det, b = -m[1] / det, c = -m[2] / det, d = m[0] / det
  return [a, b, c, d, -(a * m[4] + c * m[5]), -(b * m[4] + d * m[5])]
}

// ─── geometry ───
export function inRing(r: Ring, lng: number, lat: number) {
  let inside = false
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const [xi, yi] = r[i], [xj, yj] = r[j]
    if (yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside
  }
  return inside
}
export function nearVenue(v: Venue, p: LngLat, marginM: number) {
  const dLat = marginM / 110_574, dLng = marginM / (111_320 * Math.cos((p.lat * Math.PI) / 180))
  const [w, s, e, n] = v.bbox
  return p.lng > w - dLng && p.lng < e + dLng && p.lat > s - dLat && p.lat < n + dLat
}

// ─── grid ───
export function decodeRle(rle: number[], size: number) {
  const free = new Uint8Array(size)
  let i = 0
  rle.forEach((n, k) => {
    if (k % 2) free.fill(1, i, i + n)
    i += n
  })
  return free
}
// ─── venue ───
type Feature = { properties: Record<string, string | number>; geometry: { type: string; coordinates: unknown } }
export function buildVenue(grid: GridFile, geo: { features: Feature[] }, nav: Engine): Venue {
  const floors = grid.floors.map((f) => ({
    ...f,
    grid: { w: grid.w, h: grid.h, cell: grid.cell, free: decodeRle(f.rle, grid.w * grid.h) },
    fromGeo: invert(f.toGeo),
  }))
  const places: Place[] = []
  let outline: Ring = []
  let area = 0
  for (const ft of geo.features) {
    const p = ft.properties
    if (p.tip === 'pin') {
      const [lng, lat] = ft.geometry.coordinates as [number, number]
      const fl = floors.find((f) => f.id === p.etaj)
      const nm = String(p.nume)
      places.push({ cod: String(p.cod), nume: nm, categorie: String(p.categorie), etaj: String(p.etaj), x: +p.x, y: +p.y, lng, lat, key: norm(`${nm} ${p.categorie} ${fl?.nume ?? ''}`) })
    } else if (p.tip === 'etaj') {
      const r = (ft.geometry.coordinates as Ring[])[0]
      const b = bboxOf(r), a = (b[2] - b[0]) * (b[3] - b[1])
      if (a > area) {
        area = a
        outline = r
      }
    }
  }
  return { id: grid.venue, nav, floors, places, outline, bbox: bboxOf(outline) }
}
function bboxOf(r: Ring): [number, number, number, number] {
  let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity
  for (const [x, y] of r) {
    w = Math.min(w, x)
    e = Math.max(e, x)
    s = Math.min(s, y)
    n = Math.max(n, y)
  }
  return [w, s, e, n]
}

// "sunt la X": every word must match (no diacritics), name matches first
// names starting with the first word first, then places on `floor` (where I am), then A→Z
export function search(v: Venue, q: string, limit = 30, floor?: string | null) {
  const words = norm(q).split(/\s+/).filter(Boolean)
  if (!words.length) return []
  return v.places
    .filter((p) => words.every((w) => p.key.includes(w)))
    .sort(
      (a, b) =>
        +!norm(a.nume).startsWith(words[0]) - +!norm(b.nume).startsWith(words[0]) ||
        +(a.etaj !== floor) - +(b.etaj !== floor) ||
        a.nume.localeCompare(b.nume, 'ro'),
    )
    .slice(0, limit)
}

export const floorOf = (v: Venue, id: string | null | undefined) => v.floors.find((f) => f.id === id)
export function toSvg(v: Venue, floor: string, p: LngLat): XY | null {
  const f = floorOf(v, floor)
  if (!f) return null
  const [x, y] = apply(f.fromGeo, p.lng, p.lat)
  return { x, y }
}
export function toLngLat(v: Venue, floor: string, p: XY): LngLat {
  const [lng, lat] = apply(floorOf(v, floor)!.toGeo, p.x, p.y)
  return { lng, lat }
}

// a shop pin moved onto the nearest corridor (big shops have their pin in the middle of the shop)
export function placePoint(v: Venue, p: Place): LngLat {
  const f = floorOf(v, p.etaj)!
  const c = v.nav.nearestFree(f.grid, p.x, p.y) ?? { x: p.x, y: p.y }
  return toLngLat(v, p.etaj, c)
}

export type Route = { line: LngLat[]; pts: XY[]; floor: string; meters: number; minutes: number } // pts: smoothed path in SVG units
export function route(v: Venue, floor: string, a: LngLat, b: LngLat): Route | null {
  const f = floorOf(v, floor)
  const sa = toSvg(v, floor, a), sb = toSvg(v, floor, b)
  if (!f || !sa || !sb) return null
  const raw = v.nav.astar(f.grid, sa, sb)
  if (!raw) return null
  const pts = v.nav.smoothPath(f.grid, raw)
  const meters = v.nav.pathLength(pts) / f.unitatiPeMetru
  return { line: pts.map((p) => toLngLat(v, floor, p)), pts, floor, meters, minutes: Math.max(1, Math.round(meters / 1.3 / 60)) }
}
