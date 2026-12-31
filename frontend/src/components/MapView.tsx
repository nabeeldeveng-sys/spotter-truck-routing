import type { Layer, PickingInfo } from '@deck.gl/core'
import { BitmapLayer, PathLayer, ScatterplotLayer, TextLayer } from '@deck.gl/layers'
import { MapLibreOverlay } from '@deck.gl/maplibre'
import { CircleDot, MapPin } from 'lucide-react'
import 'maplibre-gl/dist/maplibre-gl.css'
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Map, NavigationControl, Popup, useControl, type MapLayerMouseEvent, type MapRef } from 'react-map-gl/maplibre'
import { HOUR_MS, useForecastHour } from '../lib/forecastClock'
import { formatDuration } from '../lib/format'
import { HeatmapPainter, type DecodedHeatmap, type Metric } from '../lib/heatmapRaster'
import maplibre from '../lib/maplibreSetup'
import { RISK_RGB, type RGB } from '../lib/risk'
import { routeLetter, routeRgb } from '../lib/routeColors'
import { routeLabels, type RouteLabel } from '../lib/routeLabels'
import { truckPositionAt } from '../lib/timeline'
import { makeTooltip } from '../lib/tooltip'
import type { Checkpoint, Place, PlanResponse, RestStop, Route } from '../types'
import type { PointField } from './TripForm'

const MAP_STYLE = 'https://tiles.openfreemap.org/styles/positron'
const INITIAL_VIEW = { longitude: -97, latitude: 38.5, zoom: 3.6 }
const WHITE: RGB = [255, 255, 255]
const INK: RGB = [15, 23, 42]
const TRUCK_RGB: RGB = [234, 88, 12]

interface Props {
  plan: PlanResponse | null
  selected: Route | null
  onSelectRoute: (id: string) => void
  departMs: number
  startMs: number // slider hour 0
  heatmap: DecodedHeatmap | null
  metric: Metric
  focus: { lat: number; lon: number; key: number } | null
  origin: Place | null
  destination: Place | null
  pickMode: PointField | null
  onMapPick: (field: PointField, lat: number, lon: number) => void
  /** Space covered by floating panels, so fitted routes aren't hidden behind them. */
  padding: { top: number; bottom: number; left: number; right: number }
}

const line = { widthUnits: 'pixels', capRounded: true, jointRounded: true } as const
const dot = { radiusUnits: 'pixels', lineWidthUnits: 'pixels', stroked: true } as const

/**
 * deck.gl inside MapLibre. Only this component subscribes to the slider hour,
 * so scrubbing re-renders it alone, not the map or its controls.
 */
function DeckOverlay({
  staticLayers,
  hourLayers,
  getTooltip,
}: {
  staticLayers: Layer[]
  hourLayers: (hour: number) => { below: Layer[]; above: Layer[] }
  getTooltip: ((info: PickingInfo) => { html: string; style: object } | null) | null
}) {
  const hour = useForecastHour()
  const { below, above } = hourLayers(hour)
  const props = { layers: [...below, ...staticLayers, ...above], getTooltip }
  const overlay = useControl<MapLibreOverlay>(() => new MapLibreOverlay(props))
  overlay.setProps(props)
  return null
}

