import { Bed, CircleCheck, Clock, CloudRain, Snowflake, Wind } from 'lucide-react'
import { memo, useMemo } from 'react'
import { formatDuration, formatMiles, formatTime } from '../lib/format'
import { RISK_LEVELS, riskCss } from '../lib/risk'
import { routeCss, routeLetter } from '../lib/routeColors'
import type { RiskLabel, Route } from '../types'

interface Props {
  route: Route
  recommended: boolean
  blocked: boolean // every route crosses No Travel
  selected: boolean
  onSelect: (id: string) => void
}

const MILES_KEY: Record<RiskLabel, 'low_mi' | 'moderate_mi' | 'high_mi' | 'severe_mi' | 'no_travel_mi'> = {
  Low: 'low_mi',
  Moderate: 'moderate_mi',
  High: 'high_mi',
  Severe: 'severe_mi',
  'No Travel': 'no_travel_mi',
}

/** The worst forecast value met anywhere along the route, at the truck's ETA. */
function peakWeather(route: Route) {
  let gust = 0
  let rain = 0
  let snow = 0
  for (const c of route.checkpoints) {
    if (!c.weather) continue
    gust = Math.max(gust, c.weather.gust_mph ?? c.weather.wind_mph)
    rain = Math.max(rain, c.weather.rain_in)
    snow = Math.max(snow, c.weather.snow_in)
  }
  return { gust, rain, snow }
}

function RouteCard({ route, recommended, blocked, selected, onSelect }: Props) {
  const s = route.summary
  const rests = route.rest_stops.length
  const peak = useMemo(() => peakWeather(route), [route])
  const levels = RISK_LEVELS.map((level) => ({ level, miles: s[MILES_KEY[level]] })).filter((l) => l.miles >= 0.5)
  const hazardous = s.high_mi + s.severe_mi + s.no_travel_mi >= 0.5
  const total = route.distance_mi || 1

  return (
    <button
      type="button"
      onClick={() => onSelect(route.id)}
      aria-pressed={selected}
      className={`group w-full rounded-xl border bg-white p-3.5 text-left transition ${
        selected ? 'border-transparent shadow-md ring-2' : 'border-slate-200 hover:border-slate-300 hover:shadow-sm'
      }`}
      style={selected ? ({ '--tw-ring-color': routeCss(route.id) } as React.CSSProperties) : undefined}
    >
      <div className="flex items-center gap-2">
        <span
          className="flex h-5 w-5 items-center justify-center rounded-md text-[11px] font-bold text-white"
          style={{ background: routeCss(route.id) }}
        >
          {routeLetter(route.id)}
        </span>
        <span className="text-sm font-semibold text-slate-800">{route.name}</span>
        {recommended && (
          <span
            className={`rounded-full px-2 py-0.5 text-[10px] font-semibold tracking-wide text-white uppercase ${
              blocked ? 'bg-purple-700' : 'bg-emerald-600'
            }`}
          >
            {blocked ? 'Least risky' : 'Best'}
          </span>
        )}
        <span className="ml-auto text-xs text-slate-400">Rank {route.rank}</span>
      </div>

      <div className="mt-2 flex items-baseline gap-2">
        <span className="text-xl font-semibold tracking-tight text-slate-900 tabular-nums">{formatDuration(route.duration_s)}</span>
        <span className="text-sm text-slate-500 tabular-nums">{formatMiles(route.distance_mi)}</span>
      </div>
      <div className="mt-0.5 flex flex-wrap items-center gap-x-3 text-xs text-slate-500">
        <span className="flex items-center gap-1">
          <Clock size={12} /> Arrives {formatTime(route.arrival)}
        </span>
        {rests > 0 && (
          <span className="flex items-center gap-1">
            <Bed size={12} /> {rests} rest stop{rests > 1 ? 's' : ''}
          </span>
        )}
      </div>

      {/* Miles in each risk level: the bar, then the numbers behind it */}
      <div className="mt-3 flex h-2 gap-px overflow-hidden rounded-full bg-slate-100" aria-hidden>
        {levels.map(({ level, miles }) => (
          <div key={level} style={{ width: `${(miles / total) * 100}%`, background: riskCss(level) }} />
        ))}
      </div>
      <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-slate-600">
        {levels.map(({ level, miles }) => (
          <span key={level} className="flex items-center gap-1 tabular-nums">
            <span className="h-2 w-2 rounded-full" style={{ background: riskCss(level) }} />
            {level} {Math.round(miles)} mi
          </span>
        ))}
      </div>
      {!hazardous && (
        <p className="mt-1.5 flex items-center gap-1 text-[11px] font-medium text-emerald-700">
          <CircleCheck size={12} /> No High, Severe or No Travel miles
        </p>
      )}

      <div className="mt-2.5 flex items-center gap-2.5 border-t whitespace-nowrap border-slate-100 pt-2.5 text-[11px] text-slate-500">
        <span className="text-[10px] font-medium tracking-wide text-slate-400 uppercase">Worst</span>
        <span className="flex items-center gap-1 tabular-nums" title="Highest wind gust at any checkpoint">
          <Wind size={12} /> {Math.round(peak.gust)} mph
        </span>
        <span className="flex items-center gap-1 tabular-nums" title="Heaviest rain at any checkpoint">
          <CloudRain size={12} /> {peak.rain.toFixed(2)}″/h
        </span>
        <span className="flex items-center gap-1 tabular-nums" title="Heaviest snow at any checkpoint">
          <Snowflake size={12} /> {peak.snow.toFixed(1)}″/h
        </span>
        <span
          className="ml-auto tabular-nums"
          title="Distance-weighted average risk: 0 = all Low, 1 = Moderate, 2 = High, 3 = Severe, 4 = No Travel"
        >
          Avg <b className="text-slate-700">{s.avg_risk.toFixed(2)}</b>
          <span className="text-slate-400">/4</span>
        </span>
      </div>
    </button>
  )
}

export default memo(RouteCard)
