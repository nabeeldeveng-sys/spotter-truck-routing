import { ArrowUpDown, Calendar, CircleDot, LoaderCircle, MapPin, Route as RouteIcon, Weight } from 'lucide-react'
import { MAX_DAYS_AHEAD, MAX_LOAD_LB, nextHourLocal, nowLocal, type TripFormState } from '../lib/useTripForm'
import { toLocalInputValue } from '../lib/format'
import type { Interval } from '../types'
import PlaceAutocomplete from './PlaceAutocomplete'

export type PointField = 'origin' | 'destination'

interface Props {
  form: TripFormState
  update: (patch: Partial<TripFormState>) => void
  onSubmit: () => void
  loading: boolean
  error: string | null
  pickMode: PointField | null
  onPickModeChange: (field: PointField | null) => void
}

const INTERVALS: Interval[] = [10, 25, 50]
const LOAD_PRESETS = [
  { label: 'Empty', lb: 0 },
  { label: '20k', lb: 20_000 },
  { label: '35k', lb: 35_000 },
  { label: '45k', lb: 45_000 },
]

function tomorrowAt6(): string {
  const d = new Date()
  d.setDate(d.getDate() + 1)
  d.setHours(6, 0, 0, 0)
  return toLocalInputValue(d)
}

export default function TripForm({ form, update, onSubmit, loading, error, pickMode, onPickModeChange }: Props) {
  const togglePick = (field: PointField) => onPickModeChange(pickMode === field ? null : field)
  const swap = () => update({ origin: form.destination, destination: form.origin })
  const now = new Date()
  const max = new Date(now.getTime() + MAX_DAYS_AHEAD * 86_400_000)

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        onSubmit()
      }}
      className="space-y-4"
    >
      {/* Origin → destination, Google Maps style */}
      <div className="relative flex gap-2.5">
        <div className="flex flex-col items-center pt-3 pb-3" aria-hidden>
          <CircleDot size={16} className="text-emerald-600" />
          <div className="my-1 w-px flex-1 border-l-2 border-dotted border-slate-300" />
          <MapPin size={16} className="text-ink-900" />
        </div>
        <div className="flex-1 space-y-2">
          <PlaceAutocomplete
            label="Origin"
            placeholder="Choose origin"
            value={form.origin}
            onChange={(origin) => update({ origin })}
            picking={pickMode === 'origin'}
            onPickOnMap={() => togglePick('origin')}
          />
          <PlaceAutocomplete
            label="Destination"
            placeholder="Choose destination"
            value={form.destination}
            onChange={(destination) => update({ destination })}
            picking={pickMode === 'destination'}
            onPickOnMap={() => togglePick('destination')}
          />
        </div>
        <button
          type="button"
          onClick={swap}
          disabled={!form.origin && !form.destination}
          title="Swap origin and destination"
          className="self-center rounded-full p-1.5 text-slate-500 transition hover:bg-slate-100 hover:text-slate-800 disabled:opacity-30"
        >
          <ArrowUpDown size={16} />
        </button>
      </div>
      {pickMode && (
        <p className="-mt-2 rounded-lg bg-blue-50 px-3 py-2 text-xs text-blue-900">
          Click the map to set the <b>{pickMode}</b>. Press Esc to cancel.
        </p>
      )}

      <div>
        <FieldLabel icon={<Calendar size={13} />} text="Departure" />
        <input
          type="datetime-local"
          className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm focus:border-brand-600 focus:bg-white focus:ring-2 focus:ring-blue-100 focus:outline-none"
          value={form.departAt}
          min={toLocalInputValue(now)}
          max={toLocalInputValue(max)}
          onChange={(e) => update({ departAt: e.target.value })}
        />
        <div className="mt-1.5 flex gap-1.5">
          <Chip onClick={() => update({ departAt: nowLocal() })}>Now</Chip>
          <Chip onClick={() => update({ departAt: nextHourLocal(3) })}>In 3 h</Chip>
          <Chip onClick={() => update({ departAt: tomorrowAt6() })}>Tomorrow 6 AM</Chip>
        </div>
      </div>

      <div>
        <FieldLabel icon={<Weight size={13} />} text="Load weight" />
        <div className="relative">
          <input
            type="number"
            inputMode="numeric"
            min={0}
            max={MAX_LOAD_LB}
            step={500}
            className="w-full rounded-lg border border-slate-200 bg-slate-50 py-2 pr-10 pl-3 text-sm tabular-nums focus:border-brand-600 focus:bg-white focus:ring-2 focus:ring-blue-100 focus:outline-none"
            value={form.load}
            onChange={(e) => update({ load: e.target.value })}
          />
          <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-xs text-slate-400">lb</span>
        </div>
        <div className="mt-1.5 flex gap-1.5">
          {LOAD_PRESETS.map((p) => (
            <Chip key={p.label} active={Number(form.load) === p.lb} onClick={() => update({ load: String(p.lb) })}>
              {p.label}
            </Chip>
          ))}
        </div>
        <p className="mt-1.5 text-[11px] leading-snug text-slate-500">
          High-wind rules tighten above 30,000 lb and 40,000 lb.
        </p>
      </div>

      <div>
        <FieldLabel text="Weather checkpoint every" />
        <div className="grid grid-cols-3 rounded-lg bg-slate-100 p-1" role="group">
          {INTERVALS.map((mi) => (
            <button
              key={mi}
              type="button"
              aria-pressed={form.intervalMi === mi}
              onClick={() => update({ intervalMi: mi })}
              className={`rounded-md py-1.5 text-sm font-medium transition ${
                form.intervalMi === mi ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-800'
              }`}
            >
              {mi} mi
            </button>
          ))}
        </div>
      </div>

      <label className="flex cursor-pointer items-start justify-between gap-3">
        <span>
          <span className="block text-sm font-medium text-slate-800">Include required rest breaks</span>
          <span className="block text-[11px] leading-snug text-slate-500">
            US Hours of Service: 30 min after 8 h of driving, 10 h off after 11 h.
          </span>
        </span>
        <input
          type="checkbox"
          role="switch"
          className="peer sr-only"
          checked={form.includeHos}
          onChange={(e) => update({ includeHos: e.target.checked })}
        />
        <span
          aria-hidden
          className="relative mt-0.5 h-5 w-9 shrink-0 rounded-full bg-slate-300 transition peer-checked:bg-brand-600 peer-focus-visible:ring-2 peer-focus-visible:ring-blue-300 after:absolute after:top-0.5 after:left-0.5 after:h-4 after:w-4 after:rounded-full after:bg-white after:shadow after:transition peer-checked:after:translate-x-4"
        />
      </label>

      {error && (
        <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          {error}
        </p>
      )}

      <button
        type="submit"
        disabled={loading}
        className="flex w-full items-center justify-center gap-2 rounded-lg bg-ink-900 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-ink-800 disabled:cursor-wait disabled:opacity-70"
      >
        {loading ? <LoaderCircle size={16} className="animate-spin" /> : <RouteIcon size={16} />}
        {loading ? 'Comparing routes…' : 'Compare routes'}
      </button>
    </form>
  )
}

function FieldLabel({ text, icon }: { text: string; icon?: React.ReactNode }) {
  return (
    <span className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-slate-600">
      {icon}
      {text}
    </span>
  )
}

function Chip({ children, onClick, active }: { children: React.ReactNode; onClick: () => void; active?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition ${
        active ? 'border-ink-900 bg-ink-900 text-white' : 'border-slate-200 text-slate-600 hover:border-slate-300 hover:bg-slate-50'
      }`}
    >
      {children}
    </button>
  )
}
