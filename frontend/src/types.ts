// Shapes of the Django API (see backend/planner/services.py).

export type RiskLabel = 'Low' | 'Moderate' | 'High' | 'Severe' | 'No Travel'
export type Interval = 10 | 25 | 50

export interface Place {
  lat: number
  lon: number
  label: string
}

export interface PlanRequest {
  origin: Place
  destination: Place
  depart_at: string // ISO 8601
  load_lb: number
  interval_mi: Interval
  include_hos: boolean
}

export interface CheckpointWeather {
  wind_mph: number
  gust_mph: number | null
  rain_in: number
  snow_in: number
}

export interface Checkpoint {
  index: number
  mile: number
  lat: number
  lon: number
  eta: string
  owned_mi: number
  level: RiskLabel
  score: number
  reasons: string[]
  weather: CheckpointWeather | null
}

export interface RestStop {
  kind: 'break' | 'rest'
  mile: number
  lat: number
  lon: number
  start: string
  end: string
  duration_s: number
}

export interface RouteSummary {
  no_travel_mi: number
  severe_mi: number
  high_mi: number
  moderate_mi: number
  low_mi: number
  avg_risk: number
  max_level: RiskLabel
}

export interface Route {
  id: string
  name: string
  distance_mi: number
  drive_time_s: number
  duration_s: number
  traffic_delay_s: number
  arrival: string
  path: [number, number][] // [lon, lat]
  path_elapsed_s: number[] // seconds after departure at each path vertex
  checkpoints: Checkpoint[]
  rest_stops: RestStop[]
  rank: number
  summary: RouteSummary
}

export interface PlanResponse {
  depart_at: string
  load_lb: number
  interval_mi: Interval
  requested_interval_mi: Interval
  /** Set when a long trip needed wider checkpoint spacing than requested. */
  interval_note: string | null
  include_hos: boolean
  routes: Route[]
  recommended_route_id: string
  recommendation_reason: string
  all_routes_blocked: boolean
  fewer_routes_than_requested: boolean
}

export type HeatmapChannel = 'wind_index' | 'rain_index' | 'snow_index' | 'gust' | 'rain' | 'snow'

export interface HeatmapResponse {
  bounds: { west: number; south: number; east: number; north: number }
  rows: number
  cols: number
  cells: number[] // row * cols + col, row 0 = south
  frames: string[] // ISO hour timestamps, 0..48 h after departure
  scales: Record<HeatmapChannel, number>
  data: Record<HeatmapChannel, string> // base64 bytes, frame-major
}
