/**
 * The forecast slider's position (hours after departure, 0–48).
 *
 * This lives outside React state on purpose. Scrubbing or playing updates it up
 * to 60 times a second, and only the map and the slider need to know. Keeping it
 * in a tiny external store means the side panel (route cards, checkpoint table)
 * never re-renders while you scrub.
 */
import { useSyncExternalStore } from 'react'

export const FORECAST_HOURS = 48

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
