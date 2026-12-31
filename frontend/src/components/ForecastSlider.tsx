import { CloudRain, Flag, Gauge, LoaderCircle, Pause, Play, RotateCcw, Snowflake, Truck, Wind } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { FORECAST_HOURS, HOUR_MS, getForecastHour, setForecastHour, useForecastHour } from '../lib/forecastClock'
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
  /** The selected route's departure and arrival, in hours on this timeline. */
  trip: { startHour: number; endHour: number } | null
}

// Two playback modes, each with its own button:
//  - trip: departure → arrival of the selected route, in about TRIP_PLAY_SECONDS
//    whatever its length, then stops (the button turns into "Replay trip").
//  - forecast: the whole 0–48 h weather window at FORECAST_SPEED.
type PlayMode = 'trip' | 'forecast'
const TRIP_PLAY_SECONDS = 6
const MIN_TRIP_SPEED = 0.5 // hours per second
const FORECAST_SPEED = 4
const METRIC_ICONS: Record<Metric, typeof Gauge> = { risk: Gauge, wind: Wind, rain: CloudRain, snow: Snowflake }
const dayFormat = new Intl.DateTimeFormat(undefined, { weekday: 'short' })

export default function ForecastSlider({ startMs, metric, onMetricChange, status, statusMessage, truckStatusAt, trip }: Props) {
  const hour = useForecastHour()
  const [mode, setMode] = useState<PlayMode>('trip') // what the last Play button started
  const [playing, setPlaying] = useState(false)
  const frame = useRef<number>(0)

  const tripStart = trip ? Math.max(0, trip.startHour) : 0
  const tripEnd = trip ? Math.min(trip.endHour, FORECAST_HOURS) : null
  const tripSpeed = tripEnd === null ? FORECAST_SPEED : Math.min(FORECAST_SPEED, Math.max(MIN_TRIP_SPEED, (tripEnd - tripStart) / TRIP_PLAY_SECONDS))

  // Advance the clock every animation frame (smooth, pauses in background tabs).
  useEffect(() => {
    if (!playing) return
    const speed = mode === 'trip' ? tripSpeed : FORECAST_SPEED
    const stopAt = mode === 'trip' && tripEnd !== null ? tripEnd : FORECAST_HOURS
    let last = performance.now()
    const tick = (now: number) => {
      const next = getForecastHour() + ((now - last) / 1000) * speed
      last = now
      if (next >= stopAt) {
        setForecastHour(stopAt)
        setPlaying(false)
        return
      }
      setForecastHour(next)
      frame.current = requestAnimationFrame(tick)
    }
    frame.current = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame.current)
  }, [playing, mode, tripEnd, tripSpeed])

  const atTripEnd = tripEnd !== null && hour >= tripEnd - 1e-6

  const pressTrip = () => {
    if (playing && mode === 'trip') return setPlaying(false)
    const h = getForecastHour()
    // Resume a paused trip; otherwise (finished, or coming from the forecast) start at departure.
    const resume = mode === 'trip' && h > tripStart && !atTripEnd
    if (!resume) setForecastHour(tripStart)
    setMode('trip')
    setPlaying(true)
  }

  const pressForecast = () => {
    if (playing && mode === 'forecast') return setPlaying(false)
    const h = getForecastHour()
    const resume = mode === 'forecast' && h > 0 && h < FORECAST_HOURS
    if (!resume) setForecastHour(0)
    setMode('forecast')
    setPlaying(true)
  }

  // Midnight markers along the track, so the timeline reads as real days.
  const dayTicks = useMemo(() => {
    const ticks: { pct: number; label: string }[] = []
    const d = new Date(startMs)
    d.setHours(24, 0, 0, 0)
    while (d.getTime() < startMs + FORECAST_HOURS * HOUR_MS) {
      ticks.push({ pct: ((d.getTime() - startMs) / (FORECAST_HOURS * HOUR_MS)) * 100, label: dayFormat.format(d) })
      d.setDate(d.getDate() + 1)
    }
    return ticks
  }, [startMs])

  const time = new Date(startMs + hour * HOUR_MS)
  const pct = (h: number) => `${(Math.min(Math.max(h, 0), FORECAST_HOURS) / FORECAST_HOURS) * 100}%`
  const arrived = atTripEnd
  const tripPlaying = playing && mode === 'trip'
  const forecastPlaying = playing && mode === 'forecast'

  return (
    <div className="pointer-events-auto rounded-2xl bg-white/95 p-3.5 shadow-panel backdrop-blur md:p-4">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
        <div className="flex shrink-0 gap-2">
          {trip && (
            <button
              type="button"
              onClick={pressTrip}
              className="flex h-9 items-center gap-1.5 rounded-full bg-ink-900 pr-4 pl-3 text-sm font-semibold text-white shadow transition hover:bg-ink-800"
            >
              {tripPlaying ? (
                <Pause size={14} fill="currentColor" />
              ) : atTripEnd ? (
                <RotateCcw size={14} strokeWidth={2.5} />
              ) : (
                <Play size={14} fill="currentColor" />
              )}
              {tripPlaying ? 'Pause' : atTripEnd ? 'Replay trip' : 'Play trip'}
            </button>
          )}
          <button
            type="button"
            onClick={pressForecast}
            className="flex h-9 items-center gap-1.5 rounded-full border border-slate-300 bg-white pr-4 pl-3 text-sm font-medium text-slate-700 transition hover:border-slate-400 hover:bg-slate-50"
          >
            {forecastPlaying ? <Pause size={14} fill="currentColor" /> : <Play size={14} fill="currentColor" />}
            {forecastPlaying ? 'Pause' : '48 h forecast'}
          </button>
        </div>

        <div className="min-w-[10rem]">
          <div className="text-base font-semibold text-slate-900 tabular-nums">{formatTime(time)}</div>
          <div className="flex items-center gap-1.5 text-xs text-slate-500">
            <span className="tabular-nums">+{Math.floor(hour)} h</span>
            <span aria-hidden>·</span>
            <Truck size={12} className="text-orange-600" />
            <span className={arrived ? 'font-medium text-orange-700' : undefined}>{truckStatusAt(hour)}</span>
          </div>
        </div>

        <div className="ml-auto flex rounded-lg bg-slate-100 p-1 text-xs" role="group" aria-label="Heatmap layer">
          {(Object.keys(METRIC_LABELS) as Metric[]).map((m) => {
            const Icon = METRIC_ICONS[m]
            return (
              <button
                key={m}
                type="button"
                aria-pressed={metric === m}
                onClick={() => onMetricChange(m)}
                className={`flex items-center gap-1 rounded-md px-2.5 py-1 font-medium transition ${
                  metric === m ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                <Icon size={13} />
                {METRIC_LABELS[m]}
              </button>
            )
          })}
        </div>
      </div>

      <div className="relative mt-2">
        {trip && tripEnd !== null && (
          <div className="relative mb-1 h-4 text-[10px] font-medium whitespace-nowrap text-orange-700">
            <span
              className="absolute flex items-center gap-1"
              style={
                // Anchor the flag so it never runs off either end of the track.
                tripEnd / FORECAST_HOURS > 0.8
                  ? { right: `calc(100% - ${pct(tripEnd)})` }
                  : tripEnd / FORECAST_HOURS < 0.2
                    ? { left: `max(0px, calc(${pct(tripEnd)} - 12px))` }
                    : { left: pct(tripEnd), transform: 'translateX(-50%)' }
              }
            >
              <Flag size={10} /> Arrives {formatTime(new Date(startMs + trip.endHour * HOUR_MS))}
              {trip.endHour > FORECAST_HOURS && ' (after +48 h)'}
            </span>
          </div>
        )}
        {/* Track: grey base, orange trip window, blue progress. The input sits on top. */}
        <div className="pointer-events-none absolute inset-x-0 bottom-[22px] h-1.5" aria-hidden>
          <div className="absolute inset-0 rounded-full bg-slate-200" />
          {trip && (
            <div
              className="absolute -inset-y-[3px] rounded-full bg-orange-300/70"
              style={{ left: pct(trip.startHour), width: `calc(${pct(tripEnd ?? 0)} - ${pct(trip.startHour)})` }}
            />
          )}
          <div className="absolute inset-y-0 left-0 rounded-full bg-brand-600" style={{ width: pct(hour) }} />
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
          onKeyDown={(e) => {
            // Fine steps keep dragging smooth; arrow keys move a whole hour.
            const delta = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[e.key]
            if (!delta) return
            e.preventDefault()
            setPlaying(false)
            setForecastHour(Math.round(getForecastHour()) + delta)
          }}
          className="timeline relative block w-full"
          aria-label="Forecast hour"
          aria-valuetext={formatTime(time)}
        />
        <div className="relative mt-1.5 h-4 text-[10px] text-slate-400">
          <span className="absolute left-0">Departure</span>
          {dayTicks.map((t) => (
            <span key={t.pct} className="absolute -translate-x-1/2 font-medium text-slate-500" style={{ left: `${t.pct}%` }}>
              {t.label}
            </span>
          ))}
          <span className="absolute right-0">+48 h</span>
        </div>
      </div>

      <div className="mt-1 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-600">
          {RISK_LEVELS.map((l) => (
            <span key={l} className="flex items-center gap-1">
              <span className="h-2.5 w-2.5 rounded-full" style={{ background: riskCss(l) }} />
              {l}
            </span>
          ))}
          <span className="flex items-center gap-1 border-l border-slate-200 pl-3">
            <span className="h-3 w-3 rounded-full border-2 border-ink-900 bg-orange-600" /> Truck
          </span>
          {trip && (
            <span className="flex items-center gap-1">
              <span className="h-2.5 w-2.5 rounded-full border-2 border-ink-900 bg-white" /> Rest stop
            </span>
          )}
        </div>
        {status !== 'ready' && (
          <p className={`flex items-center gap-1.5 text-[11px] ${status === 'error' ? 'text-red-600' : 'text-slate-500'}`}>
            {status !== 'error' && <LoaderCircle size={12} className="animate-spin" />}
            {statusMessage ?? 'Loading corridor weather…'}
          </p>
        )}
      </div>
    </div>
  )
}
