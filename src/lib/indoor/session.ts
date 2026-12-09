// One indoor navigation session: steps + compass → particle filter on the floor's corridor grid → position;
// per-user learning + the shared compass map; route guidance + voice. Everything numeric is Iulius Navigator's nav.js
// (venue.nav); this file is the glue, ported from Iulius app.js (onStep, matchStep, learn*, guideTick, announce).
// No React; the sensor events come in through onOrient/onMotion (or from the dev walker sim through onOrient/onStep).
// Positions are SVG units of the current floor; `u` = SVG units per metre of that floor (floor.unitatiPeMetru).
import type { Place, Venue, XY } from './core.ts'
import type { Engine, Learner, OrientEvent, Pf, RouteHist, Maneuver } from './engine.ts'
import { guideStep, newGuide } from './guide.ts'
import type { Speaker } from './voice.ts'
import { read, write } from '../store.ts'
import type { TKey } from '../i18n.tsx'

export type Dest = { name: string; place?: Place; key: string } // key: same key = same route target (spoken turns stay "said" across reroutes)
export type RouteIn = { pts: XY[]; floor: string; dest: Dest }
export type View = {
  supported: boolean
  tracking: boolean
  guiding: boolean
  ins: { type: string; main: string; sub: string; then: string; now: boolean } | null
  remainM: number
  turn: { floor: string; x: number; y: number } | null // the next turn, for the map ring
  arrive: Place | null // "Ești la X?"
  muted: boolean
  stepM: number
  stepN: number
  stepSd: number
  bias: number | null // null = nothing learned yet
  biasSd: number
  zones: number
  share: boolean
}
export type Io = {
  api: string // …/api/ of the Iulius server (learn)
  pos(p: { floor: string; x: number; y: number; acc: number; guiding: boolean }): void // every new position; acc in metres
  reroute(floor: string, p: XY): void
  arrived(): void // route finished: drop the target
  toast(key: TKey, vars?: Record<string, string | number>): void
  buzz(p: number | number[]): void
}

const K = { learn: 'blup-indoor-learn', lid: 'blup-indoor-lid', share: 'blup-indoor-share' }
const STEP0 = 0.7, BIAS0 = 6.5 // starting step length (m) and map north offset (°), from Iulius Navigator's config
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))
const cleanName = (n: string) => n.replace(/\s*\((demisol|parter|etaj|terasa)\)\s*$/i, '')

export class NavSession {
  readonly venue: Venue
  readonly eng: Engine
  learn: Learner
  private io: Io
  private voice: Speaker
  private rnd: () => number
  private lid: string
  private share = read(K.share) !== '0'
  // position
  floor: string | null = null
  pos: XY | null = null
  heading: number | null = null
  acc = 1 // metres: spread of the particle cloud
  private pf: Pf | null = null
  private T: { x: number; y: number; floor: string } | null = null // last truth fix
  private steps = 0
  private headings: number[] = []
  private stepTs: number[] = []
  private guided = false
  // sensors
  private tracking = false
  private orientEvt: string | null = null
  private stepDet: ReturnType<Engine['createStepDetector']>
  private wake: WakeLockSentinel | null = null
  // route + guidance
  private route: { pts: XY[]; floor: string; maneuvers: Maneuver[]; dest: Dest } | null = null
  private g = newGuide()
  private lastIns: View['ins'] = null
  private remainM = 0
  private turnPt: XY | null = null
  private arrive: Place | null = null
  private arriveT: ReturnType<typeof setTimeout> | undefined
  private rh: { path: XY[]; cum: number[]; hist: RouteHist[] } | null = null
  // learning
  private shared = new Map<string, number>()
  private aq = new Map<string, { floor: string; cellX: number; cellY: number; s: number; c: number; w: number }>()
  private lastPost = 0
  private lmT = -1e9
  private lmL: number
  private lmB: number
  private timers: ReturnType<typeof setInterval>[] = []
  // view
  private subs = new Set<() => void>()
  private v: View
  readonly supported: boolean

