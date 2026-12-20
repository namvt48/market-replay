import type { ReviewTagColor } from '../../store/review-store'

export const reviewTagColors: Array<{ id: ReviewTagColor; label: string; className: string; badge: string }> = [
  { id: 'green', label: 'Green', className: 'bg-profit-bright', badge: 'bg-profit/15 text-profit-bright' },
  { id: 'blue', label: 'Blue', className: 'bg-active-bright', badge: 'bg-active/15 text-active-bright' },
  { id: 'orange', label: 'Orange', className: 'bg-caution-bright', badge: 'bg-caution/15 text-caution-bright' },
  { id: 'red', label: 'Red', className: 'bg-loss-bright', badge: 'bg-loss/15 text-loss-bright' },
  { id: 'purple', label: 'Purple', className: 'bg-purple-400', badge: 'bg-purple-500/15 text-purple-300' },
  { id: 'cyan', label: 'Light Blue', className: 'bg-cyan-400', badge: 'bg-cyan-500/15 text-cyan-300' },
  { id: 'grey', label: 'Grey', className: 'bg-muted', badge: 'bg-surface-3 text-ink' },
]

export function reviewTagBadge(color: ReviewTagColor): string {
  return reviewTagColors.find((item) => item.id === color)?.badge ?? reviewTagColors[6].badge
}
