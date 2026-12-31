import type { PickingInfo } from '@deck.gl/core'
import { BitmapLayer, PathLayer, ScatterplotLayer, TextLayer } from '@deck.gl/layers'
import { MapLibreOverlay, type MapLibreOverlayProps } from '@deck.gl/maplibre'
import 'maplibre-gl/dist/maplibre-gl.css'
import maplibre from '../lib/maplibreSetup'
import { memo, useEffect, useMemo, useRef, useState } from 'react'
import { Map, NavigationControl, Popup, useControl, type MapLayerMouseEvent, type MapRef } from 'react-map-gl/maplibre'
import { FORECAST_HOURS, useForecastHour } from '../lib/forecastClock'
import { formatTime } from '../lib/format'
import { weatherAtPixel, type DecodedHeatmap } from '../lib/heatmapRaster'
import { RISK_RGB } from '../lib/risk'
import { routeRgb } from '../lib/routeColors'
import { routeLabels, type RouteLabel } from '../lib/routeLabels'
import { truckPositionAt } from '../lib/timeline'
import type { Checkpoint, Place, PlanResponse, RestStop, Route } from '../types'
import type { PointField } from './TripForm'

const MAP_STYLE = 'https://tiles.openfreemap.org/styles/positron'
const INITIAL_VIEW = { longitude: -97, latitude: 38.5, zoom: 3.6 }


interface Props {
  plan: PlanResponse | null
  selectedId: string | null
  onSelectRoute: (id: string) => void
  heatmap: DecodedHeatmap | null
  heatmapFrames: HTMLCanvasElement[] | null
  startMs: number // slider hour 0
  focus: { lat: number; lon: number; key: number } | null
  origin: Place | null
  destination: Place | null
  pickMode: PointField | null
  onMapPick: (field: PointField, lat: number, lon: number) => void
  /** Space covered by floating panels, so fitted routes aren't hidden behind them. */
  padding: { top: number; bottom: number; left: number; right: number }
}

/** Bridges deck.gl into the MapLibre map (deck.gl 10 needs MapLibreOverlay for MapLibre). */
function DeckOverlay(props: MapLibreOverlayProps) {
  const overlay = useControl<MapLibreOverlay>(() => new MapLibreOverlay(props))
  overlay.setProps(props)
  return null
}

