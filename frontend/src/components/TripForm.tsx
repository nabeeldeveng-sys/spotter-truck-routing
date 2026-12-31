import { useState } from 'react'
import { toLocalInputValue } from '../lib/format'
import type { Interval, Place, PlanRequest } from '../types'
import PlaceAutocomplete from './PlaceAutocomplete'

export type PointField = 'origin' | 'destination'

interface Props {
  loading: boolean
  onSubmit: (request: PlanRequest) => void
  origin: Place | null
  destination: Place | null
  onOriginChange: (place: Place | null) => void
  onDestinationChange: (place: Place | null) => void
  pickMode: PointField | null
  onPickModeChange: (field: PointField | null) => void
}

const INTERVALS: Interval[] = [10, 25, 50]
const MAX_DAYS_AHEAD = 7

function defaultDeparture(): string {
  const d = new Date(Date.now() + 60 * 60 * 1000)
  d.setMinutes(0, 0, 0)
  return toLocalInputValue(d)
}

export default function TripForm({
  loading,
  onSubmit,
  origin,
  destination,
  onOriginChange,
  onDestinationChange,
  pickMode,
  onPickModeChange,
}: Props) {
  const [departAt, setDepartAt] = useState(defaultDeparture)
  const [load, setLoad] = useState('35000')
  const [intervalMi, setIntervalMi] = useState<Interval>(25)
  const [includeHos, setIncludeHos] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    const loadLb = Number(load)
    if (!origin || !destination) return setError('Choose an origin and a destination: type and pick a suggestion, or click 📍 / right-click the map.')
    if (!departAt) return setError('Choose a departure time.')
    if (!Number.isFinite(loadLb) || loadLb < 0 || loadLb > 80000) return setError('Load must be between 0 and 80,000 lb.')
    setError(null)
    onSubmit({
      origin,
      destination,
      depart_at: new Date(departAt).toISOString(),
      load_lb: loadLb,
      interval_mi: intervalMi,
      include_hos: includeHos,
    })
  }

  const swap = () => {
    onOriginChange(destination)
    onDestinationChange(origin)
  }
  const togglePick = (field: PointField) => onPickModeChange(pickMode === field ? null : field)

  const now = new Date()
  const max = new Date(now.getTime() + MAX_DAYS_AHEAD * 24 * 3600 * 1000)

  return (
    <form onSubmit={submit} className="space-y-3">
      <PlaceAutocomplete
        label="Origin"
        placeholder="e.g. Dallas, TX"
        value={origin}
        onChange={onOriginChange}
        picking={pickMode === 'origin'}
        onPickOnMap={() => togglePick('origin')}
      />
      <div className="-my-1 flex justify-end">
        <button
          type="button"
          onClick={swap}
          disabled={!origin || !destination}
          className="text-xs text-sky-700 hover:underline disabled:text-slate-400 disabled:no-underline"
        >
          ⇅ Swap
        </button>
      </div>
      <PlaceAutocomplete
        label="Destination"
        placeholder="e.g. Houston, TX"
        value={destination}
        onChange={onDestinationChange}
        picking={pickMode === 'destination'}
        onPickOnMap={() => togglePick('destination')}
      />
      {pickMode && (
        <p className="rounded-md bg-sky-50 px-3 py-2 text-xs text-sky-800">
          Click the map to set the {pickMode}. Press Esc to cancel. Tip: right-click the map anytime.
        </p>
      )}

      <div className="grid grid-cols-2 gap-3">
        <label className="block">
          <span className="mb-1 block text-xs font-medium text-slate-600">Departure</span>
          <input
            type="datetime-local"
            className="w-full rounded-md border border-slate-300 px-2 py-2 text-sm shadow-sm focus:border-sky-500 focus:outline-none"
            value={departAt}
            min={toLocalInputValue(now)}
            max={toLocalInputValue(max)}
            onChange={(e) => setDepartAt(e.target.value)}
          />
        </label>
        <label className="block">
          <span className="mb-1 block text-xs font-medium text-slate-600">Load weight (lb)</span>
          <input
            type="number"
            inputMode="numeric"
            min={0}
            max={80000}
            step={500}
            className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm shadow-sm focus:border-sky-500 focus:outline-none"
            value={load}
            onChange={(e) => setLoad(e.target.value)}
          />
        </label>
      </div>

      <fieldset>
        <legend className="mb-1 text-xs font-medium text-slate-600">Weather checkpoint every</legend>
        <div className="inline-flex rounded-md border border-slate-300 p-0.5">
          {INTERVALS.map((mi) => (
            <button
              key={mi}
              type="button"
              aria-pressed={intervalMi === mi}
              onClick={() => setIntervalMi(mi)}
              className={`rounded px-3 py-1 text-sm ${intervalMi === mi ? 'bg-sky-600 text-white' : 'text-slate-700 hover:bg-slate-100'}`}
            >
              {mi} mi
            </button>
          ))}
        </div>
      </fieldset>

      <label className="flex items-start gap-2 text-sm text-slate-700">
        <input type="checkbox" className="mt-0.5" checked={includeHos} onChange={(e) => setIncludeHos(e.target.checked)} />
        <span>
          Include required rest breaks
          <span className="block text-xs text-slate-500">
            US Hours of Service: 30 min after 8 h driving, 10 h rest after 11 h. Shifts later ETAs.
          </span>
        </span>
      </label>

      {error && <p className="text-sm text-red-600">{error}</p>}

      <button
        type="submit"
        disabled={loading}
        className="w-full rounded-md bg-sky-700 py-2.5 text-sm font-semibold text-white shadow hover:bg-sky-800 disabled:cursor-wait disabled:opacity-60"
      >
        {loading ? 'Planning routes…' : 'Plan routes'}
      </button>
    </form>
  )
}
