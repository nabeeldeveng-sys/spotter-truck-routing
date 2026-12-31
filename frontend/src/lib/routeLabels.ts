import type { Route } from '../types'

export interface RouteLabel {
  id: string
  text: string
  position: [number, number]
}

const MAX_CANDIDATES = 200
const MAX_OTHER_POINTS = 400

function every<T>(items: T[], max: number): T[] {
  const step = Math.max(1, Math.ceil(items.length / max))
  return items.filter((_, i) => i % step === 0)
}

/**
 * Where to put each route's "A" / "B" / "C" label: the point of its path that
 * is farthest from the other routes, so labels sit where the routes visibly
 * split instead of on shared highway. Endpoints are skipped since every route
 * shares them.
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
    return { id: route.id, text: route.name.replace('Route ', ''), position: best as [number, number] }
  })
}
