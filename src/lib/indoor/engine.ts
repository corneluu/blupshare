// The movement engine (steps, compass, particle filter, learner, routing, guidance text) is NOT in this repo.
// It is Iulius Navigator's tested `nav.js` (34 tests there), loaded at runtime from the same server as the venue data,
// so there is one source of truth and the public repo only holds glue. Same origin on the laptop, /nav proxy in dev.
import type { Grid, XY } from './core'

export type Learner = Record<string, number> // opaque JSON state owned by nav.js (learnerInit / learnStep / learnHeading)
export type Particle = { x: number; y: number; s: number; b: number; w: number }
export type Pf = { P: Particle[]; rt?: XY[]; rb?: number[]; rl?: number[] }
export type Maneuver = { type: string; x: number; y: number; at: number; landmark?: string; rel?: string; name?: string }
export type Instruction = { idx: number; m: Maneuver; pt: XY; type: string; raw: number; dist: number; far: boolean; now: boolean; main: string; sub: string; then: string; text: string }
export type Progress = { along: number; off: number; remaining: number; total: number }
export type HeadingSample = { raw: number; truth: number; pos: XY }
export type RouteHist = { h: number; along: number; off: number; seg: number; pos: XY }
export type OrientEvent = { alpha?: number | null; absolute?: boolean; webkitCompassHeading?: number }

export type Engine = {
  wrap360(a: number): number
  angleDiff(a: number, b: number): number
  bearing(a: XY, b: XY): number
  compassHeading(e: OrientEvent, screenAngle?: number): number | null
  createStepDetector(): (t: number, mag: number) => boolean
  nearestFree(g: Grid, x: number, y: number, maxR?: number): XY | null
  astar(g: Grid, from: XY, to: XY): XY[] | null
  smoothPath(g: Grid, pts: XY[]): XY[]
  pathLength(pts: XY[]): number
  pointAt(path: XY[], d: number): XY
  progressOnRoute(path: XY[], pos: XY, after?: number): Progress
  pfInit(g: Grid, p: XY, o?: { n?: number; r?: number; sdS?: number; bias?: number; sdB?: number; rnd?: () => number }): Pf
  pfStep(g: Grid, pf: Pf, raw: number, d: number, rnd?: () => number, o?: { route?: XY[] | null; u?: number }): XY & { sd: number }
  pfPrior(s: Learner): { sdS: number; bias: number; sdB: number }
  learnerInit(o?: { L?: number; bias?: number | null; biasW?: number }): Learner
  learnStep(s: Learner, m: { L: number; f: number | null; w: number }): Learner
  learnHeading(s: Learner, m: { meas: number; truth: number; w: number }): Learner
  stepLengthAt(s: Learner, f?: number | null): number
  stepSigma(s: Learner): number
  headingBias(s: Learner): number
  headingSigma(s: Learner): number
  cadenceOf(ts: number[]): number | null
  pathHeadingSamples(path: XY[], headings: number[], u: number, k?: number): HeadingSample[]
  routeHeadingSample(last: RouteHist[], path: XY[], cum: number[], u: number, mg: number): HeadingSample | null
  buildManeuvers(path: XY[], upm: number, landmarks?: { x: number; y: number; name: string }[]): Maneuver[]
  nextInstruction(ms: Maneuver[], progress: Progress, upm: number): Instruction | null
  voiceText(m: Maneuver, lvl: number, raw: number): string
  phraseSet(ms: Maneuver[], upm: number): string[]
}

// Venue data lives at <something>/data/, the engine and the APIs one level up (…/nav.js, …/api/learn, …/api/tts).
const DATA = (import.meta.env?.VITE_INDOOR_DATA_URL as string | undefined) || '/nav/data/'
export const dataBase = () => new URL(DATA, location.href)
export const engineUrl = () => new URL('../nav.js', dataBase()).href
export const apiBase = () => new URL('../api/', dataBase()).href

// The tracking part needs a recent nav.js (particle filter, learner, guidance); an old copy still routes.
export const canTrack = (e: Engine) => ['pfStep', 'learnerInit', 'buildManeuvers', 'phraseSet'].every((k) => typeof (e as unknown as Record<string, unknown>)[k] === 'function')

export async function loadEngine(): Promise<Engine> {
  return (await import(/* @vite-ignore */ engineUrl())) as Engine
}
