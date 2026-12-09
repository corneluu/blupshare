import { useEffect, useState, type ReactNode } from 'react'
import type { Map as MlMap } from 'maplibre-gl'
import { Box, LocateFixed, Maximize2, Minus, Navigation2, Plus } from 'lucide-react'
import { useLang } from '../lib/i18n'

type Props = {
  mapRef: { current: MlMap | null }
  threeD: boolean
  onToggle3D: () => void
  onFit: () => void
  onMe: () => void
  canFit: boolean
  canMe: boolean
}

function Btn({ label, on, onClick, children, className = '' }: { label: string; on?: boolean; onClick: () => void; children: ReactNode; className?: string }) {
  return (
    <button
      onClick={onClick}
      aria-label={label}
      aria-pressed={on}
      title={label}
      className={`grid size-11 place-items-center transition active:scale-90 ${on ? 'text-[var(--accent)]' : 'text-[var(--text)]'} ${className}`}
    >
      {children}
    </button>
  )
}

// Stacked pill on the right side of the map. Only what's useful right now:
// zoom buttons only with a mouse (phones pinch), north only when the map is turned or tilted,
// fit / me only when there is something to show.
export default function MapControls({ mapRef, threeD, onToggle3D, onFit, onMe, canFit, canMe }: Props) {
  const { t } = useLang()
  const [bearing, setBearing] = useState(0)
  const [pitch, setPitch] = useState(0)

  useEffect(() => {
    const map = mapRef.current
    if (!map) return
    const f = () => {
      setBearing(map.getBearing())
      setPitch(map.getPitch())
    }
    map.on('rotate', f)
    map.on('pitch', f)
    f()
    return () => {
      map.off('rotate', f)
      map.off('pitch', f)
    }
  }, [mapRef])

  return (
    <div className="pointer-events-auto flex flex-col divide-y divide-[var(--line)] overflow-hidden rounded-3xl bg-[var(--surface)] shadow-lg">
      <Btn label={t('zoomIn')} onClick={() => mapRef.current?.zoomIn()} className="hidden [@media(pointer:fine)]:grid">
        <Plus size={22} />
      </Btn>
      <Btn label={t('zoomOut')} onClick={() => mapRef.current?.zoomOut()} className="hidden [@media(pointer:fine)]:grid">
        <Minus size={22} />
      </Btn>
      {(Math.abs(bearing) > 1 || (pitch > 1 && !threeD)) && (
        <Btn label={t('resetNorth')} onClick={() => mapRef.current?.easeTo({ bearing: 0, pitch: threeD ? mapRef.current.getPitch() : 0 })}>
          <Navigation2 size={22} style={{ transform: `rotate(${-bearing}deg)` }} className="text-rose-500" />
        </Btn>
      )}
      {canFit && (
        <Btn label={t('fitAll')} onClick={onFit}>
          <Maximize2 size={20} />
        </Btn>
      )}
      {canMe && (
        <Btn label={t('center')} onClick={onMe}>
          <LocateFixed size={22} />
        </Btn>
      )}
      <Btn label={t('buildings3d')} on={threeD} onClick={onToggle3D}>
        <Box size={22} />
      </Btn>
    </div>
  )
}