  constructor(venue: Venue, io: Io, voice: Speaker, rnd: () => number = Math.random) {
    this.venue = venue
    this.eng = venue.nav
    this.io = io
    this.voice = voice
    this.rnd = rnd
    this.supported = ['pfStep', 'learnerInit', 'buildManeuvers', 'phraseSet'].every((k) => typeof (venue.nav as unknown as Record<string, unknown>)[k] === 'function')
    this.stepDet = this.supported ? venue.nav.createStepDetector() : () => false
    this.learn = this.supported ? this.loadLearner() : ({} as Learner)
    this.lid = read(K.lid) ?? this.newLid()
    this.lmL = this.supported ? this.stepM() : 0
    this.lmB = this.supported ? this.eng.headingBias(this.learn) : 0
    this.v = this.makeView()
  }

  // ─── lifecycle ───
  start() {
    if (!this.supported) return
    void this.fetchShared()
    this.timers.push(setInterval(() => void this.fetchShared(), 5 * 60_000), setInterval(() => void this.flushLearn(), 5000))
  }
  dispose() {
    this.timers.forEach(clearInterval)
    this.timers = []
    clearTimeout(this.arriveT)
    this.stopTracking()
    this.voice.stop()
    void this.flushLearn(true)
  }

  // ─── view (useSyncExternalStore) ───
  subscribe = (f: () => void) => {
    this.subs.add(f)
    return () => void this.subs.delete(f)
  }
  getView = () => this.v
  private emit() {
    this.v = this.makeView()
    this.subs.forEach((f) => f())
  }
  private makeView(): View {
    const ok = this.supported
    return {
      supported: ok,
      tracking: this.tracking,
      guiding: this.g.on,
      ins: this.g.on ? this.lastIns : null,
      remainM: this.remainM,
      turn: this.g.on && this.route && this.turnPt ? { floor: this.route.floor, ...this.turnPt } : null,
      arrive: this.arrive,
      muted: this.voice.muted,
      stepM: ok ? this.stepM() : 0,
      stepN: ok ? this.learn.n : 0,
      stepSd: ok ? this.eng.stepSigma(this.learn) : 0,
      bias: ok && this.learn.hw > 0 ? this.eng.headingBias(this.learn) : null,
      biasSd: ok ? this.eng.headingSigma(this.learn) : 0,
      zones: this.shared.size,
      share: this.share,
    }
  }

  // ─── geometry helpers ───
  private floorOf = (id: string) => this.venue.floors.find((f) => f.id === id)!
  private u = (id: string) => this.floorOf(id).unitatiPeMetru
  private stepM = (f?: number | null) => this.eng.stepLengthAt(this.learn, f)
  private cadence = () => this.eng.cadenceOf(this.stepTs.slice(-6))

  // ─── "Sunt la X": a truth fix ───
  // Learns from the stretch since the previous fix, then restarts the particle cloud (±1 m) around the new spot.
  fix(floor: string, p: XY) {
    if (!this.supported) return
    const grid = this.floorOf(floor).grid
    const snap = this.eng.nearestFree(grid, p.x, p.y) ?? p
    this.hideArrive()
    const P1 = { x: snap.x, y: snap.y, floor }
    let msg: ReturnType<NavSession['learnMsg']> = null
    if (this.learnStretch(P1, this.steps, this.stepTs, !this.guided)) msg = this.learnMsg()
    this.T = P1
    this.steps = 0
    this.headings = []
    this.stepTs = []
    this.guided = false
    this.pos = { x: snap.x, y: snap.y }
    this.floor = floor
    this.acc = 1
    this.pf = this.eng.pfInit(grid, this.pos, { ...this.eng.pfPrior(this.learn), r: this.u(floor), rnd: this.rnd })
    this.g.along = 0
    if (msg) this.io.toast(msg[0], msg[1])
    this.tick()
  }

