import { useMemo, useState } from 'react'
import { ChevronDown, Footprints, Info, LocateFixed, MapPin, Navigation, Play, Search, X } from 'lucide-react'
import { useLang } from '../lib/i18n'
import { fmtDist } from '../lib/mapUtil'
import { search } from '../lib/indoor/core'
import type { useIndoor } from '../lib/indoor/useIndoor'
import type { useNav } from '../lib/indoor/useNav'
import type { NavSession, View as NavView } from '../lib/indoor/session'
import { Button, Sheet, inputCls } from './ui'
import GuideBanner from './GuideBanner'

type Indoor = ReturnType<typeof useIndoor>
type Nav = ReturnType<typeof useNav>

// Indoor mode, kept small: one floor button (opens the list only when tapped) + one search button.
// "Ești la X", the route, tracking and guidance only show while they exist. Only rendered while indoor mode is on.
export default function IndoorPanel({ indoor, nav }: { indoor: Indoor; nav: Nav }) {
  const { t } = useLang()
  const [open, setOpen] = useState(false)
  const [floors, setFloors] = useState(false)
  const [learn, setLearn] = useState(false)
  const { venue, floor, setFloor, me, setManual, inside, routeState, setTarget, floorName } = indoor
  const { s, view } = nav
  if (!venue) return null
  const count = (id: string) => inside.filter((f) => f.floor === id).length
  const elsewhere = inside.some((f) => f.floor !== floor)
  const hasRoute = !!routeState && 'route' in routeState

  let banner: string | null = null
  if (routeState) {
    if ('route' in routeState) banner = t('routeTo', { to: routeState.to, d: fmtDist(routeState.route.meters), n: routeState.route.minutes })
    else if (routeState.error === 'otherFloor') banner = t('otherFloor', { to: routeState.to, f: routeState.floor })
    else banner = t(routeState.error)
  }

  const pill = 'pointer-events-auto flex min-h-11 items-center rounded-full bg-[var(--surface)] shadow-lg transition active:scale-95'
  const top = view.guiding ? 'top-[calc(max(env(safe-area-inset-top),12px)+140px)]' : 'top-[calc(max(env(safe-area-inset-top),12px)+60px)]' // under the guidance card

  return (
    <>
      {s && <GuideBanner view={view} s={s} />}
      <div className={`pointer-events-none absolute ${top} left-3 flex max-w-[calc(100vw-5.5rem)] flex-col items-start gap-2`}>
        <div className="flex max-w-full items-start gap-2">
          <div className="pointer-events-auto flex flex-col overflow-hidden rounded-[22px] bg-[var(--surface)] shadow-lg">
            <button
              onClick={() => setFloors(!floors)}
              aria-expanded={floors}
              aria-label={t('floors')}
              className="relative flex min-h-11 items-center gap-1 pr-2.5 pl-4 text-sm font-bold"
            >
              {floorName(floor)}
              <ChevronDown size={16} className={`text-[var(--muted)] transition ${floors ? 'rotate-180' : ''}`} />
              {elsewhere && !floors && <span className="absolute top-2 right-1.5 size-2 rounded-full bg-[var(--accent)]" aria-hidden />}
            </button>
            {floors &&
              [...venue.floors].reverse().map((f) => {
                const n = count(f.id)
                const on = f.id === floor
                return (
                  <button
                    key={f.id}
                    onClick={() => {
                      setFloor(f.id)
                      setFloors(false)
                    }}
                    aria-pressed={on}
                    className={`flex min-h-11 items-center justify-between gap-2 border-t border-[var(--line)] px-4 text-sm font-semibold ${
                      on ? 'text-[var(--accent)]' : ''
                    }`}
                  >
                    {f.nume}
                    <span className="flex items-center gap-1">
                      {me?.floor === f.id && <MapPin size={13} className="text-[var(--accent)]" aria-label={t('you')} />}
                      {n > 0 && <span className="grid size-5 place-items-center rounded-full bg-[var(--accent)] text-[10px] font-bold text-white">{n}</span>}
                    </span>
                  </button>
                )
              })}
          </div>

          {me ? (
            <div className={`${pill} min-w-0 gap-1 pr-1 pl-3 text-xs font-semibold`}>
              <button onClick={() => setOpen(true)} className="flex min-w-0 items-center gap-1.5" aria-label={t('imAt')}>
                <MapPin size={15} className="shrink-0 text-[var(--accent)]" />
                <span className="truncate">{me.label}</span>
              </button>
              <button
                onClick={() => setManual(null)}
                aria-label={t('useGps')}
                title={t('useGps')}
                className="grid size-9 shrink-0 place-items-center rounded-full text-[var(--muted)]"
              >
                <X size={16} />
              </button>
            </div>
          ) : (
            <button onClick={() => setOpen(true)} aria-label={t('imAt')} title={t('imAt')} className={`${pill} w-11 justify-center`}>
              <Search size={19} />
            </button>
          )}
        </div>

        {banner && !view.guiding && (
          <div className="pointer-events-auto flex max-w-full items-center gap-2 rounded-2xl bg-[var(--accent)] py-1 pr-1 pl-3 text-xs font-semibold text-white shadow-lg">
            <Footprints size={14} className="shrink-0" />
            <span>{banner}</span>
            <button
              onClick={() => setTarget(null)}
              aria-label={t('stopRoute')}
              className="grid size-8 shrink-0 place-items-center rounded-full hover:bg-white/20"
            >
              <X size={16} />
            </button>
          </div>
        )}

        {s && view.supported && hasRoute && !view.guiding && (
          <button onClick={() => s.startGuide()} className={`${pill} gap-1.5 px-4 text-sm font-bold`}>
            <Play size={16} className="text-[var(--accent)]" /> {t('guideStart')}
          </button>
        )}

        {s && view.supported && me && (
          <div className="pointer-events-auto flex max-w-full flex-col items-start gap-1.5">
            {view.tracking ? (
              <div className={`${pill} gap-1 pr-1 pl-3 text-xs font-semibold`}>
                <LocateFixed size={15} className="text-[var(--accent)]" />
                <span>{t('trackAcc', { n: Math.round(me.acc ?? 1) })}</span>
                <button onClick={() => s.stopTracking()} aria-label={t('trackStop')} title={t('trackStop')} className="grid size-9 place-items-center rounded-full text-[var(--muted)]">
                  <X size={16} />
                </button>
              </div>
            ) : (
              <button onClick={() => void s.startTracking()} className={`${pill} gap-1.5 px-4 text-sm font-semibold`}>
                <LocateFixed size={16} className="text-[var(--accent)]" /> {t('trackStart')}
              </button>
            )}
            <button onClick={() => setLearn(true)} className="flex max-w-full items-center gap-1 rounded-full bg-[var(--surface)]/90 px-3 py-1 text-[11px] font-medium text-[var(--muted)] shadow">
              <Info size={12} className="shrink-0" />
              <span className="truncate">{t('learnTitle')}: {learnLine(t, view)}</span>
            </button>
          </div>
        )}

        {view.arrive && s && (
          <div className="pointer-events-auto flex max-w-full items-center gap-2 rounded-2xl bg-[var(--surface)] py-1.5 pr-1.5 pl-3 text-sm font-semibold shadow-lg">
            <MapPin size={15} className="shrink-0 text-[var(--accent)]" />
            <span className="truncate">{t('arriveAsk', { p: view.arrive.nume })}</span>
            <button onClick={() => indoor.imAt(view.arrive!)} className="min-h-9 rounded-full bg-[var(--accent)] px-3 text-xs font-bold text-white">
              {t('yes')}
            </button>
            <button
              onClick={() => {
                s.hideArrive()
                setOpen(true)
              }}
              className="min-h-9 rounded-full bg-[var(--accent-soft)] px-3 text-xs font-bold"
            >
              {t('no')}
            </button>
          </div>
        )}
      </div>

      {open && <SearchSheet indoor={indoor} onClose={() => setOpen(false)} />}
      {learn && s && <LearnSheet s={s} view={view} onClose={() => setLearn(false)} />}
    </>
  )
}

