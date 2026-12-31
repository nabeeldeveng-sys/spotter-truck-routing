import { useMutation, useQuery } from '@tanstack/react-query'
import { LoaderCircle, Truck } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ApiError, fetchHeatmap, planTrip, reverseGeocode } from './api'
import CheckpointList from './components/CheckpointList'
import ForecastSlider from './components/ForecastSlider'
import MapView from './components/MapView'
import RecommendationCard from './components/RecommendationCard'
import RouteCard from './components/RouteCard'
import TripForm, { type PointField } from './components/TripForm'
import TripSummary from './components/TripSummary'
import WelcomeCard, { type ExampleTrip } from './components/WelcomeCard'
import { setForecastHour } from './lib/forecastClock'
import { decodeHeatmap, rasterize, type Metric } from './lib/heatmapRaster'
import { truckPositionAt } from './lib/timeline'
import { nextHourLocal, useTripForm, validateTrip } from './lib/useTripForm'
import type { Checkpoint, PlanRequest, PlanResponse } from './types'

const HOUR_MS = 3600_000
const RATE_LIMIT_RETRY_MS = 30_000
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

export default function App() {
  const { form, update } = useTripForm()
  const [formError, setFormError] = useState<string | null>(null)
  const [editing, setEditing] = useState(true)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [metric, setMetric] = useState<Metric>('risk')
  const [focus, setFocus] = useState<{ lat: number; lon: number; key: number } | null>(null)
  const [pickMode, setPickMode] = useState<PointField | null>(null)
  const pickSeq = useRef(0)
  const isDesktop = useIsDesktop()

  const planMutation = useMutation({
    mutationFn: planTrip,
    onSuccess: (data: PlanResponse) => {
      setSelectedId(data.recommended_route_id)
      setForecastHour(0)
      setEditing(false)
    },
  })
  const plan = planMutation.data ?? null

  const submit = useCallback(
    (request?: PlanRequest) => {
      const result = request ? { request } : validateTrip(form)
      if (!result.request) return setFormError(result.error ?? null)
      setFormError(null)
      setPickMode(null)
      planMutation.mutate(result.request)
    },
    [form, planMutation],
  )

  const runExample = (trip: ExampleTrip) => {
    const patch = {
      origin: trip.origin,
      destination: trip.destination,
      load: String(trip.load),
      includeHos: trip.includeHos ?? false,
      departAt: nextHourLocal(),
    }
    update(patch)
    const result = validateTrip({ ...form, ...patch })
    if (result.request) submit(result.request)
  }

  // Esc cancels "pick on map".
  useEffect(() => {
    if (!pickMode) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setPickMode(null)
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [pickMode])

  const onMapPick = useCallback(
    (field: PointField, lat: number, lon: number) => {
      const seq = ++pickSeq.current
      // Show the pin right away; fill in the address when the lookup returns.
      update({ [field]: { lat, lon, label: 'Finding address…' } })
      reverseGeocode(lat, lon)
        .then((place) => seq === pickSeq.current && update({ [field]: { lat, lon, label: place.label } }))
        .catch(() => seq === pickSeq.current && update({ [field]: { lat, lon, label: `${lat.toFixed(4)}, ${lon.toFixed(4)}` } }))
      // Picking the origin flows straight into picking the destination if it's empty.
      setPickMode(field === 'origin' && !form.destination ? 'destination' : null)
      setEditing(true)
    },
    [form.destination, update],
  )

  const heatmapQuery = useQuery({
    queryKey: ['heatmap', plan],
    queryFn: () => fetchHeatmap(plan!, plan!.routes),
    enabled: plan !== null,
    staleTime: Infinity,
    // The free weather API allows 600 locations a minute; if we hit it, wait and retry.
    retry: (count, error) => count < 3 && error instanceof ApiError && error.status === 503,
    retryDelay: RATE_LIMIT_RETRY_MS,
  })

  const heatmap = useMemo(() => (heatmapQuery.data ? decodeHeatmap(heatmapQuery.data) : null), [heatmapQuery.data])
  const heatmapFrames = useMemo(() => (heatmap ? rasterize(heatmap, metric) : null), [heatmap, metric])

  const departMs = plan ? Date.parse(plan.depart_at) : 0
  const startMs = Math.floor(departMs / HOUR_MS) * HOUR_MS // slider 0 = departure hour (matches the backend)
  const selected = plan?.routes.find((r) => r.id === selectedId) ?? null

  const trip = useMemo(
    () =>
      selected
        ? { startHour: (departMs - startMs) / HOUR_MS, endHour: (Date.parse(selected.arrival) - startMs) / HOUR_MS }
        : null,
    [selected, departMs, startMs],
  )

  const focusCheckpoint = useCallback((c: Checkpoint) => setFocus({ lat: c.lat, lon: c.lon, key: Date.now() }), [])

  const truckStatusAt = useCallback(
    (hour: number) => {
      if (!selected) return ''
      const elapsed = (startMs + hour * HOUR_MS - departMs) / 1000
      const status = truckPositionAt(selected, elapsed, departMs).status
      return {
        'not-departed': 'not yet departed',
        driving: `driving ${selected.name}`,
        resting: 'at a rest stop',
        arrived: 'arrived',
      }[status]
    },
    [selected, startMs, departMs],
  )

  const heatmapStatus = heatmapQuery.isSuccess
    ? 'ready'
    : heatmapQuery.isError
      ? 'error'
      : heatmapQuery.failureCount > 0
        ? 'retrying'
        : 'loading'
  const heatmapMessage =
    heatmapStatus === 'retrying'
      ? 'Weather service busy (free tier). Retrying in 30 s…'
      : heatmapStatus === 'error'
        ? `Heatmap unavailable: ${(heatmapQuery.error as Error).message}`
        : undefined

  const mapPadding = useMemo(
    () =>
      isDesktop
        ? { top: 60, bottom: 200, left: PANEL_WIDTH + 60, right: 60 }
        : { top: 40, bottom: 220, left: 30, right: 30 },
    [isDesktop],
  )

  const showForm = editing || !plan

  return (
    <div className="relative h-full w-full overflow-hidden bg-slate-200 font-sans text-slate-900">
      <div className="absolute inset-0">
        <MapView
          plan={plan}
          selectedId={selectedId}
          onSelectRoute={setSelectedId}
          heatmap={heatmap}
          heatmapFrames={heatmapFrames}
          startMs={startMs}
          focus={focus}
          origin={form.origin}
          destination={form.destination}
          pickMode={pickMode}
          onMapPick={onMapPick}
          padding={mapPadding}
        />
      </div>

      <div className="pointer-events-none absolute inset-0 flex flex-col gap-3 p-2 md:flex-row md:p-4">
        {/* Floating side panel */}
        <aside
          className="pointer-events-auto flex max-h-[58vh] w-full shrink-0 flex-col overflow-hidden rounded-2xl bg-white shadow-panel md:max-h-full md:self-start"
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
              {showForm ? (
                <TripForm
                  form={form}
                  update={update}
                  onSubmit={() => submit()}
                  loading={planMutation.isPending}
                  error={formError ?? (planMutation.isError ? (planMutation.error as Error).message : null)}
                  pickMode={pickMode}
                  onPickModeChange={setPickMode}
                />
              ) : (
                <TripSummary plan={plan!} origin={form.origin} destination={form.destination} onEdit={() => setEditing(true)} />
              )}
            </section>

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
          {planMutation.isPending && (
            <div className="absolute inset-x-0 top-2 flex justify-center">
              <div className="flex items-center gap-2 rounded-full bg-white px-4 py-2 text-sm text-slate-700 shadow-panel">
                <LoaderCircle size={16} className="animate-spin text-brand-600" />
                Finding truck routes and checking the forecast at every checkpoint…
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
