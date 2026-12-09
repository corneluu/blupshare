import { ArrowUp, ArrowUpLeft, ArrowUpRight, CornerUpLeft, CornerUpRight, MapPin, Undo2, Volume2, VolumeX, X, type LucideIcon } from 'lucide-react'
import { useLang } from '../lib/i18n'
import { fmtDist } from '../lib/mapUtil'
import type { NavSession, View } from '../lib/indoor/session'

const ICON: Record<string, LucideIcon> = {
  straight: ArrowUp,
  right: CornerUpRight,
  left: CornerUpLeft,
  'slight-right': ArrowUpRight,
  'slight-left': ArrowUpLeft,
  uturn: Undo2,
  arrive: MapPin,
}

// Google-Maps-style turn card, only while guidance runs. Texts ("În 12 m", "la dreapta, lângă ZARA") come from nav.js (Romanian, like the voice).
export default function GuideBanner({ view, s }: { view: View; s: NavSession }) {
  const { t } = useLang()
  const ins = view.ins
  if (!view.guiding || !ins) return null
  const Icon = ICON[ins.type] ?? ArrowUp
  const min = Math.max(1, Math.round(view.remainM / 1.3 / 60))
  return (
    <div
      role="status"
      aria-live="off"
      className={`absolute inset-x-3 top-[max(env(safe-area-inset-top),12px)] z-30 overflow-hidden rounded-3xl bg-slate-900/95 text-white backdrop-blur shadow-xl transition ${ins.now ? 'ring-4 ring-white/70' : ''}`}
    >
      <div className="flex items-center gap-3 p-3">
        <div className="grid size-16 shrink-0 place-items-center rounded-2xl bg-[var(--accent)]">
          <Icon size={40} strokeWidth={2.6} aria-hidden />
        </div>
        <div className="min-w-0 flex-1">
          <div className="text-2xl leading-tight font-extrabold">{ins.main}</div>
          <div className="truncate text-sm font-semibold opacity-95">{ins.sub}</div>
        </div>
        <div className="flex shrink-0 flex-col gap-1">
          <button onClick={() => s.setMuted(!view.muted)} aria-label={view.muted ? t('voiceOn') : t('voiceOff')} aria-pressed={view.muted} className="grid size-9 place-items-center rounded-full hover:bg-white/20">
            {view.muted ? <VolumeX size={20} /> : <Volume2 size={20} />}
          </button>
          <button onClick={() => s.stopGuide()} aria-label={t('guideStop')} title={t('guideStop')} className="grid size-9 place-items-center rounded-full hover:bg-white/20">
            <X size={20} />
          </button>
        </div>
      </div>
      <div className="flex items-center justify-between gap-2 bg-black/20 px-4 py-1.5 text-xs font-semibold">
        <span className="truncate">{ins.then || ' '}</span>
        <span className="shrink-0">{t('guideLeft', { d: fmtDist(view.remainM), n: min })}</span>
      </div>
    </div>
  )
}
