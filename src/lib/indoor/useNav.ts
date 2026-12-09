import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { useLang, type TKey } from '../i18n'
import { useToast } from '../toast'
import { toLngLat, toSvg } from './core'
import { apiBase } from './engine'
import { NavSession, type Io, type View } from './session'
import { Voice } from './voice'
import type { useIndoor } from './useIndoor'
import type { IndoorView } from './layers'

type Indoor = ReturnType<typeof useIndoor>

const NONE: View = { supported: false, tracking: false, guiding: false, ins: null, remainM: 0, turn: null, arrive: null, muted: false, stepM: 0, stepN: 0, stepSd: 0, bias: null, biasSd: 0, zones: 0, share: true }
const noop = () => () => {}

// Step tracking + learning + guidance + voice for the indoor mode (the engine is nav.js, see session.ts).
// Wires one NavSession to useIndoor: my "Sunt la X" fixes in, the tracked position and reroutes out.
export function useNav(indoor: Indoor) {
  const { venue, manual, routeState, target, moveTrack, reroute, setTarget, mapRef } = indoor
  const { t } = useLang()
  const toast = useToast()
  // always-current callbacks for the session's io (a plain object, so the session never goes stale)
  const [live] = useState(() => ({ t, toast, moveTrack, reroute, setTarget }))
  useEffect(() => void Object.assign(live, { t, toast, moveTrack, reroute, setTarget }))

  const session = useMemo(() => {
    if (!venue) return null
    const io: Io = {
      api: apiBase(),
      pos: (p) => live.moveTrack({ ...toLngLat(venue, p.floor, p), acc: p.acc }, !p.guiding),
      reroute: (floor, p) => live.reroute(toLngLat(venue, floor, p)),
      arrived: () => live.setTarget(null),
      toast: (k: TKey, v) => live.toast(live.t(k, v)),
      buzz: (p) => navigator.userActivation?.hasBeenActive !== false && navigator.vibrate?.(p),
    }
    return new NavSession(venue, io, new Voice())
  }, [venue, live])

  useEffect(() => {
    session?.start()
    return () => session?.dispose()
  }, [session])

  // a new truth ("Sunt la X", the arrival "Da", or the spot restored after a reload) restarts the tracker there; no spot → no tracking
  const fixKey = manual ? `${manual.venue}|${manual.floor}|${manual.t}|${manual.lat}|${manual.lng}` : ''
  useEffect(() => {
    if (!session || !venue) return
    if (!manual) return session.stopTracking()
    const p = toSvg(venue, manual.floor, manual)
    if (p) session.fix(manual.floor, p)
  }, [fixKey, session]) // eslint-disable-line react-hooks/exhaustive-deps

  // the planned route (or none) goes to the session, which builds the turns
  useEffect(() => {
    if (!session) return
    if (routeState && 'route' in routeState && target) {
      const r = routeState.route
      session.setRoute({
        pts: r.pts,
        floor: r.floor,
        dest: target.kind === 'place' ? { name: target.place.nume, place: target.place, key: `p${target.place.etaj}${target.place.cod}` } : { name: routeState.to, key: `f${target.id}` },
      })
    } else session.setRoute(null)
  }, [session, routeState, target])

  const view = useSyncExternalStore(session?.subscribe ?? noop, session?.getView ?? (() => NONE))

  // while guiding the map follows me
  const me = indoor.me
  const guiding = view.guiding
  useEffect(() => {
    if (guiding && me) mapRef.current?.easeTo({ center: [me.lng, me.lat], duration: 400 })
  }, [guiding, me?.lat, me?.lng]) // eslint-disable-line react-hooks/exhaustive-deps

  // indoor map view + the ringed next turn
  const mapView: IndoorView | null = useMemo(() => {
    const v = indoor.view
    if (!v || !venue || !view.turn || view.turn.floor !== v.floor) return v
    const p = toLngLat(venue, view.turn.floor, view.turn)
    return { ...v, turn: [p.lng, p.lat] }
  }, [indoor.view, venue, view.turn])

  return { s: session, view, mapView }
}
