import { useCallback, useState } from 'react'
import type { Interval, Place, PlanRequest } from '../types'
import { toLocalInputValue } from './format'

export interface TripFormState {
  origin: Place | null
  destination: Place | null
  departAt: string // <input type="datetime-local"> value, local time
  load: string
  intervalMi: Interval
  includeHos: boolean
}

export const MAX_LOAD_LB = 50_000
export const MAX_DAYS_AHEAD = 7

export function nextHourLocal(offsetHours = 1): string {
  const d = new Date(Date.now() + offsetHours * 3600_000)
  d.setMinutes(0, 0, 0)
  return toLocalInputValue(d)
}

/** Current time rounded up to the next 5 minutes. */
export function nowLocal(): string {
  const step = 5 * 60_000
  return toLocalInputValue(new Date(Math.ceil(Date.now() / step) * step))
}

const initialState = (): TripFormState => ({
  origin: null,
  destination: null,
  departAt: nextHourLocal(),
  load: '35000',
  intervalMi: 25,
  includeHos: false,
})

type Validation = { request: PlanRequest; error?: undefined } | { request?: undefined; error: string }

export function validateTrip(s: TripFormState): Validation {
  const loadLb = Number(s.load)
  if (!s.origin || !s.destination)
    return { error: 'Choose an origin and a destination: type and pick a suggestion, or right-click the map.' }
  if (!s.departAt) return { error: 'Choose a departure time.' }
  const depart = new Date(s.departAt)
  if (depart.getTime() < Date.now() - 10 * 60_000) return { error: 'Departure time is in the past.' }
  if (depart.getTime() > Date.now() + MAX_DAYS_AHEAD * 86_400_000)
    return { error: `Departure must be within ${MAX_DAYS_AHEAD} days (forecast range).` }
  if (s.load.trim() === '' || !Number.isFinite(loadLb) || loadLb < 0 || loadLb > MAX_LOAD_LB)
    return { error: 'Load must be between 0 and 50,000 lb (80,000 lb gross with the truck).' }
  return {
    request: {
      origin: s.origin,
      destination: s.destination,
      depart_at: depart.toISOString(),
      load_lb: loadLb,
      interval_mi: s.intervalMi,
      include_hos: s.includeHos,
    },
  }
}

export function useTripForm() {
  const [form, setForm] = useState<TripFormState>(initialState)
  const update = useCallback((patch: Partial<TripFormState>) => setForm((f) => ({ ...f, ...patch })), [])
  return { form, update }
}
