// Turn-by-turn guidance, one position at a time. Pure glue around nav.js (progressOnRoute, nextInstruction, voiceText);
// ported from Iulius Navigator's guideTick/announce. No DOM, tested in scripts/indoor.test.ts.
import type { XY } from './core'
import type { Engine, Instruction, Maneuver } from './engine'

export type GuideState = { on: boolean; said: { x: number; y: number; lvl: number }[]; off: number; along: number; lastPos: XY | null }
export const newGuide = (): GuideState => ({ on: false, said: [], off: 0, along: 0, lastPos: null })

export type GuideOut =
  | { act: 'reroute' } // more than 6 m off the route on 3 new positions in a row
  | { act: 'arrived' } // within 4 m of the end
  | { act: 'ins'; ins: Instruction; remainM: number; say?: { text: string; urgent: boolean } }

const OFF_M = 6, OFF_N = 3, ARRIVE_M = 4

// each turn is announced once per level: 0 = "Mergi înainte", 1 ≈ 15 m, 2 ≈ 5 m, 3 = "Acum". A turn is recognised by its place (stays the same after a reroute).
function announce(eng: Engine, g: GuideState, ins: Instruction) {
  let e = g.said.find((x) => Math.hypot(x.x - ins.pt.x, x.y - ins.pt.y) < 15)
  if (!e) g.said.push((e = { x: ins.pt.x, y: ins.pt.y, lvl: -1 }))
  const lvl = ins.now ? 3 : ins.raw <= 6 ? 2 : ins.raw <= 16 ? 1 : ins.far ? 0 : -1
  if (lvl <= e.lvl) return undefined
  e.lvl = lvl
  return { text: eng.voiceText(ins.m, lvl, ins.raw), urgent: lvl === 3 }
}

// u = SVG units per metre on this floor. silent = no voice (right after "Recalculez").
export function guideStep(eng: Engine, g: GuideState, route: { pts: XY[]; maneuvers: Maneuver[] }, pos: XY, u: number, silent = false): GuideOut {
  const pr = eng.progressOnRoute(route.pts, pos, g.along - 6 * u)
  g.along = pr.along
  if (pos !== g.lastPos) {
    g.lastPos = pos
    g.off = pr.off / u > OFF_M ? g.off + 1 : 0 // counts new positions only, not repeated ticks
  }
  if (g.off >= OFF_N) {
    g.off = 0
    return { act: 'reroute' }
  }
  if (pr.remaining / u <= ARRIVE_M) return { act: 'arrived' }
  const ins = eng.nextInstruction(route.maneuvers, pr, u)!
  return { act: 'ins', ins, remainM: pr.remaining / u, say: silent ? undefined : announce(eng, g, ins) }
}
