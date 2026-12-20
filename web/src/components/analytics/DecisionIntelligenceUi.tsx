import type { ReactNode } from 'react'
import { EvidenceButton, type TradeGroup } from './TradeEvidence'
import { AnalyticsInfoTip } from './AnalyticsFloatingTooltip'

interface InfoTipProps {
  label: string
  children: ReactNode
}

export function DecisionInfoTip({ label, children }: InfoTipProps) {
  return <AnalyticsInfoTip label={label} className="ml-1">{children}</AnalyticsInfoTip>
}

interface SectionTitleProps {
  children: ReactNode
  info?: string
  action?: ReactNode
}

export function DecisionSectionTitle({ children, info, action }: SectionTitleProps) {
  return (
    <div className="mb-2 flex min-h-9 flex-wrap items-center justify-between gap-3">
      <h2 className="text-ui-section font-semibold leading-6 text-ink">{children}{info ? <DecisionInfoTip label={String(children)}>{info}</DecisionInfoTip> : null}</h2>
      {action}
    </div>
  )
}

interface PanelProps {
  children: ReactNode
  className?: string
}

export function DecisionPanel({ children, className = '' }: PanelProps) {
  return <section className={`rounded-panel border border-line bg-surface-1 ${className}`}>{children}</section>
}

interface MetricProps {
  label: string
  value: string
  note?: string
  help?: string
  group?: TradeGroup
  tone?: 'neutral' | 'positive' | 'negative' | 'warning' | 'blue'
}

export function DecisionMetric({ label, value, note, group, help, tone = 'neutral' }: MetricProps) {
  const toneClass = tone === 'positive' ? 'text-profit-bright' : tone === 'negative' ? 'text-loss-bright' : tone === 'warning' ? 'text-caution-bright' : tone === 'blue' ? 'text-active-bright' : 'text-ink'
  return (
    <div className="min-w-0">
      <p className="text-ui-body text-muted">{label}{help && <DecisionInfoTip label={label}>{help}</DecisionInfoTip>}</p>
      <EvidenceButton group={value === '—' || value === 'N/A' ? undefined : group} label={label}
        className={'block text-ui-section font-semibold tabular-nums ' + (/\d/.test(value) ? 'font-mono ' : '') + (value === '—' || value === 'N/A' ? 'text-muted' : toneClass)}>{value}</EvidenceButton>
      {note ? <p className="mt-1 text-ui-meta text-muted">{note}</p> : null}
    </div>
  )
}

interface SignalBadgeProps {
  label: string
  tone: 'positive' | 'negative' | 'warning' | 'neutral'
}

export function SignalBadge({ label, tone }: SignalBadgeProps) {
  const classes = tone === 'positive' ? 'border-profit/70 bg-profit/15 text-profit-bright' : tone === 'negative' ? 'border-loss/70 bg-loss/15 text-loss-bright' : tone === 'warning' ? 'border-caution/70 bg-caution/15 text-caution-bright' : 'border-line-strong bg-surface-2 text-ink'
  return <span className={`inline-flex min-h-7 items-center rounded-control border px-3 text-ui-meta font-semibold ${classes}`}>{label}</span>
}
