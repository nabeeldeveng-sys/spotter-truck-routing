import { memo } from 'react'
import { formatDuration, formatMiles, formatTime } from '../lib/format'
import { RISK_LEVELS, riskCss } from '../lib/risk'
import type { RiskLabel, Route } from '../types'

interface Props {
  route: Route
  recommended: boolean
  selected: boolean
  onSelect: (id: string) => void
}

const MILES_KEY: Record<RiskLabel, keyof Route['summary']> = {
  Low: 'low_mi',
  Moderate: 'moderate_mi',
  High: 'high_mi',
  Severe: 'severe_mi',
  'No Travel': 'no_travel_mi',
}

function RiskBar({ route }: { route: Route }) {
  const total = route.distance_mi || 1
  return (
    <div className="flex h-2 overflow-hidden rounded-full bg-slate-100" aria-hidden>
      {RISK_LEVELS.map((level) => {
        const miles = route.summary[MILES_KEY[level]] as number
        return miles > 0 ? (
          <div key={level} style={{ width: `${(miles / total) * 100}%`, background: riskCss(level) }} title={`${level}: ${formatMiles(miles)}`} />
        ) : null
      })}
    </div>
  )
}

function RouteCard({ route, recommended, selected, onSelect }: Props) {
  const s = route.summary
  const rests = route.rest_stops.length
  return (
    <button
      type="button"
      onClick={() => onSelect(route.id)}
      aria-pressed={selected}
      className={`w-full rounded-lg border p-3 text-left transition ${
        selected ? 'border-sky-600 bg-sky-50 ring-1 ring-sky-600' : 'border-slate-200 bg-white hover:border-slate-300'
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="font-semibold text-slate-800">{route.name}</span>
        {recommended ? (
          <span className="rounded-full bg-emerald-600 px-2 py-0.5 text-xs font-semibold text-white">Recommended</span>
        ) : (
          <span className="text-xs text-slate-500">#{route.rank}</span>
        )}
      </div>

      <div className="mt-1 flex flex-wrap gap-x-3 text-sm text-slate-700">
        <span>{formatMiles(route.distance_mi)}</span>
        <span>{formatDuration(route.duration_s)}</span>
        <span className="text-slate-500">arrive {formatTime(route.arrival)}</span>
      </div>
      {rests > 0 && (
        <div className="text-xs text-slate-500">
          {formatDuration(route.drive_time_s)} driving + {rests} rest stop{rests > 1 ? 's' : ''}
        </div>
      )}

      <div className="mt-2">
        <RiskBar route={route} />
      </div>
      <dl className="mt-2 grid grid-cols-4 gap-1 text-center text-xs">
        <Stat label="No Travel" value={formatMiles(s.no_travel_mi)} level="No Travel" active={s.no_travel_mi > 0} />
        <Stat label="Severe" value={formatMiles(s.severe_mi)} level="Severe" active={s.severe_mi > 0} />
        <Stat label="High" value={formatMiles(s.high_mi)} level="High" active={s.high_mi > 0} />
        <Stat label="Avg risk" value={`${s.avg_risk.toFixed(2)} / 4`} />
      </dl>
    </button>
  )
}

function Stat({ label, value, level, active }: { label: string; value: string; level?: RiskLabel; active?: boolean }) {
  return (
    <div className="rounded bg-white/70 py-1">
      <dt className="text-slate-500">{label}</dt>
      <dd className="font-semibold" style={{ color: level && active ? riskCss(level) : undefined }}>
        {value}
      </dd>
    </div>
  )
}

export default memo(RouteCard)
