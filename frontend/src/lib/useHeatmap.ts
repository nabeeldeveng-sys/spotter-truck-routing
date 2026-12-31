import { useQuery } from '@tanstack/react-query'
import { useMemo } from 'react'
import { ApiError, fetchHeatmap } from '../api'
import type { PlanResponse } from '../types'
import { decodeHeatmap } from './heatmapRaster'

const RATE_LIMIT_RETRY_MS = 30_000

type HeatmapStatus = 'loading' | 'ready' | 'retrying' | 'error'

/** Corridor heatmap for a plan. `planSeq` identifies the plan cheaply for the query cache. */
export function useHeatmap(plan: PlanResponse | null, planSeq: number) {
  const query = useQuery({
    queryKey: ['heatmap', planSeq],
    queryFn: () => fetchHeatmap(plan!),
    enabled: plan !== null,
    staleTime: Infinity,
    // The free weather API allows 600 locations a minute; if we hit it, wait and retry.
    retry: (count, error) => count < 3 && error instanceof ApiError && error.status === 503,
    retryDelay: RATE_LIMIT_RETRY_MS,
  })

  const heatmap = useMemo(() => (query.data ? decodeHeatmap(query.data) : null), [query.data])

  const status: HeatmapStatus = query.isSuccess ? 'ready' : query.isError ? 'error' : query.failureCount > 0 ? 'retrying' : 'loading'
  const message =
    status === 'retrying'
      ? 'Weather service busy (free tier). Retrying in 30 s…'
      : status === 'error'
        ? `Heatmap unavailable: ${query.error?.message}`
        : undefined

  return { heatmap, status, message }
}
