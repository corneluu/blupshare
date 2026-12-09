import { useEffect, useMemo, useRef, useState } from 'react'
import { supabase } from './supabase'

export type GeoState = 'off' | 'on' | 'denied' | 'unsupported'
type Fix = { lat: number; lng: number; accuracy: number; speed: number | null; t: number }
// A spot I picked myself inside a venue ("Sunt la X"); it is sent instead of GPS while set
export type IndoorFix = { lat: number; lng: number; venue: string; floor: string; t: number; acc?: number } // t: when I picked it
export type MyLoc = { lat: number; lng: number; accuracy: number; speed: number | null; updated_at: string; venue?: string | null; floor?: string | null }

const INDOOR_ACCURACY = 5 // metres: honest-ish for "next to shop X" (the step tracker passes its own spread)
const INDOOR_MIN_MS = 5000 // while walking indoors: at most one write per 5 s (a new floor goes out at once)

function distanceM(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const r = Math.PI / 180
  const x = (b.lng - a.lng) * r * Math.cos(((a.lat + b.lat) / 2) * r)
  const y = (b.lat - a.lat) * r
  return Math.hypot(x, y) * 6_371_000
}

// Migration 003 adds locations.venue/floor. Until it runs, PostgREST rejects those columns:
// then we send without them for the rest of the session.
let noIndoorCols = false
const isMissingColumn = (e: { code?: string; message: string }) => e.code === 'PGRST204' || e.code === '42703' || /venue|floor/.test(e.message)

// Sends my position while the page is open and `active` is true.
// shortcut: fixed 25 m / 60 s throttle + 2 min heartbeat; Phase 4 adds battery- and speed-aware rules
export function useGeoSharing(active: boolean, userId: string, shareSpeed: boolean, indoor: IndoorFix | null = null) {
  const speedOk = useRef(shareSpeed) // read at send time so toggling it doesn't restart the GPS watch
  const indoorRef = useRef(indoor)
  const sendRef = useRef<(() => void) | null>(null)
  useEffect(() => {
    speedOk.current = shareSpeed
  }, [shareSpeed])
  const [state, setState] = useState<GeoState>('off')
  const [gps, setGps] = useState<MyLoc | null>(null)

  useEffect(() => {
    if (!active || !supabase) return setState('off')
    if (!('geolocation' in navigator)) return setState('unsupported')
    const db = supabase
    let latest: Fix | null = null
    let sent: { lat: number; lng: number; t: number; key: string } | null = null
    const row = () => {
      const i = indoorRef.current
      if (i) return { lat: i.lat, lng: i.lng, accuracy: i.acc ?? INDOOR_ACCURACY, speed: null, venue: i.venue, floor: i.floor }
      if (!latest) return null
      return { lat: latest.lat, lng: latest.lng, accuracy: latest.accuracy, speed: speedOk.current ? latest.speed : null, venue: null, floor: null }
    }
    const send = () => {
      const r = row()
      if (!r) return
      sent = { lat: r.lat, lng: r.lng, t: Date.now(), key: `${r.venue}|${r.floor}` }
      const { venue, floor, ...plain } = r
      const up = (body: object) => db.from('locations').upsert({ user_id: userId, ...body })
      up(noIndoorCols ? plain : { ...plain, venue, floor }).then(({ error }) => {
        if (error && !noIndoorCols && isMissingColumn(error)) {
          noIndoorCols = true
          up(plain).then(({ error: e2 }) => e2 && console.warn('location upsert failed', e2.message))
        } else if (error) console.warn('location upsert failed', error.message)
      })
    }
    let trail: ReturnType<typeof setTimeout> | undefined // the last indoor move that the 5 s throttle held back
    const maybeSend = () => {
      const r = row()
      if (!r) return
      const key = `${r.venue}|${r.floor}`
      if (!sent || sent.key !== key) return send()
      const dt = Date.now() - sent.t
      if (dt > 60_000) return send()
      if (distanceM(sent, r) <= (indoorRef.current ? 2 : 25)) return
      if (!indoorRef.current || dt > INDOOR_MIN_MS) send()
      else {
        clearTimeout(trail)
        trail = setTimeout(maybeSend, INDOOR_MIN_MS - dt + 50)
      }
    }
    sendRef.current = maybeSend
    const watch = navigator.geolocation.watchPosition(
      (pos) => {
        const { latitude: lat, longitude: lng, accuracy, speed } = pos.coords
        latest = { lat, lng, accuracy, speed: Number.isFinite(speed) ? speed : null, t: Date.now() }
        setState('on')
        setGps({ lat, lng, accuracy, speed: latest.speed, updated_at: new Date().toISOString() })
        maybeSend()
      },
      (err) => setState(err.code === err.PERMISSION_DENIED ? 'denied' : 'off'),
      { enableHighAccuracy: true, maximumAge: 10_000, timeout: 30_000 },
    )
    maybeSend() // an indoor spot can be sent before the first GPS fix
    // watchPosition goes quiet when you stand still; this keeps "last seen" fresh
    const beat = setInterval(send, 120_000)
    return () => {
      navigator.geolocation.clearWatch(watch)
      clearInterval(beat)
      clearTimeout(trail)
      sendRef.current = null
    }
  }, [active, userId])

  // a new indoor spot (or leaving it) is sent right away
  const iKey = indoor ? `${indoor.venue}|${indoor.floor}|${indoor.lat}|${indoor.lng}|${indoor.acc ?? ''}` : ''
  useEffect(() => {
    indoorRef.current = indoor
    sendRef.current?.()
  }, [iKey]) // eslint-disable-line react-hooks/exhaustive-deps

  const me: MyLoc | null = useMemo(
    () =>
      indoor
        ? { lat: indoor.lat, lng: indoor.lng, accuracy: indoor.acc ?? INDOOR_ACCURACY, speed: null, updated_at: gps?.updated_at ?? new Date(indoor.t).toISOString(), venue: indoor.venue, floor: indoor.floor }
        : gps,
    [iKey, gps], // eslint-disable-line react-hooks/exhaustive-deps
  )
  return { state, me, gps }
}
