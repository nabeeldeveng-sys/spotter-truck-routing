import type { PickingInfo } from '@deck.gl/core'
import type { Checkpoint, RestStop, Route } from '../types'
import { FORECAST_HOURS, getForecastHour } from './forecastClock'
import { formatDuration, formatMiles, formatTime, formatWind } from './format'
import { weatherAtPixel, type DecodedHeatmap } from './heatmapRaster'
import type { RouteLabel } from './routeLabels'

const style = {
  background: 'rgba(15,23,42,0.92)',
  color: 'white',
  fontSize: '12px',
  lineHeight: '1.4',
  padding: '6px 8px',
  borderRadius: '6px',
  maxWidth: '280px',
}

function routeSummary(route: Route, selected: boolean): string {
  const s = route.summary
  return (
    `<b>${route.name}</b> · ${formatDuration(route.duration_s)} · ${formatMiles(route.distance_mi)}<br/>` +
    `No Travel ${Math.round(s.no_travel_mi)} mi · Severe ${Math.round(s.severe_mi)} mi · High ${Math.round(s.high_mi)} mi` +
    `<br/>Average risk ${s.avg_risk.toFixed(2)}/4${selected ? '' : '<br/><i>Click to select</i>'}`
  )
}

function checkpointHtml(c: Checkpoint): string {
  const w = c.weather
  const weather = w
    ? `<br/>Wind/gusts ${formatWind(w.wind_mph, w.gust_mph)} mph<br/>Rain ${w.rain_in.toFixed(2)} in/hr · Snow ${w.snow_in.toFixed(2)} in/hr`
    : ''
  const reasons = c.reasons.length ? `<br/><i>${c.reasons.join('<br/>')}</i>` : ''
  return `<b>Mile ${Math.round(c.mile)} · ${c.level}</b><br/>ETA ${formatTime(c.eta)}${weather}${reasons}`
}

export function makeTooltip(heatmap: DecodedHeatmap | null, selectedId: string | null) {
  return (info: PickingInfo) => {
    const { object, layer } = info
    if (!layer) return null
    let html: string | null = null
    if (layer.id === 'checkpoints' && object) html = checkpointHtml(object as Checkpoint)
    else if (layer.id === 'rest-stops' && object) {
      const s = object as RestStop
      html = `<b>${s.kind === 'rest' ? '10 h rest' : '30 min break'}</b> at mile ${Math.round(s.mile)}<br/>${formatTime(s.start)} → ${formatTime(s.end)}`
    } else if (layer.id === 'routes-other' && object) html = routeSummary(object as Route, false)
    else if (layer.id === 'route-labels' && object) {
      const { route } = object as RouteLabel
      html = routeSummary(route, route.id === selectedId)
    } else if (layer.id === 'heatmap' && heatmap) {
      const bitmap = (info as PickingInfo & { bitmap?: { pixel: [number, number] } | null }).bitmap
      const frame = Math.min(Math.round(getForecastHour()), FORECAST_HOURS)
      const w = bitmap && weatherAtPixel(heatmap, frame, bitmap.pixel)
      if (w)
        html = `<b>${formatTime(new Date(heatmap.frameTimes[frame]))}</b><br/>Gusts ${Math.round(w.gust)} mph · Rain ${w.rain.toFixed(2)} in/hr · Snow ${w.snow.toFixed(2)} in/hr`
    }
    return html ? { html, style } : null
  }
}