const f2 = (x: number) => x.toFixed(2).replace('.', ',')
const compass = (t: ReturnType<typeof useLang>['t'], v: NavView) => (v.bias == null ? t('learnNoComp') : `${Math.round(v.bias)}°`)
const learnLine = (t: ReturnType<typeof useLang>['t'], v: NavView) => t('learnRow', { s: f2(v.stepM), b: compass(t, v), z: v.zones })

function LearnSheet({ s, view, onClose }: { s: NavSession; view: NavView; onClose: () => void }) {
  const { t } = useLang()
  return (
    <Sheet title={t('learnTitle')} onClose={onClose}>
      <p className="text-sm">{t('learnDetail', { s: f2(view.stepM), sd: f2(view.stepSd), n: view.stepN, b: view.bias == null ? t('learnNoComp') : `${Math.round(view.bias)}° (±${Math.round(view.biasSd)}°)` })}</p>
      <p className="mt-1 text-sm text-[var(--muted)]">{learnLine(t, view)}</p>
      <p className="mt-3 text-xs text-[var(--muted)]">{t('learnNote')}</p>
      <label className="mt-4 flex min-h-11 items-center gap-3 text-sm font-semibold">
        <input type="checkbox" checked={view.share} onChange={(e) => s.setShare(e.target.checked)} className="size-5 accent-[var(--accent)]" />
        {t('learnShare')}
      </label>
      <Button variant="danger" className="mt-2 w-full" onClick={() => confirm(t('learnResetAsk')) && s.resetLearn()}>
        {t('learnReset')}
      </Button>
    </Sheet>
  )
}

