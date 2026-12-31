import { useEffect, useRef, useState } from 'react'
import { FORECAST_HOURS, getForecastHour, setForecastHour, useForecastHour } from '../lib/forecastClock'
import { formatTime } from '../lib/format'
import { METRIC_LABELS, type Metric } from '../lib/heatmapRaster'
import { RISK_LEVELS, riskCss } from '../lib/risk'

interface Props {
  startMs: number // time at slider 0 (departure hour)
  metric: Metric
  onMetricChange: (metric: Metric) => void
  status: 'loading' | 'ready' | 'retrying' | 'error'
  statusMessage?: string
  truckStatusAt: (hour: number) => string
}

const PLAY_HOURS_PER_SECOND = 4

export default function ForecastSlider({ startMs, metric, onMetricChange, status, statusMessage, truckStatusAt }: Props) {
  const hour = useForecastHour()
  const [playing, setPlaying] = useState(false)
  const frame = useRef<number>(0)

  // Play: advance the clock every animation frame (smooth, pauses in background tabs).
  useEffect(() => {
    if (!playing) return
    let last = performance.now()
    const tick = (now: number) => {
      const next = getForecastHour() + ((now - last) / 1000) * PLAY_HOURS_PER_SECOND
      last = now
      if (next >= FORECAST_HOURS) {
        setForecastHour(FORECAST_HOURS)
        setPlaying(false)
        return
      }
      setForecastHour(next)
      frame.current = requestAnimationFrame(tick)
    }
    frame.current = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame.current)
  }, [playing])

  const togglePlay = () => {
    if (!playing && getForecastHour() >= FORECAST_HOURS) setForecastHour(0)
    setPlaying((p) => !p)
  }

  const time = new Date(startMs + hour * 3600 * 1000)

  return (
    <div className="pointer-events-auto rounded-xl border border-slate-200 bg-white/95 p-3 shadow-lg backdrop-blur">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <button
          type="button"
          onClick={togglePlay}
          className="flex h-8 w-8 items-center justify-center rounded-full bg-sky-700 text-white hover:bg-sky-800"
          aria-label={playing ? 'Pause forecast animation' : 'Play forecast animation'}
        >
          {playing ? '❚❚' : '▶'}
        </button>
        <div className="min-w-[9rem]">
          <div className="text-sm font-semibold text-slate-800">{formatTime(time)}</div>
          <div className="text-xs text-slate-500">
            +{Math.floor(hour)} h after departure · {truckStatusAt(hour)}
          </div>
        </div>
        <div className="inline-flex rounded-md border border-slate-300 p-0.5 text-xs" role="group" aria-label="Heatmap layer">
          {(Object.keys(METRIC_LABELS) as Metric[]).map((m) => (
            <button
              key={m}
              type="button"
              aria-pressed={metric === m}
              onClick={() => onMetricChange(m)}
              className={`rounded px-2 py-1 ${metric === m ? 'bg-slate-800 text-white' : 'text-slate-700 hover:bg-slate-100'}`}
            >
              {METRIC_LABELS[m]}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-2 text-[11px] text-slate-600">
          {RISK_LEVELS.map((l) => (
            <span key={l} className="flex items-center gap-1">
              <span className="h-2.5 w-2.5 rounded-sm" style={{ background: riskCss(l) }} />
              {l}
            </span>
          ))}
        </div>
      </div>

      <input
        type="range"
        min={0}
        max={FORECAST_HOURS}
        step={0.05}
        value={hour}
        onChange={(e) => {
          setPlaying(false)
          setForecastHour(Number(e.target.value))
        }}
        className="mt-2 w-full accent-sky-700"
        aria-label="Forecast hour"
      />
      <div className="flex justify-between text-[11px] text-slate-400">
        <span>Departure</span>
        <span>+12 h</span>
        <span>+24 h</span>
        <span>+36 h</span>
        <span>+48 h</span>
      </div>
      {status !== 'ready' && (
        <p className={`mt-1 text-xs ${status === 'error' ? 'text-red-600' : 'text-slate-500'}`}>
          {statusMessage ?? (status === 'loading' ? 'Loading corridor weather…' : '')}
        </p>
      )}
    </div>
  )
}
