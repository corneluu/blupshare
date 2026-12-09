// Indoor logic tests: node scripts/indoor.test.ts
// Needs the private venue files (not in this repo). Default: the Iulius Navigator folder next to this project;
// override with INDOOR_DATA_DIR=/path/to/data. Skips (exit 0) when the files aren't there, e.g. in CI.
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import assert from 'node:assert/strict'
import { buildVenue, inRing, nearVenue, placePoint, route, search, toLngLat, toSvg, type GridFile, type XY } from '../src/lib/indoor/core.ts'
import type { Engine } from '../src/lib/indoor/engine.ts'
import { guideStep, newGuide } from '../src/lib/indoor/guide.ts'
import { NavSession, type Io } from '../src/lib/indoor/session.ts'
import { createWalker } from '../src/lib/indoor/walker.ts'

const dir = process.env.INDOOR_DATA_DIR ?? join(import.meta.dirname, '../../../Iulius Mall Navigator/02 App/public/data')
if (!existsSync(join(dir, 'iulius-grid.json'))) {
  console.log('skip: no venue data in', dir)
  process.exit(0)
}
const grid = JSON.parse(readFileSync(join(dir, 'iulius-grid.json'), 'utf8')) as GridFile
const geo = JSON.parse(readFileSync(join(dir, 'iulius-indoor.geojson'), 'utf8'))
// the engine is Iulius Navigator's nav.js (one source), loaded the way the app loads it: next to the data folder
const nav = (await import(pathToFileURL(join(dir, '../nav.js')).href)) as Engine
const v = buildVenue(grid, geo, nav)
let n = 0
const test = (name: string, fn: () => void) => {
  fn()
  n++
  console.log('ok', name)
}

test('georeferencing error under 5 m (RMS)', () => assert.ok(grid.georef!.rmsM < 5, String(grid.georef!.rmsM)))

test('SVG ↔ lng/lat round trip on every floor', () => {
  for (const f of v.floors) {
    const p = toLngLat(v, f.id, { x: 500, y: 400 })
    const q = toSvg(v, f.id, p)!
    assert.ok(Math.hypot(q.x - 500, q.y - 400) < 1e-6, f.id)
  }
})

test('the mall outline is in Timișoara and contains its middle', () => {
  const p = toLngLat(v, 'parter', { x: 560, y: 450 })
  assert.ok(Math.abs(p.lat - 45.7665) < 0.002 && Math.abs(p.lng - 21.228) < 0.003, JSON.stringify(p))
  assert.ok(inRing(v.outline, p.lng, p.lat))
  assert.ok(!inRing(v.outline, 21.2257, 45.7537)) // city centre
  assert.ok(nearVenue(v, p, 0) && !nearVenue(v, { lng: 21.2257, lat: 45.7537 }, 100))
})

test('search ignores diacritics and matches floor words', () => {
  assert.ok(search(v, 'zara').some((p) => p.nume.toLowerCase().includes('zara')))
  const sport = search(v, 'sport etaj')
  assert.ok(sport.length > 0 && sport.every((p) => p.etaj === 'etaj'), JSON.stringify(sport.map((p) => p.etaj)))
  assert.equal(search(v, '').length, 0)
  const hm = search(v, 'h&m', 30, 'parter')
  assert.ok(hm.length > 0 && /^h&m/i.test(hm[0].nume) && hm[0].etaj === 'parter', JSON.stringify(hm.slice(0, 3).map((p) => p.nume + '/' + p.etaj))) // name match first, then my floor
})

test('corridor route between two ground-floor shops', () => {
  const ps = v.places.filter((p) => p.etaj === 'parter')
  const a = ps.find((p) => /zara/i.test(p.nume)) ?? ps[0]
  const b = ps.reduce((best, p) => (Math.hypot(p.x - a.x, p.y - a.y) > Math.hypot(best.x - a.x, best.y - a.y) ? p : best), ps[0])
  const r = route(v, 'parter', placePoint(v, a), placePoint(v, b))
  assert.ok(r, `no route ${a.nume} → ${b.nume}`)
  assert.ok(r.meters > 30 && r.meters < 600, String(r.meters))
  console.log(`   ${a.nume} → ${b.nume}: ${Math.round(r.meters)} m, ${r.minutes} min, ${r.line.length} points`)
})

