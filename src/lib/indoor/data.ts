import type { FeatureCollection } from 'geojson'
import { buildVenue, type GridFile, type Venue } from './core'
import { dataBase, loadEngine } from './engine'

// The venue files are served by Iulius Navigator (private, not in this repo). Same origin on the laptop.
// In dev, vite.config.ts proxies /nav to the local Iulius server (port 7790). nav.js (the engine) comes from the same server.

export type VenueData = { venue: Venue; geojson: FeatureCollection }

let pending: Promise<VenueData | null> | null = null

// Loads once per page. Any failure → null, and indoor mode simply doesn't appear.
export function loadVenue(): Promise<VenueData | null> {
  pending ??= (async () => {
    try {
      const base = dataBase().href
      const [g, j, nav] = await Promise.all([fetch(base + 'iulius-grid.json'), fetch(base + 'iulius-indoor.geojson'), loadEngine()])
      if (!g.ok || !j.ok) throw new Error(`HTTP ${g.status}/${j.status}`)
      const grid = (await g.json()) as GridFile
      const geojson = (await j.json()) as FeatureCollection
      return { venue: buildVenue(grid, geojson as unknown as Parameters<typeof buildVenue>[1], nav), geojson }
    } catch (e) {
      console.info('indoor data not available:', (e as Error).message)
      return null
    }
  })()
  return pending
}
