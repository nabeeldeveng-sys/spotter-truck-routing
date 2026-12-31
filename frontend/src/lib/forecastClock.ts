/**
 * The slider position in hours (0–48), kept outside React state: it changes up
 * to 60 times a second and only the map overlay and the slider subscribe to it.
 */
import { useSyncExternalStore } from 'react'

export const FORECAST_HOURS = 48
export const HOUR_MS = 3_600_000

let hour = 0
const listeners = new Set<() => void>()

export function setForecastHour(value: number) {
  const next = Math.max(0, Math.min(FORECAST_HOURS, value))
  if (next === hour) return
  hour = next
  listeners.forEach((l) => l())
}

export function getForecastHour() {
  return hour
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useForecastHour(): number {
  return useSyncExternalStore(subscribe, getForecastHour)
}
