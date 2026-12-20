import { EvidenceButton, type TradeGroup } from './TradeEvidence'
import { handleTabKeys } from './tab-keys'
/*
THESIS: Outcome quality and decision quality are different measurements; the review must make their disagreement visible.
OWN-WORLD: Replay Desk graphite sheets, mono evidence, blue inspection controls, and semantic green/red outcomes.
STORY: Inspect execution after costs, separate skill from luck, then review behavior under pressure.
FIRST VIEWPORT: One concise survival verdict and a focused three-mode evidence workspace.
FORM: A segmented forensic review that extends the incumbent Analytics operating surface.
*/
import { BrainCircuit, Crosshair, Scale, ShieldAlert } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import type { AnalyticsExecution, DecisionClassification } from '../../api/analytics'
import { MfeDistributionChart } from './DecisionIntelligenceCharts'
import { DecisionMetric, DecisionPanel, DecisionSectionTitle, SignalBadge } from './DecisionIntelligenceUi'

type ReviewMode = 'execution' | 'decision' | 'psychology'

interface ExecutionDisciplineTabProps {
  report: AnalyticsExecution
}

const money = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' })

const modes: Array<{ id: ReviewMode; label: string; icon: typeof Crosshair }> = [
  { id: 'execution', label: 'Execution quality', icon: Crosshair },
  { id: 'decision', label: 'Decision quality', icon: Scale },
  { id: 'psychology', label: 'Psychology', icon: BrainCircuit },
]

const matrixCopy: Record<DecisionClassification, { title: string; eyebrow: string; description: string; tone: string }> = {
  goodWin: { title: 'Good win', eyebrow: 'Skill rewarded', description: 'Followed the plan and the outcome paid.', tone: 'border-profit/70 bg-profit/15 text-profit-bright' },
  goodLoss: { title: 'Good loss', eyebrow: 'Healthy variance', description: 'A valid decision that happened to lose.', tone: 'border-line-strong bg-surface-2 text-active-bright' },
  badWin: { title: 'Bad win', eyebrow: 'Luck rewarded', description: 'The outcome can hide a broken process.', tone: 'border-caution/70 bg-caution/15 text-caution-bright' },
  badLoss: { title: 'Bad loss', eyebrow: 'Process leak', description: 'Plan drift and a negative outcome aligned.', tone: 'border-loss/70 bg-loss/15 text-loss-bright' },
}

const profileCopy = {
  composed: { title: 'Composed operator', detail: 'Sizing and pace remain stable when recent outcomes turn negative.', tone: 'positive' as const },
  'size-chaser': { title: 'Size-chasing tendency', detail: 'Contract size varies enough to distort otherwise comparable decisions.', tone: 'warning' as const },
  'revenge-risk': { title: 'Revenge-risk pattern', detail: 'Losses are followed by faster re-entry and elevated size.', tone: 'negative' as const },
  'plan-drifter': { title: 'Plan-drift pattern', detail: 'Stops are moved away from their original risk boundary too often.', tone: 'negative' as const },
}

function percent(value: number, digits = 1): string {
  return `${value.toFixed(digits)}%`
}

function ScoreRail({ label, score, inverse = false }: { label: string; score: number; inverse?: boolean }) {
  const safeScore = Math.min(100, Math.max(0, score))
  const active = Math.round(safeScore / 10)
  const favorable = inverse ? safeScore <= 25 : safeScore >= 70
  const caution = inverse ? safeScore <= 50 : safeScore >= 45
  const color = favorable ? 'bg-profit' : caution ? 'bg-caution' : 'bg-loss'
  return (
    <div className="rounded-control">
      <div className="mb-2 flex items-center justify-between gap-4"><span className="text-ui-table text-muted">{label}</span><strong className="font-mono text-ui-body text-ink tabular-nums">{safeScore.toFixed(1)}</strong></div>
      <div role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(safeScore)} className="grid grid-cols-10 gap-1">
        {Array.from({ length: 10 }, (_, index) => <span key={index} className={`h-2 rounded-sm ${index < active ? color : 'bg-surface-2'}`} />)}
      </div>
    </div>
  )
}