test('every floor has walkable corridor and routes on it', () => {
  for (const f of v.floors) {
    const ps = v.places.filter((p) => p.etaj === f.id)
    assert.ok(f.grid.free.some((x) => x === 1), f.id)
    // food court on the terrace: the first two places that have a route between them
    const ok = ps.some((a, i) => ps.slice(i + 1, i + 6).some((b) => route(v, f.id, placePoint(v, a), placePoint(v, b))))
    assert.ok(ok, f.id)
  }
})

// ─── guidance + the whole movement pipeline (headless: the dev walker feeds compass + steps) ───
const parter = v.places.filter((p) => p.etaj === 'parter')
const zara = parter.find((p) => /^zara/i.test(p.nume)) ?? parter[0]
const svgOf = (p: (typeof parter)[number]) => nav.nearestFree(v.floors[1].grid, p.x, p.y)!
const far = parter.map((p) => ({ p, d: Math.hypot(p.x - zara.x, p.y - zara.y) })).filter((x) => x.d > 150).sort((a, b) => a.d - b.d)
const turny = far.find(({ p }) => nav.buildManeuvers(route(v, 'parter', placePoint(v, zara), placePoint(v, p))!.pts, 3.27).length >= 3)!.p // a route with at least one turn
const U = v.floors[1].unitatiPeMetru
const R = route(v, 'parter', placePoint(v, zara), placePoint(v, turny))!

test('route carries SVG points and the engine A* is the only A*', () => {
  assert.ok(R.pts.length >= 2 && R.floor === 'parter')
  assert.ok(Math.abs(nav.pathLength(R.pts) / U - R.meters) < 1e-6)
})

test('guidance: announces each turn once, then arrives; far off the route 3 times → reroute', () => {
  const g = newGuide(), ms = nav.buildManeuvers(R.pts, U, [])
  ms.at(-1)!.name = 'X'
  g.on = true
  const said: string[] = []
  let arrived = false, last = Infinity
  for (let d = 0; d <= nav.pathLength(R.pts); d += U) {
    const pos = nav.pointAt(R.pts, d) // exact, new object each time
    const o = guideStep(nav, g, { pts: R.pts, maneuvers: ms }, { ...pos }, U)
    if (o.act === 'arrived') {
      arrived = true
      break
    }
    assert.equal(o.act, 'ins')
    if (o.act === 'ins') {
      assert.ok(o.remainM <= last + 0.01, 'remaining distance only shrinks')
      last = o.remainM
      if (o.say) said.push(o.say.text)
    }
  }
  assert.ok(arrived)
  assert.ok(said.length <= 4 * ms.length, 'at most 4 levels per turn: ' + said.join(' | '))
  assert.ok(said.some((t) => /^Acum/.test(t)), said.join(' | '))
  const g2 = newGuide()
  g2.on = true
  const mid = nav.pointAt(R.pts, nav.pathLength(R.pts) / 2)
  const offRoute = [[12, 12], [-12, 12], [12, -12], [-12, -12]].map(([a, b]) => ({ x: mid.x + a * U, y: mid.y + b * U })).find((p) => nav.progressOnRoute(R.pts, p).off / U > 8)!
  const acts = [1, 2, 3].map((i) => guideStep(nav, g2, { pts: R.pts, maneuvers: ms }, { x: offRoute.x + i * 0.01, y: offRoute.y }, U).act)
  assert.deepEqual(acts, ['ins', 'ins', 'reroute'])
})

// seeded random, so the test is the same every run
const seeded = (a: number) => () => {
  a = (a + 0x6d2b79f5) | 0
  let t = Math.imul(a ^ (a >>> 15), 1 | a)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}