function MapView({
  plan,
  selectedId,
  onSelectRoute,
  heatmap,
  heatmapFrames,
  startMs,
  focus,
  origin,
  destination,
  pickMode,
  onMapPick,
  padding,
}: Props) {
  const mapRef = useRef<MapRef>(null)
  const [menu, setMenu] = useState<{ lat: number; lon: number } | null>(null)
  const hour = useForecastHour()
  const hourRef = useRef(hour)
  hourRef.current = hour

  const selected = plan?.routes.find((r) => r.id === selectedId) ?? null
  const departMs = plan ? Date.parse(plan.depart_at) : 0

  // Frame the whole trip whenever a new plan arrives.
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
    mapRef.current.fitBounds(
      [
        [w, s],
        [e, n],
      ],
      { padding, duration: 900 },
    )
    // Refit only when a new plan arrives, not when the window resizes.
  }, [plan])

  useEffect(() => {
    if (focus) mapRef.current?.flyTo({ center: [focus.lon, focus.lat], zoom: 9, duration: 800 })
  }, [focus])

  // Layers that only change when the plan or selection changes. Reusing the same
  // instances lets deck.gl skip them entirely while the slider moves.
  const labels = useMemo(() => (plan ? routeLabels(plan.routes) : []), [plan])

  const staticLayers = useMemo(() => {
    if (!plan) return []
    const others = plan.routes.filter((r) => r.id !== selectedId)
    return [
      new PathLayer<Route>({
        id: 'routes-other-casing',
        data: others,
        getPath: (r) => r.path,
        getColor: [255, 255, 255, 220],
        getWidth: 7,
        widthUnits: 'pixels',
        capRounded: true,
        jointRounded: true,
      }),
      new PathLayer<Route>({
        id: 'routes-other',
        data: others,
        getPath: (r) => r.path,
        getColor: (r) => [...routeRgb(r.id), 210],
        getWidth: 4,
        widthUnits: 'pixels',
        capRounded: true,
        jointRounded: true,
        pickable: true,
        autoHighlight: true,
        highlightColor: [255, 255, 255, 90],
        onClick: ({ object }) => object && onSelectRoute(object.id),
      }),
      new PathLayer<Route>({
        id: 'route-selected-casing',
        data: selected ? [selected] : [],
        getPath: (r) => r.path,
        getColor: [255, 255, 255],
        getWidth: 10,
        widthUnits: 'pixels',
        capRounded: true,
        jointRounded: true,
      }),
      new PathLayer<Route>({
        id: 'route-selected',
        data: selected ? [selected] : [],
        getPath: (r) => r.path,
        getColor: (r) => routeRgb(r.id),
        getWidth: 6,
        widthUnits: 'pixels',
        capRounded: true,
        jointRounded: true,
      }),
      new ScatterplotLayer<RestStop>({
        id: 'rest-stops',
        data: selected?.rest_stops ?? [],
        getPosition: (s) => [s.lon, s.lat],
        getRadius: 7,
        radiusUnits: 'pixels',
        getFillColor: [51, 65, 85],
        stroked: true,
        getLineColor: [255, 255, 255],
        getLineWidth: 2,
        lineWidthUnits: 'pixels',
        pickable: true,
      }),
      new ScatterplotLayer<Checkpoint>({
        id: 'checkpoints',
        data: selected?.checkpoints ?? [],
        getPosition: (c) => [c.lon, c.lat],
        getRadius: 6,
        radiusUnits: 'pixels',
        getFillColor: (c) => RISK_RGB[c.level],
        stroked: true,
        getLineColor: [255, 255, 255],
        getLineWidth: 1.5,
        lineWidthUnits: 'pixels',
        pickable: true,
        autoHighlight: true,
        highlightColor: [255, 255, 255, 120],
      }),
      new TextLayer<RouteLabel>({
        id: 'route-labels',
        data: labels,
        getPosition: (l) => l.position,
        getText: (l) => l.text,
        getSize: (l) => (l.id === selectedId ? 15 : 13),
        getColor: [255, 255, 255],
        fontFamily: 'Inter, system-ui, sans-serif',
        fontWeight: 700,
        background: true,
        getBackgroundColor: (l) => routeRgb(l.id),
        backgroundPadding: [7, 3],
        backgroundBorderRadius: 6,
        getBorderColor: [255, 255, 255],
        getBorderWidth: 2,
        pickable: true,
        onClick: ({ object }) => object && onSelectRoute(object.id),
        updateTriggers: { getSize: selectedId },
      }),
    ]
  }, [plan, labels, selected, selectedId, onSelectRoute])

  // Origin/destination pins come from the form, so they show before a plan exists.
  const endpointLayer = useMemo(() => {
    const pins = [
      origin && { position: [origin.lon, origin.lat] as [number, number], color: [21, 128, 61] as [number, number, number] },
      destination && { position: [destination.lon, destination.lat] as [number, number], color: [15, 23, 42] as [number, number, number] },
    ].filter((p) => p !== null)
    return new ScatterplotLayer<(typeof pins)[number]>({
      id: 'endpoints',
      data: pins,
      getPosition: (p) => p.position,
      getRadius: 8,
      radiusUnits: 'pixels',
      getFillColor: (p) => p.color,
      stroked: true,
      getLineColor: [255, 255, 255],
      getLineWidth: 3,
      lineWidthUnits: 'pixels',
    })
  }, [origin, destination])

  // Heatmap: show the frame at or before the slider, and fade in the next frame
  // by the fractional hour so animation flows instead of stepping.
  const heatmapLayers = useMemo(() => {
    if (!heatmap || !heatmapFrames) return []
    const { west, south, east, north } = heatmap.raw.bounds
    const base = Math.min(Math.floor(hour), FORECAST_HOURS)
    const next = Math.min(base + 1, heatmapFrames.length - 1)
    const common = {
      bounds: [west, south, east, north] as [number, number, number, number],
      _imageCoordinateSystem: 'lnglat' as const, // grid is regular in lon/lat; deck.gl reprojects it
      textureParameters: { minFilter: 'linear', magFilter: 'linear' } as const,
    }
    return [
      new BitmapLayer({ id: 'heatmap-base', image: heatmapFrames[base], pickable: true, ...common }),
      new BitmapLayer({ id: 'heatmap-next', image: heatmapFrames[next], opacity: hour - base, ...common }),
    ]
  }, [heatmap, heatmapFrames, hour])

  const truckLayer = useMemo(() => {
    if (!selected) return null
    const elapsed = (startMs + hour * 3600_000 - departMs) / 1000
    const { position } = truckPositionAt(selected, elapsed, departMs)
    return new ScatterplotLayer({
      id: 'truck',
      data: [position],
      getPosition: (p: [number, number]) => p,
      getRadius: 9,
      radiusUnits: 'pixels',
      getFillColor: [234, 88, 12],
      stroked: true,
      getLineColor: [255, 255, 255],
      getLineWidth: 3,
      lineWidthUnits: 'pixels',
    })
  }, [selected, startMs, hour, departMs])

  const layers = [...heatmapLayers, ...staticLayers, endpointLayer, truckLayer]

  const getTooltip = (info: PickingInfo) => {
    const { object, layer } = info
    if (!layer) return null
    if (layer.id === 'checkpoints' && object) {
      const c = object as Checkpoint
      const w = c.weather
      return {
        html: `<b>Mile ${Math.round(c.mile)} · ${c.level}</b><br/>ETA ${formatTime(c.eta)}${
          w
            ? `<br/>Wind ${Math.round(w.wind_mph)} mph, gusts ${w.gust_mph == null ? '–' : Math.round(w.gust_mph)} mph<br/>Rain ${w.rain_in.toFixed(2)} in/hr · Snow ${w.snow_in.toFixed(2)} in/hr`
            : ''
        }${c.reasons.length ? `<br/><i>${c.reasons.join('<br/>')}</i>` : ''}`,
        style: tooltipStyle,
      }
    }
    if (layer.id === 'rest-stops' && object) {
      const s = object as RestStop
      return {
        html: `<b>${s.kind === 'rest' ? '10 h rest' : '30 min break'}</b> at mile ${Math.round(s.mile)}<br/>${formatTime(s.start)} → ${formatTime(s.end)}`,
        style: tooltipStyle,
      }
    }
    if (layer.id === 'routes-other' && object) {
      return { html: `${(object as Route).name} · click to select`, style: tooltipStyle }
    }
    if (layer.id === 'route-labels' && object && (object as RouteLabel).id !== selectedId) {
      return { html: `Route ${(object as RouteLabel).text} · click to select`, style: tooltipStyle }
    }
    const bitmap = (info as PickingInfo & { bitmap?: { pixel: [number, number] } | null }).bitmap
    if (layer.id === 'heatmap-base' && bitmap && heatmap) {
      const frame = Math.min(Math.round(hourRef.current), FORECAST_HOURS)
      const w = weatherAtPixel(heatmap, frame, bitmap.pixel)
      if (!w) return null
      return {
        html: `<b>${formatTime(new Date(heatmap.frameTimes[frame]))}</b><br/>Gusts ${Math.round(w.gust)} mph · Rain ${w.rain.toFixed(2)} in/hr · Snow ${w.snow.toFixed(2)} in/hr`,
        style: tooltipStyle,
      }
    }
    return null
  }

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
      <DeckOverlay layers={layers} getTooltip={pickMode ? null : getTooltip} />
      {menu && (
        <Popup longitude={menu.lon} latitude={menu.lat} anchor="top-left" closeButton={false} onClose={() => setMenu(null)}>
          <div className="flex flex-col py-0.5 text-sm">
            <button type="button" className="rounded px-2 py-1 text-left hover:bg-slate-100" onClick={() => choose('origin')}>
              🟢 Route from here
            </button>
            <button type="button" className="rounded px-2 py-1 text-left hover:bg-slate-100" onClick={() => choose('destination')}>
              ⚫ Route to here
            </button>
          </div>
        </Popup>
      )}
    </Map>
  )
}

const tooltipStyle = {
  background: 'rgba(15,23,42,0.92)',
  color: 'white',
  fontSize: '12px',
  lineHeight: '1.4',
  padding: '6px 8px',
  borderRadius: '6px',
  maxWidth: '280px',
}

export default memo(MapView)