function ReviewSwitcher({ mode, onChange }: { mode: ReviewMode; onChange: (mode: ReviewMode) => void }) {
  return (
    <div className="overflow-x-auto">
      <div className="grid w-full grid-cols-3 rounded-panel border border-line-strong bg-surface-0 p-1 sm:max-w-[560px]" onKeyDown={handleTabKeys} role="tablist" aria-label="Execution and discipline review">
        {modes.map(({ id, label, icon: Icon }) => <button key={id} type="button" role="tab" tabIndex={mode === id ? 0 : -1} aria-selected={mode === id} onClick={() => onChange(id)} className="flex min-h-[var(--ui-button)] items-center justify-center gap-1.5 rounded-control border border-transparent px-1.5 text-center text-ui-meta font-medium leading-4 text-muted transition-colors hover:text-ink aria-selected:border-active/60 aria-selected:bg-active/15 aria-selected:text-active-bright sm:px-4 sm:text-ui-table"><Icon size={15} strokeWidth={1.8} className="shrink-0" />{label}</button>)}
      </div>
    </div>
  )
}

function EvidenceHeader({ children }: { children: ReactNode }) {
  return <p className="text-ui-meta font-semibold text-muted">{children}</p>
}

export function ExecutionDisciplineTab({ report }: ExecutionDisciplineTabProps) {
  const [mode, setMode] = useState<ReviewMode>('execution')
  const model = { execution: report.execution, decision: report.decision, tilt: report.psychology }
  const eligible = new Map(report.execution.trades.map(t => [t.tradeId, t.mfeR]))
  const sample: TradeGroup = { expected: eligible.size, match: p => eligible.has(p.id), evidence: eligible, unit: 'MFE (R)' }
  const adherence = new Map(report.decision.trades.map(row => [row.tradeId, row.adherenceScore]))
  const decisions: TradeGroup = { expected: adherence.size, evidence: adherence, unit: 'Adherence (%)', match: p => adherence.has(p.id) }
  const profile = profileCopy[model.tilt.profile]
  const exitReasons = [
    ['manual', model.execution.exitReasonBreakdown.manual], ['stopLoss', model.execution.exitReasonBreakdown.stopLoss],
    ['takeProfit', model.execution.exitReasonBreakdown.takeProfit], ['unknown', model.execution.exitReasonBreakdown.unknown ?? 0],
  ] as const
  const exitTotal = exitReasons.reduce((sum, [, value]) => sum + value, 0)

  return (
    <div className="space-y-5">
      <section>
        <DecisionSectionTitle info="Separates entry/exit quality, rule adherence, and behavior under pressure so a profitable outcome cannot conceal a weak decision.">Execution &amp; discipline</DecisionSectionTitle>
        <DecisionPanel className="overflow-hidden">
          <div className="grid gap-6 p-5 sm:p-5 lg:grid-cols-[1.35fr_1fr] lg:items-center">
            <div>
              <SignalBadge label={!eligible.size ? 'No eligible sample' : model.execution.edgeAfterCosts ? 'Edge survives modeled costs' : 'Costs consume the edge'} tone={model.execution.edgeAfterCosts ? 'positive' : 'negative'} />
              <h3 className="mt-4 text-ui-page font-semibold leading-8 tracking-[-0.025em] text-ink">Outcome, process, and behavior—reviewed separately.</h3>
              <p className="mt-3 max-w-[68ch] text-ui-table leading-6 text-muted">Recorded commissions are included once. Additional spread and slippage are hypothetical round-trip stress costs on top of actual fills; historical fills already include execution slippage. Plan changes and post-loss behavior are audited across all {report.source.tradeCount} trades.</p>
            </div>
            <dl className="grid grid-cols-2 gap-x-6 gap-y-5 border-t border-line pt-6 lg:border-l lg:border-t-0 lg:pl-8 lg:pt-0">
              <DecisionMetric label="Stress net expectancy" help="Mean historical gross R minus actual fees and additional modeled cost in R per eligible trade." group={sample} value={eligible.size ? model.execution.netExpectancyR.toFixed(3) + 'R' : '—'} tone={model.execution.edgeAfterCosts ? 'positive' : 'negative'} />
              <DecisionMetric label="Plan adherence" group={decisions} help="Mean adherence score across recorded decisions. Starts at 100 before penalties for protection edits and harmful changes." value={percent(model.decision.planAdherenceScore)} tone={model.decision.planAdherenceScore >= 80 ? 'positive' : 'warning'} />
              <DecisionMetric label="Tilt pressure" group={{}} help="Behavioral pressure score on a 0–100 scale. Lower is better." value={percent(model.tilt.tiltScore)} tone={model.tilt.tiltScore <= 25 ? 'positive' : 'warning'} />
              <DecisionMetric label="Behavior profile" value={profile.title} note="Derived from loss-response telemetry" />
            </dl>
          </div>
        </DecisionPanel>
      </section>

      <ReviewSwitcher mode={mode} onChange={setMode} />

      {mode === 'execution' ? <div className="space-y-5" role="tabpanel" aria-label="Execution quality evidence">
        <section>
          <DecisionSectionTitle info="MFE is normalized by initial risk. Capture ratio compares realized R with the maximum favorable excursion available during each trade.">Execution quality</DecisionSectionTitle>
          {!eligible.size ? <p className="rounded-panel border border-line bg-surface-1 p-5 text-ui-body text-muted">No trades with initial risk and excursion data.</p> : <div className="grid gap-3 xl:grid-cols-[minmax(0,1.45fr)_minmax(0,.75fr)]">
            <DecisionPanel className="overflow-x-auto p-4 sm:p-4">
              <div className="flex items-center justify-between gap-4"><div><EvidenceHeader>Exit location</EvidenceHeader><h3 className="mt-1 text-ui-title font-semibold text-ink">Maximum favorable excursion</h3></div><Crosshair size={18} className="text-active-bright" /></div>
              <MfeDistributionChart bins={model.execution.mfeHistogram} />
            </DecisionPanel>
            <DecisionPanel className="grid content-start gap-6 p-5 sm:p-4">
              <DecisionMetric label="Average exit percentile" help="Mean percentile of each realized R against the sample of maximum favorable excursions, in percent." group={sample} value={percent(model.execution.averageMfePercentile)} note="Exit position inside strategy MFE distribution" tone="blue" />
              <DecisionMetric label="Average capture ratio" help="Mean realized R divided by MFE in R × 100. Zero MFE contributes zero." group={sample} value={percent(model.execution.averageCaptureRatio * 100)} note="Realized R divided by available MFE" tone={model.execution.averageCaptureRatio >= 0.55 ? 'positive' : 'warning'} />
              <DecisionMetric label="Historical gross expectancy" help="Mean realized R before recorded fees." group={sample} value={`${model.execution.grossExpectancyR.toFixed(3)}R`} note="Before recorded commission; actual fills still include historical slippage" />
              <DecisionMetric label="Modeled costs" help="Mean recorded fees plus additional modeled spread and slippage, in R per trade." group={sample} value={model.execution.averageCostR ? '−' + model.execution.averageCostR.toFixed(3) + 'R' : '0.000R'} note="Recorded commission + hypothetical additional spread/slippage stress" tone="negative" />
              <DecisionMetric label="Stress net win rate" help="Positive stress-adjusted net trades ÷ all eligible trades × 100." group={sample} value={percent(model.execution.netWinRate)} note="Trades remaining profitable after additional modeled execution stress" />
            </DecisionPanel>
          </div>}
        </section>
        <section>
          <DecisionSectionTitle info="Counts the recorded reason that closed each trade and shows its exact share of exits.">Exit reason mix</DecisionSectionTitle>
          <DecisionPanel className="analytics-stats">
            {exitReasons.filter(([reason, count]) => reason !== 'unknown' || count > 0).map(([reason, count]) => {
              const share = exitTotal === 0 ? 0 : count / exitTotal * 100
              const label = reason === 'takeProfit' ? 'Take profit' : reason === 'stopLoss' ? 'Stop loss' : reason === 'unknown' ? 'Unknown' : 'Manual exit'
              const group: TradeGroup = { expected: count, journal: trade => reason === 'unknown' ? !['manual', 'stopLoss', 'takeProfit'].includes(trade.exitReason) : trade.exitReason === reason }
              return <div key={reason} className="p-4">
                <EvidenceHeader>{label}</EvidenceHeader>
                <EvidenceButton group={group} label={label} className="analytics-value">{count}</EvidenceButton>
                <p className="mt-1 text-ui-table text-muted">{exitTotal ? share.toFixed(1) + '% of exits' : '—'}</p>
              </div>
            })}
          </DecisionPanel>
        </section>
      </div> : null}

      {mode === 'decision' ? <div className="space-y-5" role="tabpanel" aria-label="Decision quality evidence">
        <section>
          <DecisionSectionTitle info="A good decision follows the original risk plan regardless of whether variance produces a win or loss. A bad win is still a process failure.">Decision matrix</DecisionSectionTitle>
          <div className="grid gap-3 lg:grid-cols-[1.4fr_.6fr]">
            <DecisionPanel className="grid gap-px overflow-hidden bg-line sm:grid-cols-2">
              {(Object.keys(matrixCopy) as DecisionClassification[]).map((classification) => {
                const item = matrixCopy[classification]
                const count = model.decision.matrix[classification]
                const ids = new Set(model.decision.trades.filter(row => row.classification === classification).map(row => row.tradeId))
                return <article key={classification} className={`min-h-36 bg-surface-1 p-4 ${item.tone}`}><p className="text-ui-meta font-semibold">{item.eyebrow}</p><div className="mt-3 flex items-end justify-between gap-4"><h3 className="text-ui-section font-semibold text-ink">{item.title}</h3><EvidenceButton group={{ ...decisions, expected: count, match: p => ids.has(p.id) }} label={item.title} className="text-ui-kpi font-semibold leading-none tabular-nums">{count}</EvidenceButton></div><p className="mt-4 text-ui-meta leading-5 text-muted">{item.description}</p></article>
              })}
            </DecisionPanel>
            <DecisionPanel className="grid content-start gap-7 p-5 sm:p-4">
              <DecisionMetric label="Plan adherence score" group={decisions} help="Mean adherence score across recorded decisions. Starts at 100 before penalties for protection edits and harmful changes." value={percent(model.decision.planAdherenceScore)} note="Penalizes harmful and repeated protection changes" tone={model.decision.planAdherenceScore >= 80 ? 'positive' : 'warning'} />
              <DecisionMetric label="Rule-following dividend" value={model.decision.ruleFollowingDividendR === null ? 'Unavailable' : `${model.decision.ruleFollowingDividendR >= 0 ? '+' : ''}${model.decision.ruleFollowingDividendR.toFixed(3)}R`} note="Estimated average benefit of respecting original stops" tone={model.decision.ruleFollowingDividendR !== null && model.decision.ruleFollowingDividendR > 0 ? 'positive' : 'neutral'} />
              <DecisionMetric label="Dividend per trade" value={model.decision.ruleFollowingDividendCents === null ? 'Unavailable' : money.format(model.decision.ruleFollowingDividendCents / 100)} note="Available when protection telemetry is sufficient" tone={model.decision.ruleFollowingDividendCents !== null && model.decision.ruleFollowingDividendCents > 0 ? 'positive' : 'neutral'} />
            </DecisionPanel>
          </div>
        </section>
      </div> : null}

      {mode === 'psychology' ? <div className="space-y-5" role="tabpanel" aria-label="Psychology evidence">
        <section>
          <DecisionSectionTitle info="Behavior scores use position size, stop edits, entry timing, and response to losing streaks. They indicate patterns, not a clinical assessment.">Behavior under pressure</DecisionSectionTitle>
          <DecisionPanel className="overflow-hidden">
            <div className="grid gap-8 p-5 sm:p-5 lg:grid-cols-[.8fr_1.2fr]">
              <div className="border-b border-line pb-7 lg:border-b-0 lg:border-r lg:pb-0 lg:pr-7">
                <ShieldAlert size={24} className={profile.tone === 'positive' ? 'text-profit-bright' : profile.tone === 'negative' ? 'text-loss-bright' : 'text-caution-bright'} />
                <SignalBadge label={model.tilt.profile.replace('-', ' ')} tone={profile.tone} />
                <h3 className="mt-4 text-ui-page font-semibold tracking-[-0.02em] text-ink">{profile.title}</h3>
                <p className="mt-3 text-ui-table leading-6 text-muted">{profile.detail}</p>
              </div>
              <div className="grid content-center gap-6">
                <ScoreRail label="Tilt pressure" score={model.tilt.tiltScore} inverse />
                <ScoreRail label="Stop-loss integrity" score={100 - model.tilt.slTamperingScore} />
                <ScoreRail label="Sizing consistency" score={model.tilt.sizingConsistency} />
                <ScoreRail label="Anti-streak discipline" score={model.tilt.antiStreakScore} />
              </div>
            </div>
          </DecisionPanel>
        </section>
        <section>
          <DecisionSectionTitle>Loss-response telemetry</DecisionSectionTitle>
          <div className="grid gap-3 sm:grid-cols-2">
            <DecisionPanel className="p-5"><DecisionMetric label="Post-loss size escalations" value={String(model.tilt.postLossSizeEscalations)} note="Size exceeded recent baseline after a losing streak" tone={model.tilt.postLossSizeEscalations === 0 ? 'positive' : 'warning'} /></DecisionPanel>
            <DecisionPanel className="p-5"><DecisionMetric label="Rapid re-entries after loss" value={String(model.tilt.rapidReentriesAfterLoss)} note="Next entry occurred within 15 minutes" tone={model.tilt.rapidReentriesAfterLoss === 0 ? 'positive' : 'warning'} /></DecisionPanel>
          </div>
        </section>
      </div> : null}
    </div>
  )
}