function MapView({
  plan,
  selected,
  onSelectRoute,
  departMs,
  startMs,
  heatmap,
  metric,
  focus,
  origin,
  destination,
  pickMode,
  onMapPick,
  padding,
}: Props) {
  const mapRef = useRef<MapRef>(null)
  const [menu, setMenu] = useState<{ lat: number; lon: number } | null>(null)
  const selectedId = selected?.id ?? null

  // Frame the whole trip when a new plan arrives (not on resize).
  useEffect(() => {
    if (!plan || !mapRef.current) return
    let [w, s, e, n] = [180, 90, -180, -90]
    for (const r of plan.routes)
      for (const [lon, lat] of r.path) {
        w = Math.min(w, lon)
        e = Math.max(e, lon)
        s = Math.min(s, lat)
        n = Math.max(n, lat)
      }
    mapRef.current.fitBounds([[w, s], [e, n]], { padding, duration: 900 })
  }, [plan])

  useEffect(() => {
    if (focus) mapRef.current?.flyTo({ center: [focus.lon, focus.lat], zoom: 9, duration: 800 })
  }, [focus])

  const labels = useMemo(() => (plan ? routeLabels(plan.routes) : []), [plan])

  // Rebuilt only when the plan, selection or form pins change; deck.gl skips
  // unchanged layer instances while the slider moves.
  const staticLayers = useMemo(() => {
    const others = plan?.routes.filter((r) => r.id !== selectedId) ?? []
    const pins = [
      origin && { position: [origin.lon, origin.lat] as [number, number], color: [21, 128, 61] as RGB },
      destination && { position: [destination.lon, destination.lat] as [number, number], color: INK },
    ].filter((p) => p !== null)

    return [
      new PathLayer<Route>({ id: 'routes-other-casing', data: others, getPath: (r) => r.path, getColor: [...WHITE, 220], getWidth: 7, ...line }),
      new PathLayer<Route>({
        id: 'routes-other',
        data: others,
        getPath: (r) => r.path,
        getColor: (r) => [...routeRgb(r.id), 210],
        getWidth: 4,
        ...line,
        pickable: true,
        autoHighlight: true,
        highlightColor: [...WHITE, 90],
        onClick: ({ object }) => object && onSelectRoute(object.id),
      }),
      // Other routes' checkpoints: small, so every route's risk is visible at a glance.
      new ScatterplotLayer<Checkpoint>({
        id: 'checkpoints-other',
        data: others.flatMap((r) => r.checkpoints),
        getPosition: (c) => [c.lon, c.lat],
        getRadius: 3.5,
        getFillColor: (c) => RISK_RGB[c.level],
        getLineColor: WHITE,
        getLineWidth: 1,
        ...dot,
      }),
      new PathLayer<Route>({ id: 'route-selected-casing', data: selected ? [selected] : [], getPath: (r) => r.path, getColor: WHITE, getWidth: 10, ...line }),
      new PathLayer<Route>({ id: 'route-selected', data: selected ? [selected] : [], getPath: (r) => r.path, getColor: (r) => routeRgb(r.id), getWidth: 6, ...line }),
      new ScatterplotLayer<RestStop>({
        id: 'rest-stops',
        data: selected?.rest_stops ?? [],
        getPosition: (s) => [s.lon, s.lat],
        getRadius: 6,
        getFillColor: WHITE,
        getLineColor: INK,
        getLineWidth: 3,
        ...dot,
        pickable: true,
      }),
      new ScatterplotLayer<Checkpoint>({
        id: 'checkpoints',
        data: selected?.checkpoints ?? [],
        getPosition: (c) => [c.lon, c.lat],
        getRadius: 6,
        getFillColor: (c) => RISK_RGB[c.level],
        getLineColor: WHITE,
        getLineWidth: 1.5,
        ...dot,
        pickable: true,
        autoHighlight: true,
        highlightColor: [...WHITE, 120],
      }),
      new TextLayer<RouteLabel>({
        id: 'route-labels',
        data: labels,
        getPosition: (l) => l.position,
        getText: (l) => `${routeLetter(l.route.id)} · ${formatDuration(l.route.duration_s)}`,
        getSize: (l) => (l.route.id === selectedId ? 14 : 12),
        getColor: WHITE,
        fontFamily: 'Inter, system-ui, sans-serif',
        fontWeight: 700,
        characterSet: 'auto',
        background: true,
        getBackgroundColor: (l) => routeRgb(l.route.id),
        backgroundPadding: [7, 3],
        backgroundBorderRadius: 6,
        getBorderColor: WHITE,
        getBorderWidth: 2,
        pickable: true,
        onClick: ({ object }) => object && onSelectRoute(object.route.id),
        updateTriggers: { getSize: selectedId },
      }),
      new ScatterplotLayer<(typeof pins)[number]>({
        id: 'endpoints',
        data: pins,
        getPosition: (p) => p.position,
        getRadius: 8,
        getFillColor: (p) => p.color,
        getLineColor: WHITE,
        getLineWidth: 3,
        ...dot,
      }),
    ]
  }, [plan, labels, selected, selectedId, onSelectRoute, origin, destination])

  const painter = useMemo(() => (heatmap ? new HeatmapPainter(heatmap, metric) : null), [heatmap, metric])

  const hourLayers = useCallback(
    (hour: number) => {
      const below = []
      if (painter && heatmap) {
        const { west, south, east, north } = heatmap.raw.bounds
        below.push(
          new BitmapLayer({
            id: 'heatmap',
            image: painter.frame(hour),
            bounds: [west, south, east, north],
            _imageCoordinateSystem: 'lnglat', // the grid is regular in lon/lat; deck.gl reprojects it
            textureParameters: { minFilter: 'linear', magFilter: 'linear' },
            pickable: true,
          }),
        )
      }
      const above = []
      if (selected) {
        const elapsed = (startMs + hour * HOUR_MS - departMs) / 1000
        const { position } = truckPositionAt(selected, elapsed, departMs)
        // A dark halo around an orange dot: unlike any checkpoint or pin.
        above.push(
          new ScatterplotLayer({ id: 'truck-halo', data: [position], getPosition: (p: [number, number]) => p, getRadius: 12, getFillColor: [...INK, 200], ...dot, stroked: false }),
          new ScatterplotLayer({ id: 'truck', data: [position], getPosition: (p: [number, number]) => p, getRadius: 7, getFillColor: TRUCK_RGB, getLineColor: WHITE, getLineWidth: 2, ...dot }),
        )
      }
      return { below, above }
    },
    [painter, heatmap, selected, startMs, departMs],
  )

  const getTooltip = useMemo(() => (pickMode ? null : makeTooltip(heatmap, selectedId)), [pickMode, heatmap, selectedId])

  const onClick = (e: MapLayerMouseEvent) => {
    setMenu(null)
    if (pickMode) onMapPick(pickMode, e.lngLat.lat, e.lngLat.lng)
  }

  // Right-click menu, like Google Maps' "Directions from/to here".
  const onContextMenu = (e: MapLayerMouseEvent) => {
    e.preventDefault()
    setMenu({ lat: e.lngLat.lat, lon: e.lngLat.lng })
  }

  const choose = (field: PointField) => {
    if (menu) onMapPick(field, menu.lat, menu.lon)
    setMenu(null)
  }

  return (
    <Map
      ref={mapRef}
      mapLib={maplibre}
      initialViewState={INITIAL_VIEW}
      mapStyle={MAP_STYLE}
      style={{ width: '100%', height: '100%' }}
      cursor={pickMode ? 'crosshair' : undefined}
      onClick={onClick}
      onContextMenu={onContextMenu}
    >
      <NavigationControl position="top-right" showCompass={false} />
      <DeckOverlay staticLayers={staticLayers} hourLayers={hourLayers} getTooltip={getTooltip} />
      {menu && (
        <Popup longitude={menu.lon} latitude={menu.lat} anchor="top-left" closeButton={false} onClose={() => setMenu(null)}>
          <div className="flex flex-col py-0.5 text-sm">
            <button type="button" className="flex items-center gap-2 rounded px-2 py-1 text-left hover:bg-slate-100" onClick={() => choose('origin')}>
              <CircleDot size={14} className="text-emerald-600" /> Route from here
            </button>
            <button type="button" className="flex items-center gap-2 rounded px-2 py-1 text-left hover:bg-slate-100" onClick={() => choose('destination')}>
              <MapPin size={14} className="text-ink-900" /> Route to here
            </button>
          </div>
        </Popup>
      )}
    </Map>
  )
}

export default memo(MapView)
