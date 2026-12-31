import { useMutation } from '@tanstack/react-query'
import { Truck } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { planTrip, reverseGeocode } from './api'
import CheckpointList from './components/CheckpointList'
import ForecastSlider from './components/ForecastSlider'
import MapView from './components/MapView'
import RecommendationCard from './components/RecommendationCard'
import RouteCard from './components/RouteCard'
import TripForm, { type PointField } from './components/TripForm'
import TripSummary from './components/TripSummary'
import WelcomeCard, { ExampleTrips, type ExampleTrip } from './components/WelcomeCard'
import { HOUR_MS, setForecastHour } from './lib/forecastClock'
import type { Metric } from './lib/heatmapRaster'
import { truckPositionAt } from './lib/timeline'
import { useHeatmap } from './lib/useHeatmap'
import { nextHourLocal, useTripForm, validateTrip, type TripFormState } from './lib/useTripForm'
import type { Checkpoint, PlanRequest, PlanResponse } from './types'

const PANEL_WIDTH = 400

function useIsDesktop() {
  const query = '(min-width: 768px)'
  const [desktop, setDesktop] = useState(() => window.matchMedia(query).matches)
  useEffect(() => {
    const mq = window.matchMedia(query)
    const onChange = () => setDesktop(mq.matches)
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [])
  return desktop
}

const TRUCK_STATUS = {
  'not-departed': 'not yet departed',
  driving: 'driving',
  resting: 'at a rest stop',
  arrived: 'arrived',
} as const

export default function App() {
  const { form, update } = useTripForm()
  const [formError, setFormError] = useState<string | null>(null)
  const [editing, setEditing] = useState(true)
  const [plan, setPlan] = useState<PlanResponse | null>(null) // last good plan, kept while re-planning
  const [planSeq, setPlanSeq] = useState(0)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [metric, setMetric] = useState<Metric>('risk')
  const [focus, setFocus] = useState<{ lat: number; lon: number; key: number } | null>(null)
  const [pickMode, setPickMode] = useState<PointField | null>(null)
  // One counter per field: a late address lookup must not overwrite a newer pick or typed text.
  const pickSeq = useRef<Record<PointField, number>>({ origin: 0, destination: 0 })
  const isDesktop = useIsDesktop()

  const planMutation = useMutation({
    mutationFn: planTrip,
    onSuccess: (data) => {
      setPlan(data)
      setPlanSeq((n) => n + 1)
      setSelectedId(data.recommended_route_id)
      setForecastHour(0)
      setEditing(false)
    },
  })

  const { heatmap, status: heatmapStatus, message: heatmapMessage } = useHeatmap(plan, planSeq)

  const submit = (request?: PlanRequest) => {
    const result = request ? { request } : validateTrip(form)
    if (!result.request) return setFormError(result.error)
    setFormError(null)
    setPickMode(null)
    planMutation.mutate(result.request)
  }

  const editForm = (patch: Partial<TripFormState>) => {
    if ('origin' in patch) pickSeq.current.origin++
    if ('destination' in patch) pickSeq.current.destination++
    update(patch)
  }

  const runExample = (trip: ExampleTrip) => {
    const patch = {
      origin: trip.origin,
      destination: trip.destination,
      load: String(trip.load),
      includeHos: trip.includeHos ?? false,
      departAt: nextHourLocal(),
    }
    editForm(patch)
    const result = validateTrip({ ...form, ...patch })
    if (result.request) submit(result.request)
  }

  useEffect(() => {
    if (!pickMode) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setPickMode(null)
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [pickMode])

  const onMapPick = useCallback(
    (field: PointField, lat: number, lon: number) => {
      const seq = ++pickSeq.current[field]
      const setLabel = (label: string) => seq === pickSeq.current[field] && update({ [field]: { lat, lon, label } })
      // Show the pin right away; fill in the address when the lookup returns.
      update({ [field]: { lat, lon, label: 'Finding address…' } })
      reverseGeocode(lat, lon)
        .then((place) => setLabel(place.label))
        .catch(() => setLabel(`${lat.toFixed(4)}, ${lon.toFixed(4)}`))
      // Picking the origin flows straight into picking the destination if it's empty.
      setPickMode(field === 'origin' && !form.destination ? 'destination' : null)
      setEditing(true)
    },
    [form.destination, update],
  )

  const departMs = plan ? Date.parse(plan.depart_at) : 0
  const startMs = Math.floor(departMs / HOUR_MS) * HOUR_MS // slider 0 = departure hour (matches the backend)
  const selected = plan?.routes.find((r) => r.id === selectedId) ?? null

  const trip = useMemo(
    () =>
      selected && {
        startHour: (departMs - startMs) / HOUR_MS,
        endHour: (Date.parse(selected.arrival) - startMs) / HOUR_MS,
      },
    [selected, departMs, startMs],
  )

  const focusCheckpoint = useCallback((c: Checkpoint) => setFocus({ lat: c.lat, lon: c.lon, key: Date.now() }), [])

  const truckStatusAt = (hour: number) => {
    if (!selected) return ''
    const status = truckPositionAt(selected, (startMs + hour * HOUR_MS - departMs) / 1000, departMs).status
    return status === 'driving' ? `driving ${selected.name}` : TRUCK_STATUS[status]
  }

  const mapPadding = useMemo(
    () =>
      isDesktop
        ? { top: 60, bottom: 200, left: PANEL_WIDTH + 60, right: 60 }
        : { top: Math.round(window.innerHeight * 0.45), bottom: 230, left: 30, right: 30 },
    [isDesktop],
  )

  return (
    <div className="relative h-full w-full overflow-hidden bg-slate-200 font-sans text-slate-900">
      <div className="absolute inset-0">
        <MapView
          plan={plan}
          selected={selected}
          onSelectRoute={setSelectedId}
          departMs={departMs}
          startMs={startMs}
          heatmap={heatmap}
          metric={metric}
          focus={focus}
          origin={form.origin}
          destination={form.destination}
          pickMode={pickMode}
          onMapPick={onMapPick}
          padding={mapPadding}
        />
      </div>

      <div className="pointer-events-none absolute inset-0 flex flex-col gap-3 p-2 pr-12 md:flex-row md:p-4">
        <aside
          className={`pointer-events-auto flex w-full shrink-0 flex-col overflow-hidden rounded-2xl bg-white shadow-panel md:max-h-full md:self-start ${
            plan ? 'max-h-[40vh]' : 'max-h-[58vh]'
          }`}
          style={isDesktop ? { width: PANEL_WIDTH } : undefined}
        >
          <header className="flex items-center gap-3 bg-ink-900 px-5 py-3.5 text-white">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-white/10">
              <Truck size={18} />
            </span>
            <div>
              <h1 className="text-[15px] leading-tight font-semibold tracking-tight">Weather-Aware Truck Routing</h1>
              <p className="text-[11px] text-white/60">Routes ranked by forecast risk at your ETA</p>
            </div>
          </header>

          <div className="panel-scroll flex-1 overflow-y-auto">
            <section className="px-5 py-4">
              {editing || !plan ? (
                <TripForm
                  form={form}
                  update={editForm}
                  onSubmit={() => submit()}
                  loading={planMutation.isPending}
                  error={formError ?? planMutation.error?.message ?? null}
                  pickMode={pickMode}
                  onPickModeChange={setPickMode}
                />
              ) : (
                <TripSummary plan={plan} origin={form.origin} destination={form.destination} onEdit={() => setEditing(true)} />
              )}
            </section>

            {!isDesktop && !plan && !planMutation.isPending && (
              <section className="border-t border-slate-100 px-5 py-4">
                <ExampleTrips onExample={runExample} />
              </section>
            )}

            {planMutation.isPending && <ResultsSkeleton />}

            {plan && !planMutation.isPending && (
              <section className="space-y-3 border-t border-slate-100 bg-slate-50/60 px-5 py-4">
                <RecommendationCard plan={plan} />
                <div className="space-y-2">
                  {plan.routes.map((r) => (
                    <RouteCard
                      key={r.id}
                      route={r}
                      recommended={r.id === plan.recommended_route_id}
                      blocked={plan.all_routes_blocked}
                      selected={r.id === selectedId}
                      onSelect={setSelectedId}
                    />
                  ))}
                </div>
                {selected && (
                  <div className="pt-1">
                    <h2 className="mb-2 flex items-baseline justify-between text-sm font-semibold text-slate-800">
                      {selected.name} checkpoints
                      <span className="text-xs font-normal text-slate-500">
                        {selected.checkpoints.length} stops · every {plan.interval_mi} mi
                      </span>
                    </h2>
                    <CheckpointList checkpoints={selected.checkpoints} onFocus={focusCheckpoint} />
                  </div>
                )}
              </section>
            )}

            <footer className="px-5 py-3 text-[10px] leading-relaxed text-slate-400">
              Routing © TomTom · Weather © Open-Meteo · Map © OpenFreeMap, OpenStreetMap contributors
            </footer>
          </div>
        </aside>

        {/* Map overlays */}
        <div className="relative min-h-0 flex-1">
          {!plan && !planMutation.isPending && !pickMode && (
            <div className="absolute inset-0 hidden items-center justify-center p-6 md:flex">
              <WelcomeCard onExample={runExample} />
            </div>
          )}
          {pickMode && (
            <div className="absolute inset-x-0 top-2 flex justify-center">
              <div className="rounded-full bg-ink-900 px-4 py-2 text-sm text-white shadow-panel">
                Click the map to set the {pickMode} · Esc to cancel
              </div>
            </div>
          )}
          {plan && (
            <div className="absolute inset-x-0 bottom-0 md:right-14">
              <ForecastSlider
                startMs={startMs}
                metric={metric}
                onMetricChange={setMetric}
                status={heatmapStatus}
                statusMessage={heatmapMessage}
                truckStatusAt={truckStatusAt}
                trip={trip}
              />
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

function ResultsSkeleton() {
  return (
    <section className="space-y-2 border-t border-slate-100 px-5 py-4" aria-busy="true" aria-label="Loading routes">
      <div className="h-24 animate-pulse rounded-xl bg-slate-100" />
      {[0, 1, 2].map((i) => (
        <div key={i} className="h-32 animate-pulse rounded-xl bg-slate-100" style={{ animationDelay: `${i * 120}ms` }} />
      ))}
    </section>
  )
}
