import { Info, OctagonAlert, ShieldCheck } from 'lucide-react'
import { routeCss } from '../lib/routeColors'
import type { PlanResponse } from '../types'

export default function RecommendationCard({ plan }: { plan: PlanResponse }) {
  const best = plan.routes.find((r) => r.id === plan.recommended_route_id)
  const blocked = plan.all_routes_blocked
  return (
    <div
      className={`rounded-xl p-4 ${
        blocked ? 'bg-purple-50 text-purple-950 ring-1 ring-purple-200' : 'bg-emerald-50 text-emerald-950 ring-1 ring-emerald-200'
      }`}
    >
      <div className="flex items-center gap-2">
        {blocked ? <OctagonAlert size={18} className="text-purple-700" /> : <ShieldCheck size={18} className="text-emerald-700" />}
        <span className="text-xs font-semibold tracking-wide uppercase opacity-70">
          {blocked ? 'No safe route right now' : 'Recommended'}
        </span>
      </div>
      {best && (
        <p className="mt-1.5 flex items-center gap-2 text-lg font-semibold tracking-tight">
          <span className="h-3 w-3 rounded-full" style={{ background: routeCss(best.id) }} />
          {blocked ? `Least risky: ${best.name}` : `Take ${best.name}`}
        </p>
      )}
      <p className="mt-1 text-sm leading-snug opacity-90">{plan.recommendation_reason}</p>
      {plan.interval_note && (
        <p className="mt-2 flex items-start gap-1.5 text-xs opacity-75">
          <Info size={12} className="mt-0.5 shrink-0" /> {plan.interval_note}
        </p>
      )}
      {plan.fewer_routes_than_requested && (
        <p className="mt-2 flex items-center gap-1.5 text-xs opacity-75">
          <Info size={12} /> Only {plan.routes.length} distinct route{plan.routes.length > 1 ? 's' : ''} exist between these places.
        </p>
      )}
    </div>
  )
}
