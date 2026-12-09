import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import type { Map as MlMap } from 'maplibre-gl'
import { read, remove, write } from '../store'
import { haversineM } from '../mapUtil'
import { floorOf, inRing, nearVenue, placePoint, route, type LngLat, type Place, type Route } from './core'
import { loadVenue, type VenueData } from './data'
import type { IndoorView } from './layers'

// Where I said I am ("Sunt la X"). Beats GPS while GPS is missing or still around the mall.
// `from`: where GPS put me when I picked the spot. Only moving far from there (and from the mall) drops it.
export type Manual = { venue: string; floor: string; lat: number; lng: number; label: string; t: number; from?: LngLat }
// where the step tracker says I am right now (replaces the picked spot's lat/lng while tracking); acc = metres
export type Track = LngLat & { acc: number }
export type Me = Manual & { acc?: number }
export type IndoorFriend = { id: string; name: string; lat: number; lng: number; venue?: string | null; floor?: string | null }
export type RouteTarget = { kind: 'friend'; id: string } | { kind: 'place'; place: Place }
export type RouteState = { route: Route; to: string } | { error: 'needWhere' | 'noRoute' } | { error: 'otherFloor'; to: string; floor: string }

const KEY = 'blup-indoor-manual'
const MAX_AGE = 3 * 3600_000
const ZOOM_ON = 16 // the mall fills about half a phone screen here
// GPS indoors jumps 100-200 m, and at home it says "home": so my picked spot wins over GPS until I really move:
// a good fix this far from where GPS was when I picked it, and this far from the mall
const LEAVE_M = 300

function loadManual(): Manual | null {
  try {
    const m = JSON.parse(read(KEY) ?? 'null') as Manual | null
    return m && Date.now() - m.t < MAX_AGE ? m : null
  } catch {
    return null
  }
}

type Args = {
  mapRef: RefObject<MlMap | null>
  gps: (LngLat & { accuracy: number }) | null
  friends: IndoorFriend[]
  dark: boolean
  threeD: boolean
}

