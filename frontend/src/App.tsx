import { useMutation, useQuery } from '@tanstack/react-query'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ApiError, fetchHeatmap, planTrip, reverseGeocode } from './api'
import CheckpointList from './components/CheckpointList'
import ForecastSlider from './components/ForecastSlider'
import MapView from './components/MapView'
import RouteCard from './components/RouteCard'
import TripForm, { type PointField } from './components/TripForm'
import { setForecastHour } from './lib/forecastClock'
import { decodeHeatmap, rasterize, type Metric } from './lib/heatmapRaster'
import { truckPositionAt } from './lib/timeline'
import type { Checkpoint, Place, PlanResponse } from './types'

const HOUR_MS = 3600_000
const RATE_LIMIT_RETRY_MS = 30_000

export default function App() {
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [metric, setMetric] = useState<Metric>('risk')
  const [focus, setFocus] = useState<{ lat: number; lon: number; key: number } | null>(null)
  const [origin, setOrigin] = useState<Place | null>(null)
  const [destination, setDestination] = useState<Place | null>(null)
  const [pickMode, setPickMode] = useState<PointField | null>(null)
  const pickSeq = useRef(0)

  // Esc cancels "pick on map".
  useEffect(() => {
    if (!pickMode) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setPickMode(null)
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [pickMode])

  const onMapPick = useCallback(
    (field: PointField, lat: number, lon: number) => {
      const set = field === 'origin' ? setOrigin : setDestination
      const seq = ++pickSeq.current
      // Show the pin right away; fill in the address when the lookup returns.
      set({ lat, lon, label: 'Finding address…' })
      reverseGeocode(lat, lon)
        .then((place) => seq === pickSeq.current && set({ lat, lon, label: place.label }))
        .catch(() => seq === pickSeq.current && set({ lat, lon, label: `${lat.toFixed(4)}, ${lon.toFixed(4)}` }))
      // Picking the origin flows straight into picking the destination if it's empty.
      setPickMode(field === 'origin' && !destination ? 'destination' : null)
    },
    [destination],
  )

  const planMutation = useMutation({
    mutationFn: planTrip,
    onSuccess: (data: PlanResponse) => {
      setSelectedId(data.recommended_route_id)
      setForecastHour(0)
    },
  })
  const plan = planMutation.data ?? null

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
  const recommended = plan?.routes.find((r) => r.id === plan.recommended_route_id) ?? null

  const focusCheckpoint = useCallback((c: Checkpoint) => setFocus({ lat: c.lat, lon: c.lon, key: Date.now() }), [])

  const truckStatusAt = useCallback(
    (hour: number) => {
      if (!selected) return ''
      const elapsed = (startMs + hour * HOUR_MS - departMs) / 1000
      const status = truckPositionAt(selected, elapsed, departMs).status
      return {
        'not-departed': 'truck not yet departed',
        driving: `truck on ${selected.name}`,
        resting: 'truck at a rest stop',
        arrived: 'truck has arrived',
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
      ? 'Weather service is busy (free-tier rate limit). Retrying the heatmap in 30 s…'
      : heatmapStatus === 'error'
        ? `Heatmap unavailable: ${(heatmapQuery.error as Error).message}`
        : undefined

  return (
    <div className="flex h-full flex-col bg-slate-50 font-sans text-slate-900 md:flex-row">
      <aside className="flex max-h-[55vh] w-full shrink-0 flex-col overflow-y-auto border-b border-slate-200 bg-white md:max-h-none md:w-[400px] md:border-r md:border-b-0">
        <header className="border-b border-slate-100 px-5 pt-5 pb-4">
          <h1 className="text-lg font-bold tracking-tight">Weather-Aware Truck Routing</h1>
          <p className="mt-0.5 text-xs text-slate-500">
            Compares three truck routes using the forecast at the time you'll reach each checkpoint.
          </p>
        </header>

        <section className="px-5 py-4">
          <TripForm
            loading={planMutation.isPending}
            onSubmit={(req) => planMutation.mutate(req)}
            origin={origin}
            destination={destination}
            onOriginChange={setOrigin}
            onDestinationChange={setDestination}
            pickMode={pickMode}
            onPickModeChange={setPickMode}
          />
          {planMutation.isError && (
            <div role="alert" className="mt-3 rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-700">
              {(planMutation.error as Error).message}
            </div>
          )}
        </section>

        {planMutation.isPending && <ResultsSkeleton />}

        {plan && !planMutation.isPending && (
          <section className="space-y-3 border-t border-slate-100 px-5 py-4">
            <div
              className={`rounded-lg p-3 text-sm ${
                plan.all_routes_blocked ? 'border border-purple-200 bg-purple-50 text-purple-900' : 'border border-emerald-200 bg-emerald-50 text-emerald-900'
              }`}
            >
              <div className="font-semibold">
                {plan.all_routes_blocked ? 'No route is safe to drive right now' : `Recommended: ${recommended?.name}`}
              </div>
              <p className="mt-0.5">{plan.recommendation_reason}</p>
            </div>
            {plan.fewer_routes_than_requested && (
              <p className="text-xs text-slate-500">
                Only {plan.routes.length} distinct route{plan.routes.length > 1 ? 's' : ''} exist between these places.
              </p>
            )}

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
              <div>
                <h2 className="mb-1.5 text-sm font-semibold text-slate-700">
                  {selected.name} checkpoints · every {plan.interval_mi} mi
                </h2>
                <CheckpointList checkpoints={selected.checkpoints} onFocus={focusCheckpoint} />
              </div>
            )}
          </section>
        )}

        <footer className="mt-auto px-5 py-3 text-[11px] text-slate-400">
          Routing © TomTom · Weather © Open-Meteo · Map © OpenFreeMap, OpenStreetMap contributors
        </footer>
      </aside>

      <main className="relative min-h-[45vh] flex-1">
        <MapView
          plan={plan}
          selectedId={selectedId}
          onSelectRoute={setSelectedId}
          heatmap={heatmap}
          heatmapFrames={heatmapFrames}
          startMs={startMs}
          focus={focus}
          origin={origin}
          destination={destination}
          pickMode={pickMode}
          onMapPick={onMapPick}
        />
        {plan && (
          <div className="pointer-events-none absolute inset-x-3 bottom-3 md:inset-x-6 md:bottom-6">
            <ForecastSlider
              startMs={startMs}
              metric={metric}
              onMetricChange={setMetric}
              status={heatmapStatus}
              statusMessage={heatmapMessage}
              truckStatusAt={truckStatusAt}
            />
          </div>
        )}
        {!plan && (
          <div className="pointer-events-none absolute inset-x-0 top-6 flex justify-center">
            <div className="rounded-full bg-white/90 px-4 py-2 text-sm text-slate-600 shadow">
              {pickMode ? `Click the map to set the ${pickMode}` : 'Enter a trip, or right-click the map to set origin and destination'}
            </div>
          </div>
        )}
      </main>
    </div>
  )
}

function ResultsSkeleton() {
  return (
    <section className="space-y-2 border-t border-slate-100 px-5 py-4" aria-busy="true" aria-label="Loading routes">
      <p className="text-xs text-slate-500">Fetching truck routes and the forecast for every checkpoint…</p>
      {[0, 1, 2].map((i) => (
        <div key={i} className="h-28 animate-pulse rounded-lg bg-slate-100" />
      ))}
    </section>
  )
}
