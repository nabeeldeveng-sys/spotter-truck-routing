import type { HeatmapResponse, Place, PlanRequest, PlanResponse } from './types'

export class ApiError extends Error {
  readonly status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

/** Turn Django REST Framework errors ({"field": ["msg"]} or {"error": "msg"}) into one sentence. */
function errorMessage(body: unknown): string {
  if (body && typeof body === 'object') {
    const record = body as Record<string, unknown>
    if (typeof record.error === 'string') return record.error
    const parts = Object.values(record).flatMap((v) => (Array.isArray(v) ? v : typeof v === 'object' ? [errorMessage(v)] : [v]))
    const text = parts.filter((p) => typeof p === 'string' && p).join(' ')
    if (text) return text
  }
  return 'Something went wrong. Please try again.'
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  let response: Response
  try {
    response = await fetch(url, {
      ...init,
      headers: { 'Content-Type': 'application/json', ...init?.headers },
    })
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') throw err
    throw new ApiError(0, 'Could not reach the server. Check your connection.')
  }
  const body = await response.json().catch(() => null)
  if (!response.ok) throw new ApiError(response.status, errorMessage(body))
  return body as T
}

export async function searchPlaces(query: string, signal?: AbortSignal): Promise<Place[]> {
  const data = await request<{ results: Place[] }>(`/api/geocode?q=${encodeURIComponent(query)}`, { signal })
  return data.results
}

export function planTrip(body: PlanRequest): Promise<PlanResponse> {
  return request('/api/plan', { method: 'POST', body: JSON.stringify(body) })
}

export function fetchHeatmap(plan: PlanResponse): Promise<HeatmapResponse> {
  return request('/api/heatmap', {
    method: 'POST',
    body: JSON.stringify({
      paths: plan.routes.map((r) => r.path),
      depart_at: plan.depart_at,
      load_lb: plan.load_lb,
    }),
  })
}

export function reverseGeocode(lat: number, lon: number): Promise<Place> {
  return request(`/api/reverse-geocode?lat=${lat}&lon=${lon}`)
}