  // ─── sensors ───
  // iOS: both permission requests must start synchronously from the tap (after an await Safari no longer sees a user gesture)
  async startTracking() {
    if (!this.supported || this.tracking) return
    try {
      const ask = [globalThis.DeviceMotionEvent, globalThis.DeviceOrientationEvent]
        .filter((E) => typeof (E as unknown as { requestPermission?: unknown })?.requestPermission === 'function')
        .map((E) => (E as unknown as { requestPermission(): Promise<string> }).requestPermission())
      if ((await Promise.all(ask)).some((r) => r !== 'granted')) throw new Error('denied')
    } catch {
      this.io.toast('noSensors')
      return
    }
    this.orientEvt = 'ondeviceorientationabsolute' in window ? 'deviceorientationabsolute' : 'deviceorientation'
    addEventListener(this.orientEvt, this.orientL as EventListener)
    addEventListener('devicemotion', this.motionL)
    document.addEventListener('visibilitychange', this.visL)
    this.tracking = true
    this.motionSeen = false
    void this.keepAwake()
    this.io.toast(this.pos ? 'trackOn' : 'trackOnNoFix')
    setTimeout(() => {
      if (!this.tracking) return
      if (!this.motionSeen) this.io.toast('noMotion')
      else if (this.heading == null) this.io.toast('noCompass')
    }, 3000)
    this.emit()
  }
  stopTracking() {
    if (!this.tracking) return
    if (this.orientEvt) removeEventListener(this.orientEvt, this.orientL as EventListener)
    removeEventListener('devicemotion', this.motionL)
    document.removeEventListener('visibilitychange', this.visL)
    this.tracking = false
    this.heading = null
    void this.wake?.release().catch(() => {})
    this.wake = null
    this.emit()
  }
  private motionSeen = false
  private orientL = (e: OrientEvent) => this.onOrient(e, screen.orientation?.angle ?? 0)
  private motionL = (e: DeviceMotionEvent) => {
    const a = e.accelerationIncludingGravity
    if (!a || a.x == null) return
    this.motionSeen = true
    if (this.stepDet(performance.now(), Math.hypot(a.x, a.y ?? 0, a.z ?? 0))) this.onStep()
  }
  private visL = () => document.visibilityState === 'visible' && this.tracking && void this.keepAwake()
  private async keepAwake() {
    try {
      if ('wakeLock' in navigator && !this.wake) {
        this.wake = await navigator.wakeLock.request('screen')
        this.wake.addEventListener('release', () => (this.wake = null))
      }
    } catch { /* refused */ }
  }

  onOrient(e: OrientEvent, screenAngle = 0) {
    if (this.orientEvt === 'deviceorientation' && !e.absolute && typeof e.webkitCompassHeading !== 'number') return // relative heading: useless
    const h = this.eng.compassHeading(e, screenAngle)
    if (h == null) return
    this.heading = this.heading == null ? h : this.eng.wrap360(this.heading + this.eng.angleDiff(h, this.heading) * 0.3)
  }

  // t = time of the step (ms); the walker sim passes virtual time so the cadence stays real at ×4
  onStep(t = performance.now()) {
    const e = this.eng
    if (!this.pos || this.heading == null || !this.floor) return
    const grid = this.floorOf(this.floor).grid, u = this.u(this.floor)
    this.steps++
    this.headings.push(this.heading)
    this.stepTs.push(t)
    this.pf ??= e.pfInit(grid, this.pos, { ...e.pfPrior(this.learn), r: this.acc * u, rnd: this.rnd })
    const raw = e.wrap360(this.heading - this.sharedOff(this.floor, this.pos))
    const guided = this.g.on && this.route?.floor === this.floor ? { route: this.route.pts, u } : {}
    const est = e.pfStep(grid, this.pf, raw, this.stepM(this.cadence()) * u, this.rnd, guided)
    this.acc = Math.max(1, est.sd / u)
    this.pos = { x: est.x, y: est.y }
    this.io.pos({ floor: this.floor, x: est.x, y: est.y, acc: this.acc, guiding: this.g.on })
    this.matchStep()
    this.tick()
  }