export function useIndoor({ mapRef, gps, friends, dark, threeD }: Args) {
  const [data, setData] = useState<VenueData | null>(null)
  const [floor, setFloor] = useState('parter')
  const [manual, setManualState] = useState<Manual | null>(loadManual)
  const manualT = useRef(manual?.t)
  const [zoomedIn, setZoomedIn] = useState(false)
  const [target, setTarget] = useState<RouteTarget | null>(null)
  const [track, setTrack] = useState<Track | null>(null)
  const [origin, setOrigin] = useState<LngLat | null>(null) // where the drawn route starts; null = my picked spot
  const originRef = useRef<LngLat | null>(manual)

  useEffect(() => {
    let live = true
    loadVenue().then((d) => live && setData(d))
    return () => {
      live = false
    }
  }, [])

  // zoom ≥ 17 over the mall turns indoor mode on
  useEffect(() => {
    const map = mapRef.current
    if (!map || !data) return
    const f = () => {
      const c = map.getCenter()
      setZoomedIn(map.getZoom() >= ZOOM_ON && nearVenue(data.venue, { lat: c.lat, lng: c.lng }, 0))
    }
    map.on('moveend', f)
    f()
    return () => void map.off('moveend', f)
  }, [mapRef, data])

  const setManual = useCallback((m: Manual | null) => {
    setManualState(m)
    if (m?.t !== manualT.current) {
      // a new truth: the tracker restarts there and the route starts there too
      setTrack(null)
      setOrigin(null)
      originRef.current = m
    }
    manualT.current = m?.t
    if (m) write(KEY, JSON.stringify(m))
    else remove(KEY)
  }, [])

  const venue = data?.venue
  useEffect(() => {
    if (!manual || !venue || !gps || gps.accuracy > 100) return
    const here = { lat: gps.lat, lng: gps.lng }
    if (!manual.from) setManual({ ...manual, from: here }) // first good fix after picking
    else if (haversineM(here, manual.from) > LEAVE_M && !nearVenue(venue, here, LEAVE_M)) setManual(null) // I left
  }, [manual, venue, gps, setManual])

  const gpsInside = !!(venue && gps && inRing(venue.outline, gps.lng, gps.lat))
  // what I share and where my pin goes; null = plain GPS. While the step tracker runs, its position replaces the spot I picked.
  const me: Me | null = useMemo(() => (manual && track ? { ...manual, lat: track.lat, lng: track.lng, acc: track.acc } : manual), [manual, track])
  const active = !!venue && (zoomedIn || gpsInside || !!me)

  const imAt = useCallback(
    (p: Place) => {
      if (!venue) return
      const pt = placePoint(venue, p)
      const from = gps && gps.accuracy <= 100 ? { lat: gps.lat, lng: gps.lng } : undefined
      setManual({ venue: venue.id, floor: p.etaj, lat: pt.lat, lng: pt.lng, label: p.nume, t: Date.now(), from })
      setFloor(p.etaj)
      mapRef.current?.easeTo({ center: [pt.lng, pt.lat], zoom: Math.max(mapRef.current.getZoom(), 18), duration: 500 })
    },
    [venue, setManual, mapRef, gps],
  )

  // friends in this venue, with their floor
  const inside = useMemo(() => (venue ? friends.filter((f) => f.venue === venue.id && floorOf(venue, f.floor)) : []), [friends, venue])

  const from = origin ?? manual // not `me`: the route is re-planned when the tracker says so, not at every step
  const routeState: RouteState | null = useMemo(() => {
    if (!venue || !target) return null
    if (!manual || !from) return { error: 'needWhere' }
    let to: LngLat, toFloor: string, name: string
    if (target.kind === 'place') {
      to = placePoint(venue, target.place)
      toFloor = target.place.etaj
      name = target.place.nume
    } else {
      const f = inside.find((x) => x.id === target.id)
      if (!f) return { error: 'noRoute' }
      to = f
      toFloor = f.floor!
      name = f.name
    }
    if (toFloor !== manual.floor) return { error: 'otherFloor', to: name, floor: floorOf(venue, toFloor)!.nume }
    const r = route(venue, manual.floor, from, to)
    return r ? { route: r, to: name } : { error: 'noRoute' }
  }, [venue, target, manual, from, inside])

  // a new route: show my floor and the whole route once (later moves don't fight the user's panning)
  const fitted = useRef<RouteTarget | null>(null)
  useEffect(() => {
    const map = mapRef.current
    if (!map || !manual || !target || fitted.current === target || !routeState || !('route' in routeState)) return
    fitted.current = target
    setFloor(manual.floor) // eslint-disable-line react-hooks/set-state-in-effect -- the route is drawn on my floor
    const xs = routeState.route.line.map((p) => p.lng), ys = routeState.route.line.map((p) => p.lat)
    map.fitBounds(
      [
        [Math.min(...xs), Math.min(...ys)],
        [Math.max(...xs), Math.max(...ys)],
      ],
      { padding: { top: 170, bottom: 190, left: 50, right: 80 }, maxZoom: 19, duration: 600 },
    )
  }, [mapRef, manual, target, routeState])

  const view: IndoorView | null = useMemo(
    () =>
      active && data
        ? {
            geojson: data.geojson,
            floors: data.venue.floors.map((f) => ({ id: f.id, h: f.h })),
            floor,
            threeD,
            dark,
            route: routeState && 'route' in routeState && floor === manual?.floor ? routeState.route.line.map((p) => [p.lng, p.lat] as [number, number]) : null,
          }
        : null,
    [active, data, floor, threeD, dark, routeState, manual],
  )

  // the step tracker moved me; replan the route only when not guiding and I am > 4 m from where it starts
  const moveTrack = useCallback((p: Track, replan: boolean) => {
    setTrack(p)
    if (replan && originRef.current && haversineM(p, originRef.current) > 4) {
      originRef.current = p
      setOrigin(p)
    }
  }, [])
  const reroute = useCallback((p: LngLat) => {
    originRef.current = p
    setOrigin(p)
  }, [])

  const floorName = useCallback((id: string | null | undefined) => (venue ? floorOf(venue, id)?.nume : undefined), [venue])

  return { venue, active, view, floor, setFloor, manual, me, setManual, imAt, inside, target, setTarget, routeState, floorName, moveTrack, reroute, mapRef }
}
