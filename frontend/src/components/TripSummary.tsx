import { CircleDot, MapPin, Pencil } from 'lucide-react'
import { formatTime } from '../lib/format'
import type { PlanResponse, Place } from '../types'

interface Props {
  plan: PlanResponse
  origin: Place | null
  destination: Place | null
  onEdit: () => void
}

/** Collapsed form shown after planning, so results get the room. */
export default function TripSummary({ plan, origin, destination, onEdit }: Props) {
  return (
    <div className="flex items-start gap-3">
      <div className="min-w-0 flex-1 space-y-1">
        <p className="flex items-center gap-2 truncate text-sm font-medium text-slate-800">
          <CircleDot size={14} className="shrink-0 text-emerald-600" />
          <span className="truncate">{origin?.label ?? 'Origin'}</span>
        </p>
        <p className="flex items-center gap-2 truncate text-sm font-medium text-slate-800">
          <MapPin size={14} className="shrink-0 text-ink-900" />
          <span className="truncate">{destination?.label ?? 'Destination'}</span>
        </p>
        <p className="pl-[22px] text-xs text-slate-500">
          Departs <span className="whitespace-nowrap">{formatTime(plan.depart_at)}</span> ·{' '}
          <span className="whitespace-nowrap">{plan.load_lb.toLocaleString()} lb</span> ·{' '}
          <span className="whitespace-nowrap">every {plan.interval_mi} mi</span>
          {plan.include_hos ? ' · rest breaks' : ''}
        </p>
      </div>
      <button
        type="button"
        onClick={onEdit}
        className="flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50"
      >
        <Pencil size={12} /> Edit
      </button>
    </div>
  )
}