function SearchSheet({ indoor, onClose }: { indoor: Indoor; onClose: () => void }) {
  const { t } = useLang()
  const [q, setQ] = useState('')
  const { venue, imAt, setTarget, inside, floorName, me, floor } = indoor
  const here = me?.floor ?? floor
  const results = useMemo(() => (venue ? search(venue, q, 40, here) : []), [venue, q, here])
  if (!venue) return null
  const go = (fn: () => void) => () => {
    fn()
    onClose()
  }
  return (
    <Sheet title={t('imAt')} onClose={onClose}>
      <label className="relative block">
        <Search size={18} className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-[var(--muted)]" />
        <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('searchPlace')} className={`${inputCls} pl-10`} />
      </label>

      {!q && inside.length > 0 && (
        <>
          <h3 className="mt-4 mb-1 text-xs font-bold tracking-wide text-[var(--muted)] uppercase">{t('inMall')}</h3>
          <ul className="flex flex-col">
            {inside.map((f) => (
              <li key={f.id} className="flex min-h-12 items-center gap-2 px-1">
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-semibold">{f.name}</span>
                  <span className="block text-xs text-[var(--muted)]">{floorName(f.floor)}</span>
                </span>
                <button
                  onClick={go(() => setTarget({ kind: 'friend', id: f.id }))}
                  className="flex min-h-10 items-center gap-1 rounded-full bg-[var(--accent-soft)] px-3 text-xs font-semibold"
                >
                  <Navigation size={14} /> {t('takeMe')}
                </button>
              </li>
            ))}
          </ul>
        </>
      )}

      <ul className="mt-2 flex max-h-[50vh] flex-col divide-y divide-[var(--line)] overflow-y-auto">
        {q && !results.length && <li className="py-3 text-center text-sm text-[var(--muted)]">{t('noResults')}</li>}
        {results.map((p, i) => (
          <li key={i + p.etaj + p.cod} className="flex min-h-14 items-center gap-2 px-1">
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-semibold">{p.nume}</span>
              <span className="block truncate text-xs text-[var(--muted)]">
                {floorName(p.etaj)} · {p.categorie}
              </span>
            </span>
            <button
              onClick={go(() => imAt(p))}
              className="flex min-h-10 shrink-0 items-center gap-1 rounded-full bg-[var(--accent)] px-3 text-xs font-semibold text-white"
            >
              <MapPin size={14} /> {t('imHere')}
            </button>
            <button
              onClick={go(() => setTarget({ kind: 'place', place: p }))}
              aria-label={t('takeMe')}
              title={t('takeMe')}
              className="grid size-10 shrink-0 place-items-center rounded-full bg-[var(--accent-soft)]"
            >
              <Navigation size={16} />
            </button>
          </li>
        ))}
      </ul>
      {!q && <p className="mt-3 text-center text-[11px] text-[var(--muted)]">{t('indoorNote')}</p>}
    </Sheet>
  )
}
