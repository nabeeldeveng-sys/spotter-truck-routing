import type { RGB } from './risk'

// One fixed colour per route, shared by the map, the map labels and the route
// cards. Blue / pink / slate are far apart in hue and lightness, and none of
// them is used by the green→purple risk palette for checkpoints and heatmap.
const ROUTE_RGB: Record<string, RGB> = {
  a: [37, 99, 235], // blue
  b: [219, 39, 119], // pink
  c: [51, 65, 85], // slate
}

export const routeRgb = (id: string): RGB => ROUTE_RGB[id] ?? [100, 116, 139]
export const routeCss = (id: string) => `rgb(${routeRgb(id).join(',')})`
export const routeLetter = (id: string) => id.toUpperCase()
