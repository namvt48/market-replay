import { memo, type ReactElement } from 'react'
import { keyOf } from './ResearchTables'
import { comparisonSources } from './comparison-data'
import type { LabProps } from './workbench'
import type { Analysis } from './WorkbenchPanel'

interface SummaryProps extends Pick<LabProps, 'plans' | 'rows' | 'batches' | 'study' | 'pins' | 'catalog' | 'contexts' | 'all' | 'phase'> {
  name: Exclude<Analysis, 'Overview'>
}
type Summary = [result: string, next: string]

function exposure({ rows, contexts, all, name }: SummaryProps): Summary {
  const sample = name === 'Similar setups' ? all : rows
  let observed = 0, clean = 0
  const volatility = new Set<string>()
  for (const row of sample) {
    const point = contexts.get(keyOf(row))
    if (!point) continue
    observed++
    if (!point.gaps && point.values.atrTicks > 0 && point.path.length >= 40) clean++
    const label = point.labels.volatility
    if (label && label !== 'Unavailable') volatility.add(label)
  }
  if (name === 'Regime matrix') return [volatility.size + ' observed volatility regimes', 'Check sample sizes before comparing groups.']
  if (name === 'Similar setups') return [clean + ' gap-free 40-minute paths with ATR', 'Compare earlier paths before revealing outcomes.']
  return [observed + ' of ' + rows.length + ' exits have market snapshots', 'Check gaps and the snapshot time.']
}

function risk({ rows, name }: SummaryProps): Summary {
  const days = new Set<number>()
  let eligible = 0, total = 0
  for (const row of rows) {
    if (row.rewoundAt) return ['Rewound selection', 'Switch to active trades.']
    if (row.rMultiple !== null) { eligible++; total += row.rMultiple }
    if (name !== 'Bayesian edge' || row.rMultiple !== null) days.add(Math.floor(row.exitTs / 86400))
  }
  if (name === 'Monte Carlo') return [days.size + ' UTC exit dates · ' + rows.length + ' closes',
    days.size < 20 ? 'Collect more dates before relying on tail estimates.' : 'Compare stressed drawdowns with the observed path.']
  const mean = eligible ? (total > 0 ? '+' : '') + (total / eligible).toFixed(3) + 'R mean at recorded cost' : 'Mean R unavailable'
  if (name === 'Bayesian edge') return [mean + ' · ' + eligible + ' eligible over ' + days.size + ' dates',
    days.size < 2 ? 'Record risk on at least two dates.' : 'Test sensitivity to the prior, then check fresh data.']
  return [mean + ' · ' + days.size + ' exit dates', 'Check whether the mean holds across periods and phases.']
}

function summarize(props: SummaryProps): Summary | null {
  const { name, plans, rows, batches, study, pins } = props
  switch (name) {
    case 'Edge discovery': case 'Confluence': return null
    case 'Market context': case 'Regime matrix': case 'Similar setups': return exposure(props)
    case 'Edge stability': case 'Monte Carlo': case 'Bayesian edge': return risk(props)
    case 'Opportunity analysis':
      return [plans.reduce((n, p) => p.disposition === 'Skipped' || p.disposition === 'Missed' ? n + 1 : n, 0) + ' skipped or missed decisions logged', 'Check settled shadows against actual fills.']
    case 'Strategy attribution':
      return [plans.reduce((n, p) => p.policy ? n + 1 : n, 0) + ' decisions have a shadow policy', 'Check unmatched fills before reading contributions.']
    case 'Exit simulator':
      return [rows.reduce((n, t) => t.initialStopTicks != null ? n + 1 : n, 0) + ' selected exits have an initial stop', 'Compare each rule with its own paired sample.']
    case 'Strategy comparison': {
      const mode = study ? 'studies' : pins.length ? 'pinned' : 'unassigned'
      const choices = comparisonSources(props.catalog, mode === 'unassigned' ? 'Discovery' : props.phase, mode)
      return [choices.length + ' eligible ' + (study ? 'versions' : 'sessions'),
        choices.length < 2 ? 'Select a phase with two eligible sources.' : 'Choose a pair and check shared dates first.']
    }
    case 'Daily & weekly review':
      return [new Set(rows.map(r => Math.floor(r.exitTs / 86400))).size + ' UTC dates with selected closes', 'Choose a period and review incomplete positions.']
    case 'Rule compliance':
      return [rows.reduce((n, r) => r.plan?.checks?.length ? n + 1 : n, 0) + ' selected exits linked to checklists', 'Separate failed checks from missing evidence.']
    case 'Trading psychology':
      return [rows.reduce((n, r) => r.plan?.mood ? n + 1 : n, 0) + ' selected exits linked to a pre-entry mood', 'Review the sequence, not just the outcome.']
    case 'Screenshot timeline':
      return [batches.reduce((n, b) => b.session.status !== 'active' ? n + 1 : n, 0) + ' inactive sessions in scope', 'Inspect the frame before entry, then compare the exit.']
    case 'Playbook performance':
      return [new Set(rows.flatMap(r => r.plan?.playbookId ? [r.plan.playbookId] : [])).size + ' playbook versions linked to exits', 'Check examples from both ends of the distribution.']
    case 'AI research assistant':
      return [rows.reduce((n, r) => !r.rewoundAt ? n + 1 : n, 0) + ' active exits in the selection', 'Ask a focused question and inspect the cited trades.']
    case 'Research notebook':
      return [rows.length + ' filtered fills · ' + plans.length + ' session decisions', 'Export the snapshot and verify results against the same data.']
    default: return null
  }
}

export const ToolSummary = memo(function ToolSummary(props: SummaryProps): ReactElement | null {
  const summary = summarize(props)
  if (!summary) return null
  return <div className="lab-brief" role="group" aria-label="Result summary">
    <strong>{summary[0]}</strong><span>Next: {summary[1]}</span>
  </div>
})
