import type { Route } from '../types'

export interface RouteLabel {
  route: Route
  position: [number, number]
}

const MAX_CANDIDATES = 200
const MAX_OTHER_POINTS = 400

function every<T>(items: T[], max: number): T[] {
  const step = Math.max(1, Math.ceil(items.length / max))
  return items.filter((_, i) => i % step === 0)
}

/**
 * Where to put each route's label: the point of its path farthest from the
 * other routes, so labels sit where routes visibly split. Endpoints are skipped.
 */
export function routeLabels(routes: Route[]): RouteLabel[] {
  return routes.map((route) => {
    const path = route.path
    const inner = path.slice(Math.floor(path.length * 0.15), Math.ceil(path.length * 0.85))
    const candidates = every(inner.length ? inner : path, MAX_CANDIDATES)
    const others = routes.filter((r) => r.id !== route.id).flatMap((r) => every(r.path, MAX_OTHER_POINTS))

    let best = candidates[Math.floor(candidates.length / 2)] ?? path[0]
    let bestDist = -1
    for (const [lon, lat] of candidates) {
      const kx = Math.cos((lat * Math.PI) / 180) // degrees of longitude shrink with latitude
      let nearest = Infinity
      for (const [olon, olat] of others) {
        const dx = (lon - olon) * kx
        const dy = lat - olat
        nearest = Math.min(nearest, dx * dx + dy * dy)
      }
      if (nearest > bestDist) {
        bestDist = nearest
        best = [lon, lat]
      }
    }
    return { route, position: best }
  })
}