function walkOnce(seed: number, pas: number) {
  const events: string[] = [], said: string[] = []
  let arrivedCalls = 0, lastPos: XY | null = null
  const io: Io = {
    api: '',
    pos: (p) => (lastPos = { x: p.x, y: p.y }),
    reroute: () => events.push('reroute'),
    arrived: () => arrivedCalls++,
    toast: (k) => events.push(k),
    buzz: () => {},
  }
  const voice = { muted: false, setMuted() {}, unlock() {}, say: (t: string) => said.push(t), stop() {}, prefetch() {} }
  const rnd = seeded(seed)
  const s = new NavSession(v, io, voice, rnd)
  s.fix('parter', svgOf(zara))
  s.setRoute({ pts: R.pts, floor: 'parter', dest: { name: turny.nume, place: turny, key: 'x' } })
  s.startGuide()
  assert.ok(s.getView().guiding && s.getView().ins, 'banner data after "Pornește ghidarea"')
  const w = createWalker(s, R.pts.map((p) => ({ ...p })), 'parter', { pas, bias: 12, noise: 8 }, rnd)
  let sawTurn = false
  while (!w.w.done && w.w.steps < 600) {
    w.tick(100)
    sawTurn ||= !!s.getView().turn
  }
  const err = lastPos ? Math.hypot(lastPos.x - w.truth().x, lastPos.y - w.truth().y) / U : NaN
  const view = s.getView()
  s.dispose()
  return { err, arrivedCalls, said, view, sawTurn, events, steps: w.w.steps }
}

test('walker → steps + compass → particle filter → guidance reaches the shop; voice and next-turn highlight fire', () => {
  const r = walkOnce(1, 0.8)
  console.log(`   ${zara.nume} → ${turny.nume}: ${Math.round(R.meters)} m, ${r.steps} steps, end error ${r.err.toFixed(1)} m, said ${r.said.length} phrases`)
  assert.ok(r.err <= 6, 'end error ' + r.err)
  assert.ok(r.sawTurn && r.said.length >= 2 && /Ai ajuns/.test(r.said.at(-1)!), r.said.join(' | '))
  assert.equal(r.arrivedCalls, 1)
  assert.ok(r.view.arrive?.cod === turny.cod, 'asks "Ești la X?"')
})

test('at least 8 of 10 seeded walks (real step 0.65-0.83 m, the app starts at 0.70) end within 6 m (Iulius walker bench: ~95% at 5 m)', () => {
  let ok = 0
  const N = 10
  for (let i = 0; i < N; i++) if (walkOnce(100 + i, 0.65 + 0.02 * i).err <= 6) ok++
  console.log(`   ${ok}/${N} within 6 m`)
  assert.ok(ok >= 8, ok + '/' + N)
})

test('learning: a confirmed arrival ("Da") after a guided walk teaches the step and the compass', () => {
  const io: Io = { api: '', pos: () => {}, reroute: () => {}, arrived: () => {}, toast: () => {}, buzz: () => {} }
  const voice = { muted: true, setMuted() {}, unlock() {}, say() {}, stop() {}, prefetch() {} }
  const rnd = seeded(7)
  const s = new NavSession(v, io, voice, rnd)
  const n0 = s.learn.n, h0 = s.learn.hn
  s.fix('parter', svgOf(zara))
  s.setRoute({ pts: R.pts, floor: 'parter', dest: { name: turny.nume, place: turny, key: 'x' } })
  s.startGuide()
  const w = createWalker(s, R.pts.map((p) => ({ ...p })), 'parter', { pas: 0.8, bias: 12, noise: 8 }, rnd)
  while (!w.w.done && w.w.steps < 600) w.tick(100)
  s.fix('parter', svgOf(turny)) // "Da"
  assert.ok(s.learn.n > n0, 'step length learned')
  assert.ok(s.learn.hn > h0, 'compass samples from the route')
  assert.ok(s.eng.stepLengthAt(s.learn) > 0.7, 'step moved toward the real 0.8 m: ' + s.eng.stepLengthAt(s.learn))
  s.dispose()
})

console.log(`${n} tests passed`)
