import type { Route } from '../types'

export interface TruckPosition {
  position: [number, number] // [lon, lat]
  status: 'not-departed' | 'driving' | 'resting' | 'arrived'
}

/** Where the truck is `elapsedS` seconds after departure (binary search + linear interpolation). */
export function truckPositionAt(route: Route, elapsedS: number, departMs: number): TruckPosition {
  const times = route.path_elapsed_s
  const path = route.path
  if (elapsedS <= 0) return { position: path[0], status: 'not-departed' }
  if (elapsedS >= times[times.length - 1]) return { position: path[path.length - 1], status: 'arrived' }

  let lo = 0
  let hi = times.length - 1
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1
    if (times[mid] <= elapsedS) lo = mid
    else hi = mid
  }
  const span = times[hi] - times[lo]
  const t = span > 0 ? (elapsedS - times[lo]) / span : 0
  const [x1, y1] = path[lo]
  const [x2, y2] = path[hi]
  const nowMs = departMs + elapsedS * 1000
  const resting = route.rest_stops.some((s) => nowMs >= Date.parse(s.start) && nowMs < Date.parse(s.end))
  return { position: [x1 + (x2 - x1) * t, y1 + (y2 - y1) * t], status: resting ? 'resting' : 'driving' }
}
