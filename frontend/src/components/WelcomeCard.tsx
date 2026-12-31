import { CloudLightning, MapPin, Route as RouteIcon, Sparkles } from 'lucide-react'
import type { Place } from '../types'

export interface ExampleTrip {
  title: string
  note: string
  origin: Place
  destination: Place
  load: number
  includeHos?: boolean
}

// Hand-picked trips that show different parts of the app in one click.
const EXAMPLE_TRIPS: ExampleTrip[] = [
  {
    title: 'Dallas → Houston',
    note: 'Short haul, ~240 mi',
    origin: { lat: 32.7767, lon: -96.797, label: 'Dallas, TX' },
    destination: { lat: 29.7604, lon: -95.3698, label: 'Houston, TX' },
    load: 35_000,
  },
  {
    title: 'Denver → Salt Lake City',
    note: 'I-80 Wyoming wind corridor',
    origin: { lat: 39.7392, lon: -104.9903, label: 'Denver, CO' },
    destination: { lat: 40.7608, lon: -111.891, label: 'Salt Lake City, UT' },
    load: 42_000,
  },
  {
    title: 'Seattle → Boise',
    note: 'Cascade & Blue Mountain passes',
    origin: { lat: 47.6062, lon: -122.3321, label: 'Seattle, WA' },
    destination: { lat: 43.615, lon: -116.2023, label: 'Boise, ID' },
    load: 30_000,
  },
  {
    title: 'Chicago → Denver',
    note: '1,000 mi with rest breaks',
    origin: { lat: 41.8781, lon: -87.6298, label: 'Chicago, IL' },
    destination: { lat: 39.7392, lon: -104.9903, label: 'Denver, CO' },
    load: 35_000,
    includeHos: true,
  },
]

const STEPS = [
  { icon: MapPin, text: 'Set origin and destination: type an address, or right-click the map.' },
  { icon: CloudLightning, text: 'We forecast wind, rain and snow at the hour your truck reaches each checkpoint.' },
  { icon: RouteIcon, text: 'Three truck routes are ranked by Severe and High-risk miles, then travel time.' },
]

/** The example-trip buttons; on phones they sit under the form instead of in the welcome card. */
export function ExampleTrips({ onExample }: { onExample: (trip: ExampleTrip) => void }) {
  return (
    <div>
      <p className="mb-2 flex items-center gap-1.5 text-xs font-semibold tracking-wide text-slate-500 uppercase">
        <Sparkles size={13} /> Try an example
      </p>
      <div className="grid grid-cols-2 gap-2">
        {EXAMPLE_TRIPS.map((trip) => (
          <button
            key={trip.title}
            type="button"
            onClick={() => onExample(trip)}
            className="rounded-xl border border-slate-200 px-3 py-2 text-left transition hover:border-brand-600 hover:bg-blue-50/50"
          >
            <span className="block text-sm font-medium text-slate-800">{trip.title}</span>
            <span className="block text-[11px] text-slate-500">{trip.note}</span>
          </button>
        ))}
      </div>
    </div>
  )
}

export default function WelcomeCard({ onExample }: { onExample: (trip: ExampleTrip) => void }) {
  return (
    <div className="pointer-events-auto w-full max-w-md rounded-2xl border border-white/60 bg-white/95 p-6 shadow-panel backdrop-blur">
      <h2 className="text-lg font-semibold tracking-tight text-ink-900">Find the safest way there</h2>
      <p className="mt-1 text-sm text-slate-500">Weather risk along every route, timed to when you'll actually be there.</p>

      <ol className="mt-4 space-y-3">
        {STEPS.map(({ icon: Icon, text }, i) => (
          <li key={i} className="flex gap-3 text-sm text-slate-700">
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-blue-50 text-brand-600">
              <Icon size={15} />
            </span>
            <span className="pt-1">{text}</span>
          </li>
        ))}
      </ol>

      <div className="mt-5 border-t border-slate-100 pt-4">
        <ExampleTrips onExample={onExample} />
      </div>
    </div>
  )
}