  // ─── learning ───
  // Only from moments with known truth (a fix, a confirmed arrival, a route stretch): otherwise errors would teach errors.
  private loadLearner(): Learner {
    try {
      const s = JSON.parse(read(K.learn) ?? 'null')
      if (s?.v === 1 && Object.values(s).every((v) => typeof v === 'number' && Number.isFinite(v))) return s
    } catch { /* damaged → prior */ }
    return this.eng.learnerInit({ L: STEP0, bias: BIAS0, biasW: 1 })
  }
  private newLid() {
    const a = crypto.getRandomValues(new Uint8Array(12)) // random install id, unrelated to the account; only counts distinct contributors
    const v = [...a].map((b) => b.toString(16).padStart(2, '0')).join('')
    write(K.lid, v)
    return v
  }
  private commit() {
    write(K.learn, JSON.stringify(this.learn))
    this.emit()
  }
  resetLearn() {
    this.learn = this.eng.learnerInit({ L: STEP0, bias: BIAS0, biasW: 1 }) // phone only; the shared map stays
    this.aq.clear()
    this.lmL = this.stepM()
    this.lmB = this.eng.headingBias(this.learn)
    this.commit()
  }
  setShare(on: boolean) {
    this.share = on
    write(K.share, on ? '1' : '0')
    if (!on) this.aq.clear()
    this.emit()
  }

