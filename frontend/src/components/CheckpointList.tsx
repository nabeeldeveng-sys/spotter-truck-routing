import { memo } from 'react'
import { formatTime, formatWind, localTimeZone } from '../lib/format'
import { RISK_RGB } from '../lib/risk'
import type { Checkpoint, RiskLabel } from '../types'

interface Props {
  checkpoints: Checkpoint[]
  onFocus: (checkpoint: Checkpoint) => void
}

function LevelPill({ level }: { level: RiskLabel }) {
  const [r, g, b] = RISK_RGB[level]
  return (
    <span
      className="inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[11px] font-medium whitespace-nowrap"
      style={{ background: `rgba(${r},${g},${b},0.14)`, color: `rgb(${r * 0.7},${g * 0.7},${b * 0.7})` }}
    >
      <span className="h-1.5 w-1.5 rounded-full" style={{ background: `rgb(${r},${g},${b})` }} />
      {level}
    </span>
  )
}

function CheckpointList({ checkpoints, onFocus }: Props) {
  return (
    <div className="overflow-hidden rounded-xl border border-slate-200">
      <table className="w-full text-xs">
        <thead className="bg-slate-50 text-[10px] tracking-wide text-slate-500 uppercase">
          <tr>
            <th className="px-2.5 py-2 text-left font-medium">Mile</th>
            <th className="px-2 py-2 text-left font-medium">ETA {localTimeZone}</th>
            <th className="px-2 py-2 text-left font-medium">Risk</th>
            <th className="px-2 py-2 text-right font-medium" title="Sustained / gusts, mph">Wind</th>
            <th className="px-2.5 py-2 text-right font-medium" title="Rain / snow, inches per hour">Precip</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {checkpoints.map((c) => (
            <tr
              key={c.index}
              onClick={() => onFocus(c)}
              onKeyDown={(e) => e.key === 'Enter' && onFocus(c)}
              tabIndex={0}
              title={c.reasons.join('\n') || 'No weather hazards'}
              className="cursor-pointer transition hover:bg-blue-50/60 focus:bg-blue-50 focus:outline-none"
            >
              <td className="px-2.5 py-1.5 font-medium text-slate-700 tabular-nums">{Math.round(c.mile)}</td>
              <td className="px-2 py-1.5 whitespace-nowrap text-slate-600">{formatTime(c.eta)}</td>
              <td className="px-2 py-1.5">
                <LevelPill level={c.level} />
              </td>
              <td className="px-2 py-1.5 text-right whitespace-nowrap text-slate-600 tabular-nums">
                {c.weather ? formatWind(c.weather.wind_mph, c.weather.gust_mph) : '–'}
              </td>
              <td className="px-2.5 py-1.5 text-right whitespace-nowrap text-slate-600 tabular-nums">
                {c.weather ? (c.weather.snow_in > 0 ? `${c.weather.snow_in.toFixed(2)}″ ❄` : `${c.weather.rain_in.toFixed(2)}″`) : '–'}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

export default memo(CheckpointList)
