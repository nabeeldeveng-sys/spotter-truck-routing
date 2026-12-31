import { memo } from 'react'
import { formatTime, localTimeZone } from '../lib/format'
import { riskCss } from '../lib/risk'
import type { Checkpoint } from '../types'

interface Props {
  checkpoints: Checkpoint[]
  onFocus: (checkpoint: Checkpoint) => void
}

function CheckpointList({ checkpoints, onFocus }: Props) {
  return (
    <div className="overflow-hidden rounded-lg border border-slate-200">
      <table className="w-full text-xs">
        <thead className="bg-slate-50 text-slate-500">
          <tr>
            <th className="px-2 py-1.5 text-left font-medium">Mile</th>
            <th className="px-2 py-1.5 text-left font-medium">ETA ({localTimeZone})</th>
            <th className="px-2 py-1.5 text-left font-medium">Risk</th>
            <th className="px-2 py-1.5 text-right font-medium" title="Sustained / gusts">Wind mph</th>
            <th className="px-2 py-1.5 text-right font-medium" title="Rain / snow, inches per hour">Rain / Snow</th>
          </tr>
        </thead>
        <tbody>
          {checkpoints.map((c) => (
            <tr
              key={c.index}
              onClick={() => onFocus(c)}
              title={c.reasons.join('\n') || 'No weather hazards'}
              className="cursor-pointer border-t border-slate-100 hover:bg-sky-50"
            >
              <td className="px-2 py-1.5 tabular-nums">{Math.round(c.mile)}</td>
              <td className="px-2 py-1.5 whitespace-nowrap">{formatTime(c.eta)}</td>
              <td className="px-2 py-1.5">
                <span className="inline-flex items-center gap-1 whitespace-nowrap">
                  <span className="h-2.5 w-2.5 rounded-full" style={{ background: riskCss(c.level) }} />
                  {c.level}
                </span>
              </td>
              <td className="px-2 py-1.5 text-right tabular-nums">
                {c.weather ? `${Math.round(c.weather.wind_mph)} / ${c.weather.gust_mph == null ? '–' : Math.round(c.weather.gust_mph)}` : '–'}
              </td>
              <td className="px-2 py-1.5 text-right tabular-nums">
                {c.weather ? `${c.weather.rain_in.toFixed(2)} / ${c.weather.snow_in.toFixed(2)}` : '–'}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

export default memo(CheckpointList)