  // shared map: "floor:x:y" → correction (°), only for zones with enough evidence (≥ 5 samples from ≥ 2 installs, in agreement)
  private cellKey(floor: string, p: XY) {
    const m = 5 * this.u(floor) // ~5 m zones
    return [floor, Math.floor(p.x / m), Math.floor(p.y / m)] as const
  }
  private sharedOff = (floor: string, p: XY) => this.shared.get(this.cellKey(floor, p).join(':')) ?? 0
  async fetchShared() {
    try {
      const r = await fetch(this.io.api + 'learn')
      if (!r.ok) return
      const m = (await r.json()) as { floors?: Record<string, unknown> }
      const cells = new Map<string, number>()
      for (const [f, list] of Object.entries(m.floors ?? {}))
        for (const c of Array.isArray(list) ? list : []) {
          const [x, y, off, rr, n, k] = c as number[]
          if ([x, y, off, rr, n, k].every(Number.isFinite) && n >= 5 && k >= 2 && rr >= 0.5) cells.set(`${f}:${x}:${y}`, clamp(off, -60, 60))
        }
      this.shared = cells
      this.emit()
    } catch { /* offline: keep what we had */ }
  }
  private queueAnomaly(floor: string, p: XY, resid: number, w: number) {
    const [f, cx, cy] = this.cellKey(floor, p), k = `${f}:${cx}:${cy}`
    if (cx < 0 || cy < 0 || cx > 199 || cy > 199) return
    const e = this.aq.get(k) ?? { floor: f, cellX: cx, cellY: cy, s: 0, c: 0, w: 0 }, r = (resid * Math.PI) / 180
    e.s += w * Math.sin(r)
    e.c += w * Math.cos(r)
    e.w += w
    this.aq.set(k, e)
    if (this.aq.size > 300) this.aq.delete(this.aq.keys().next().value!)
  }
  // one POST per ≥ 30 s, at most 50 zones: anonymous {zone, residual, weight}; no positions, routes or names
  async flushLearn(force = false) {
    if (!this.aq.size || !this.share || !this.io.api || (!force && Date.now() - this.lastPost < 30_000)) return
    this.lastPost = Date.now()
    const take = [...this.aq.entries()].sort((a, b) => b[1].w - a[1].w).slice(0, 50)
    const samples = take.map(([, e]) => ({ floor: e.floor, cellX: e.cellX, cellY: e.cellY, residual: +((Math.atan2(e.s, e.c) * 180) / Math.PI).toFixed(1), w: +Math.min(5, e.w).toFixed(2) }))
    try {
      const r = await fetch(this.io.api + 'learn', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: this.lid, samples }) })
      if (r.ok || r.status === 400) for (const [k] of take) this.aq.delete(k) // 400 = bad batch: don't resend forever
    } catch { /* stays queued */ }
  }
  // a compass sample: raw heading vs the true direction on the map; learns the bias from the heading without the zone's anomaly
  private feedHeading(floor: string, pos: XY, raw: number, truth: number, w = 1, share = true) {
    const e = this.eng
    const resid = e.angleDiff(e.angleDiff(raw, truth), e.headingBias(this.learn))
    this.learn = e.learnHeading(this.learn, { meas: e.wrap360(raw - this.sharedOff(floor, pos)), truth, w })
    if (share) this.queueAnomaly(floor, pos, resid, w)
  }
  // "Am învățat…": at most one per 45 s and only when something visible changed
  private learnMsg(): [TKey, Record<string, number>] | null {
    const now = performance.now()
    if (now - this.lmT < 45_000) return null
    const L = this.stepM(), b = this.eng.headingBias(this.learn)
    if (Math.abs(L - this.lmL) >= 0.01) {
      this.lmL = L
      this.lmT = now
      return ['learnedStep', { v: +L.toFixed(2) }]
    }
    if (Math.abs(this.eng.angleDiff(b, this.lmB)) >= 3) {
      this.lmB = b
      this.lmT = now
      return ['learnedComp', { v: Math.round(b) }]
    }
    return null
  }
  // stretch with known truth T → P1 (two fixes): real length = A* path between them / steps taken; compass from step groups along that path
  private learnStretch(P1: { x: number; y: number; floor: string }, nSteps: number, ts: number[], withHeading: boolean) {
    const e = this.eng, T = this.T
    if (!T || T.floor !== P1.floor || nSteps < 8) return false
    const grid = this.floorOf(P1.floor).grid
    const path = e.astar(grid, T, P1)
    if (!path) return false
    const sm = e.smoothPath(grid, path), u = this.u(P1.floor), lenM = e.pathLength(sm) / u, L = lenM / nSteps
    if (lenM < 8 || L < 0.3 || L > 1.5) return false // stood still, picked the wrong shop, or steps weren't counted
    const n0 = this.learn.n
    this.learn = e.learnStep(this.learn, { L, f: e.cadenceOf(ts), w: clamp(lenM / 20, 0.3, 2) })
    if (withHeading) for (const h of e.pathHeadingSamples(sm, this.headings.slice(0, nSteps), u)) this.feedHeading(P1.floor, h.pos, h.raw, h.truth, 1)
    this.commit()
    return this.learn.n > n0
  }
  // steps matched to the guided route: direction samples for the compass (≥ 6 straight steps on a straight leg ≥ 8 m, < 3 m from the route)
  private matchStep() {
    const r = this.route
    if (!this.g.on || !r || r.floor !== this.floor || !this.pos || this.heading == null) return
    const e = this.eng, u = this.u(r.floor), pr = e.progressOnRoute(r.pts, this.pos, this.g.along - 6 * u)
    this.guided = true
    if (!this.rh || this.rh.path !== r.pts) {
      const cum = [0]
      for (let i = 1; i < r.pts.length; i++) cum.push(cum[i - 1] + Math.hypot(r.pts[i].x - r.pts[i - 1].x, r.pts[i].y - r.pts[i - 1].y))
      this.rh = { path: r.pts, cum, hist: [] }
    }
    const R = this.rh
    let seg = R.cum.findIndex((_, i) => i < R.cum.length - 1 && pr.along < R.cum[i + 1])
    if (seg < 0) seg = R.cum.length - 2
    R.hist.push({ h: this.heading, along: pr.along, off: pr.off / u, seg, pos: { ...this.pos } })
    if (R.hist.length > 12) R.hist.shift()
    const smp = R.hist.length >= 6 && e.routeHeadingSample(R.hist.slice(-6), R.path, R.cum, u, clamp(1 + 0.05 * this.steps * this.stepM(), 1, 5) * u)
    if (!smp) return
    this.feedHeading(r.floor, smp.pos, smp.raw, smp.truth, 1, this.steps * this.stepM() <= 30) // only within 30 m of the last truth is the zone right
    R.hist.length = 0
    this.commit()
    const lm = this.learnMsg()
    if (lm) this.io.toast(lm[0], lm[1])
  }

  // ─── route + guidance ───
  // Called when the planned route changes (new target, moved >4 m while not guiding, reroute). null = no route.
  setRoute(r: RouteIn | null) {
    if (!r) {
      if (this.route) this.voice.stop() // not when the route just ended by arriving: that phrase is still being said
      this.route = null
      this.g.on = false
      this.emit()
      return
    }
    if (!this.supported) return
    const u = this.u(r.floor), same = this.route?.dest.key === r.dest.key
    const lands = this.venue.places.filter((p) => p.etaj === r.floor).map((p) => ({ x: p.x, y: p.y, name: cleanName(p.nume) }))
    const maneuvers = this.eng.buildManeuvers(r.pts, u, lands)
    maneuvers.at(-1)!.name = cleanName(r.dest.name)
    this.route = { ...r, maneuvers }
    if (!same) this.g.said = []
    this.g.along = 0
    if (this.eng.pathLength(r.pts) / u < 4) return this.arrived(r.dest, false)
    this.prefetch()
    this.tick(true)
  }
  startGuide() {
    if (!this.route) return
    this.g.on = true
    this.g.said = []
    this.g.off = 0
    this.g.along = 0
    this.voice.unlock() // inside the tap: iOS
    this.prefetch()
    this.tick()
  }
  stopGuide() {
    this.g.on = false
    this.voice.stop()
    this.emit()
  }
  setMuted(m: boolean) {
    this.voice.setMuted(m)
    if (!m) this.prefetch()
    this.emit()
  }
  private prefetch() {
    const r = this.route
    if (!this.g.on || !r) return
    this.voice.prefetch(this.eng.phraseSet(r.maneuvers, this.u(r.floor)), () => this.g.on)
  }
  private tick(silent = false) {
    const r = this.route
    if (!this.g.on || !r || !this.pos || r.floor !== this.floor) {
      this.lastIns = null
      return this.emit()
    }
    const u = this.u(r.floor), out = guideStep(this.eng, this.g, r, this.pos, u, silent)
    if (out.act === 'reroute') {
      this.voice.say('Recalculez', true)
      this.io.toast('rerouting')
      this.io.reroute(r.floor, this.pos)
      return
    }
    if (out.act === 'arrived') return this.arrived(r.dest, true)
    this.lastIns = { type: out.ins.type, main: out.ins.main, sub: out.ins.sub, then: out.ins.then, now: out.ins.now }
    this.remainM = out.remainM
    this.turnPt = out.ins.pt
    if (out.say) {
      this.voice.say(out.say.text, out.say.urgent)
      if (out.say.urgent) this.io.buzz(200)
    }
    this.emit()
  }
  // ask: arrival detected by guidance → "Ești la X?" (Da = fix at X, learns from the walk; Nu = pick where you are)
  private arrived(dest: Dest, ask: boolean) {
    const name = cleanName(dest.name)
    const st = ask && this.g.on ? dest.place ?? null : null
    this.io.buzz([60, 60, 60])
    this.io.toast('arrivedAt', { p: name })
    if (this.g.on) this.voice.say(`Ai ajuns la ${name}`, true)
    this.route = null
    this.g.on = false
    this.lastIns = null
    this.io.arrived()
    if (st) {
      this.arrive = st
      clearTimeout(this.arriveT)
      this.arriveT = setTimeout(() => this.hideArrive(), 90_000)
    }
    this.emit()
  }
  hideArrive() {
    clearTimeout(this.arriveT)
    if (this.arrive) {
      this.arrive = null
      this.emit()
    }
  }
}
