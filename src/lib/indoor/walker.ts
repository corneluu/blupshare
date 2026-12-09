// DEV ONLY (imported by screens/IndoorDemo.tsx and the tests, never by the app): a synthetic walker that feeds
// compass events and steps through the real pipeline (onOrient → onStep → particle filter → route match → learning).
// Ported from Iulius app.js startWalker/walkTick. The truth (the walker's real position on the route) is only known here.
import type { XY } from './core.ts'
import type { NavSession } from './session.ts'

export type WalkOpts = { pas: number; bias: number; noise: number } // real step (m), compass bias (°), compass noise (° sd)

export function createWalker(s: NavSession, path: XY[], floor: string, o: WalkOpts, rnd: () => number = Math.random) {
  const e = s.eng, u = s.venue.floors.find((f) => f.id === floor)!.unitatiPeMetru, total = e.pathLength(path)
  const gauss = () => Math.sqrt(-2 * Math.log(rnd() || 1e-9)) * Math.cos(2 * Math.PI * rnd())
  const orient = (deg: number) => s.onOrient({ absolute: true, alpha: 360 - e.wrap360(deg + o.bias + o.noise * gauss()) })
  // the compass is already "on" before the first step (on a phone it streams continuously)
  const tb0 = e.bearing(path[0], e.pointAt(path, 2.4 * u))
  for (let i = 0; i < 25; i++) orient(tb0)
  const w = { along: 0, t: 0, f: 1.8, next: 600, steps: 0, done: false }
  return {
    w,
    u,
    // virtual time `dt` ms passes; every step in it goes through the pipeline
    tick(dt: number) {
      w.t += dt
      while (!w.done && w.t >= w.next) {
        w.along = Math.min(total, w.along + (o.pas + 0.08 * (w.f - 1.8)) * u) // the real step grows a little with cadence
        const tb = e.bearing(e.pointAt(path, w.along - 1.2 * u), e.pointAt(path, w.along + 1.2 * u)) // real direction, smoothed over ±1.2 m
        for (let i = 0; i < 3; i++) orient(tb)
        s.onStep(w.next)
        w.steps++
        if (w.along >= total) w.done = true
        w.f = Math.min(2.4, Math.max(1.3, 1.8 + 0.12 * gauss()))
        w.next += 1000 / w.f
      }
    },
    truth: (): XY => e.pointAt(path, w.along),
  }
}
