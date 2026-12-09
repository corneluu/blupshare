import { useEffect, useMemo, useRef, useState } from 'react'
import { createWalker } from '../lib/indoor/walker'
import { useNav } from '../lib/indoor/useNav'
import type { Map as MlMap } from 'maplibre-gl'
import MapView, { type Pin } from '../components/MapView'
import MapControls from '../components/MapControls'
import IndoorPanel from '../components/IndoorPanel'
import { styleUrl } from '../lib/mapPrefs'
import { placePoint } from '../lib/indoor/core'
import { useIndoor, type IndoorFriend } from '../lib/indoor/useIndoor'

// DEV ONLY (`npm run dev`, then /blupshare/?demo=1): indoor mode with two fake friends, no login, no Supabase.
// "Simulează mersul" (after a route): a synthetic walker sends compass + steps through the real pipeline (tracker, guidance, learning, voice).
// Options: ?sim=4 (speed ×), &pas=0.8 (real step, m), &bias=12 (compass bias, °), &noise=8 (compass noise, °). State for debugging: window.__blup.
// App.tsx only imports this behind import.meta.env.DEV, so it is not in the production bundle.
const FAKE = [
  { id: 'ana', name: 'Ana', color: '#F472B6', emoji: '🦊', shop: /zara/i, floor: 'parter' },
  { id: 'mihai', name: 'Mihai', color: '#34D399', emoji: '🐸', shop: /cinema/i, floor: 'etaj' },
]

export default function IndoorDemo({ dark }: { dark: boolean }) {
  const mapRef = useRef<MlMap | null>(null)
  const burstRef = useRef<((fromId: string, emoji: string) => void) | null>(null)
  const [threeD, setThreeD] = useState(false)
  const [friends, setFriends] = useState<IndoorFriend[]>([])
  const indoor = useIndoor({ mapRef, gps: null, friends, dark, threeD })
  const nav = useNav(indoor)
  const { venue } = indoor
  const [sim, setSim] = useState<string | null>(null) // HUD text while the walker runs
  const walker = useRef<number>(0)
  const q = useMemo(() => new URLSearchParams(location.search), [])
  const num = (k: string, d: number) => (Number.isFinite(parseFloat(q.get(k) ?? '')) ? parseFloat(q.get(k)!) : d)
  const rs = indoor.routeState

  function walk() {
    const s = nav.s
    if (walker.current) {
      clearInterval(walker.current)
      walker.current = 0
      return setSim(null)
    }
    if (!s || !rs || !('route' in rs)) return
    if (!nav.view.guiding) s.startGuide()
    const speed = num('sim', 4)
    const w = createWalker(s, rs.route.pts.map((p) => ({ ...p })), rs.route.floor, { pas: num('pas', 0.8), bias: num('bias', 12), noise: num('noise', 8) })
    const place = indoor.target?.kind === 'place' ? indoor.target.place : null
    const dest = rs.route.pts.at(-1)!
    let end = 0
    walker.current = window.setInterval(() => {
      w.tick(100 * speed)
      const t = w.truth(), e = s.pos ? Math.hypot(s.pos.x - t.x, s.pos.y - t.y) / w.u : NaN
      setSim(`sim: ${w.w.steps} pași · eroare ${e.toFixed(1)} m · pas învățat ${s.eng.stepLengthAt(s.learn).toFixed(2)} m`)
      if (w.w.done && !end) end = window.setTimeout(() => {
        // arrived for real: answer "Da" to "Ești la X?" (or pick the shop, if guidance did not get there first)
        if (s.pos) (window as unknown as { __blup: Record<string, unknown> }).__blup.lastErrM = Math.hypot(s.pos.x - dest.x, s.pos.y - dest.y) / w.u
        clearInterval(walker.current)
        walker.current = 0
        const a = nav.view.arrive ?? place
        if (a) indoor.imAt(a)
        setSim(null)
      }, 800)
    }, 100)
  }
  useEffect(() => {
    ;(window as unknown as { __blup: unknown }).__blup = { indoor, nav, session: nav.s, lastErrM: undefined }
  })
  useEffect(() => () => clearInterval(walker.current), [])

  useEffect(() => {
    mapRef.current?.jumpTo({ center: [21.2283, 45.7664], zoom: 17.5 })
  }, [])

  useEffect(() => {
    if (!venue) return
    const list = FAKE.flatMap((f) => {
      const p = venue.places.find((x) => x.etaj === f.floor && f.shop.test(x.nume))
      return p ? [{ id: f.id, name: f.name, ...placePoint(venue, p), venue: venue.id, floor: p.etaj }] : []
    })
    setFriends(list) // eslint-disable-line react-hooks/set-state-in-effect -- demo data appears once the venue loads
  }, [venue])

  const pins: Pin[] = useMemo(() => {
    const out: Pin[] = friends.map((f) => {
      const meta = FAKE.find((x) => x.id === f.id)!
      return {
        id: f.id, lat: f.lat, lng: f.lng, color: meta.color, label: f.name, initial: f.name[0], emoji: meta.emoji,
        activity: null, ago: 'demo', isMe: false, stale: false,
        floorTag: indoor.active ? indoor.floorName(f.floor)?.slice(0, 1) : null,
        dim: indoor.active && f.floor !== indoor.floor,
      }
    })
    const me = indoor.me
    if (me)
      out.push({
        id: 'me', lat: me.lat, lng: me.lng, color: '#38BDF8', label: 'tu', initial: 'T', emoji: null, activity: null, ago: 'acum', isMe: true, stale: false,
        floorTag: indoor.floorName(me.floor)?.slice(0, 1), dim: false,
      })
    return out
  }, [friends, indoor])

  return (
    <div className="relative h-full overflow-hidden">
      <MapView
        pins={pins}
        meeting={null}
        styleUrl={styleUrl('auto', dark)}
        threeD={threeD}
        showNames
        accuracy={indoor.me?.acc ? { lat: indoor.me.lat, lng: indoor.me.lng, r: indoor.me.acc } : null}
        picking={false}
        onPick={() => {}}
        onReact={() => {}}
        fitKey={undefined}
        mapRef={mapRef}
        burstRef={burstRef}
        indoor={nav.mapView}
        onPinTap={(id) => {
          const f = friends.find((x) => x.id === id)
          if (indoor.active && f?.floor && f.floor !== indoor.floor) indoor.setFloor(f.floor)
        }}
      />
      <div className="pointer-events-none absolute top-[calc(max(env(safe-area-inset-top),12px)+64px)] right-3">
        <MapControls mapRef={mapRef} threeD={threeD} onToggle3D={() => setThreeD(!threeD)} onFit={() => {}} onMe={() => {}} canFit={false} canMe={false} />
      </div>
      <div className="absolute top-3 left-3 rounded-full bg-amber-400 px-3 py-1 text-xs font-bold text-black">DEMO interior</div>
      {indoor.active && <IndoorPanel indoor={indoor} nav={nav} />}
      {indoor.active && rs && 'route' in rs && (
        <div className="absolute right-3 bottom-4 flex max-w-[60vw] flex-col items-end gap-1">
          {sim && <div className="rounded-xl bg-amber-400 px-2 py-1 text-[11px] font-bold text-black">{sim}</div>}
          <button onClick={walk} className="min-h-11 rounded-full bg-amber-400 px-4 text-sm font-bold text-black shadow-lg">
            {sim ? 'Oprește simularea' : 'Simulează mersul'}
          </button>
        </div>
      )}
    </div>
  )
}
