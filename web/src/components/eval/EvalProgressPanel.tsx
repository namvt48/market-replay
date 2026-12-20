import { navigate } from '../../workspace-route'
import { ChevronDown, ChevronUp, LogOut } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useStation } from '../../store/workstation'
import { useDisclosure } from '../trading/disclosure'
import { DetailDialog } from '../ui/DetailDialog'
import type { ReactElement } from 'react'
import { evalAccountName, evalStatus } from '../../eval/rules'
import { useEvalSession } from '../../replay/use-eval-session'
import { useReplaySelector } from '../../replay/use-replay'
import { replayEngine } from '../../replay/replay-engine'
import { EvalResultCard } from './EvalResultCard'

const currencyFormatter = new Intl.NumberFormat('en-US', {
  style: 'currency', currency: 'USD', maximumFractionDigits: 0,
})
const percentFormatter = new Intl.NumberFormat('en-US', { style: 'percent', maximumFractionDigits: 1 })

const fmt$ = (n: number): string => currencyFormatter.format(n)

const fmtPct = (n: number): string => percentFormatter.format(n)

const clampPct = (pct: number): number => Math.min(100, Math.max(0, pct * 100))

type GaugeTone = 'accent' | 'profit' | 'loss' | 'caution'

interface GaugeProps {
  label: string
  value: string
  pct: number
  buffer: string
  tone: GaugeTone
}

function Gauge({ label, value, pct, buffer, tone }: GaugeProps): ReactElement {
  const fill = tone === 'profit' ? 'bg-profit' : tone === 'loss' ? 'bg-loss' : tone === 'caution' ? 'bg-caution' : 'bg-active'
  return (
    <div className="min-w-0 border-line px-3 py-2 [&:not(:last-child)]:border-r">
      <div className="flex flex-wrap items-baseline justify-between gap-x-2">
        <span className="text-ui-meta text-dim">{label}</span>
        <span className="font-mono text-ui-table font-medium text-ink">{value}</span>
      </div>
      <div className="mt-1.5 h-1.5 rounded-control bg-surface-3" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(clampPct(pct))}>
        <div
          className={`h-full rounded-control ${fill}`}
          style={{ width: `${clampPct(pct)}%` }}
        />
      </div>
      <div className="mt-1 text-ui-meta text-dim">{buffer}</div>
    </div>
  )
}

function DailyLockout(): ReactElement {
  useEffect(() => { replayEngine.pause() }, [])
  return <span>Hard Daily Lockout active — replay paused to protect account.</span>
}


export function EvalProgressPanel(): ReactElement | null {
  const session = useEvalSession((state) => ({
    phase: state.phase,
    config: state.config,
    runtime: state.runtime,
    baselineRealizedCents: state.baselineRealizedCents,
    baselineEquityCents: state.baselineEquityCents,
    needsFillRebase: state.needsFillRebase,
    lastEvalBalance: state.lastEvalBalance,
    lastEvalEquity: state.lastEvalEquity,
    trades: state.trades,
    sessionTimezone: state.sessionTimezone,
    startDate: state.startDate,
    retry: state.retry,
    abandon: state.abandon,
  }))
  const replay = useReplaySelector((snapshot) => ({ fill: snapshot.evalFill ?? snapshot.fill }))
  const [dismissed, setDismissed] = useState(false)
  const [collapsed, setCollapsed] = useState(false)
  const [hardLockout, setHardLockout] = useState(false)
  const preferences = useStation()
  const { blind, sealed, hideBalance } = useDisclosure()

  const phase = session.phase
  const config = session.config
  const runtime = session.runtime

  useEffect(() => {
    if (phase === 'running') {
      setDismissed(false)
      setCollapsed(false)
    }
  }, [phase])

  if (phase === 'idle' || phase === 'ready' || phase === 'paused' || !config || !runtime) return null

  const fill = replay.fill
  const baselineRealized = session.baselineRealizedCents
  const baselineEquity = session.baselineEquityCents
  const baselinesReady = fill !== null && baselineRealized !== null && baselineEquity !== null && !session.needsFillRebase
  const derivedBalance = baselinesReady
    ? config.accountSize + (fill.realizedCents - baselineRealized) / 100
    : (session.lastEvalBalance ?? config.accountSize)
  const derivedEquity = baselinesReady
    ? config.accountSize + (fill.equityCents - baselineEquity) / 100
    : (session.lastEvalEquity ?? runtime.lastEquity)
  const status = evalStatus(config, runtime, {
    balance: derivedBalance,
    equity: derivedEquity,
    trades: session.trades,
  }, session.sessionTimezone ?? 'UTC')

  const passTarget = config.accountSize + config.profitTarget
  const liveProfit = status.liveProfit
  const equityTone = liveProfit > 0 ? 'text-profit-bright' : liveProfit < 0 ? 'text-loss-bright' : 'text-ink'
  const meterTone = status.targetPct >= 1 ? 'bg-profit' : 'bg-active'
  const retry = (): void => {
    session.retry()
    void replayEngine.syncEvaluationSession()
  }

  if (phase !== 'running') {
    if (dismissed) return null
    if (blind || sealed || preferences.hideBalance || preferences.hideResults ||
        (preferences.privacy !== 'full' && preferences.privacy !== 'hidden')) {
      return <DetailDialog titleId="evaluation-summary" title={<h2 id="evaluation-summary" className="text-ui-title font-semibold">
        {blind || sealed ? 'Evaluation complete' : phase === 'passed' ? 'Evaluation passed' : 'Evaluation failed'}
      </h2>} status={null} onClose={() => setDismissed(true)}>
        <div className="grid gap-3 p-4 text-ui-body">
          {status.failReason && <p className="text-caution-bright">{status.failReason === 'daily' ? 'Daily loss limit hit.' : 'Maximum drawdown breached.'}</p>}
          <p className="text-muted">Account details hidden. Trading days: {status.daysTraded}</p>
          <div className="flex flex-wrap gap-2">
            {phase === 'failed' && <button type="button" className="primary-button" onClick={retry}>Retry evaluation</button>}
            <button type="button" className="secondary-button" onClick={() => { session.abandon(); void navigate('/start/eval') }}>Start new evaluation</button>
          </div>
        </div>
      </DetailDialog>
    }
    return (
      <EvalResultCard
        verdict={phase}
        failReason={status.failReason}
        config={config}
        runtime={runtime}
        status={status}
        endingEquity={derivedEquity}
        onRetry={retry}
        onAbandon={session.abandon}
        onClose={() => setDismissed(true)}
      />
    )
  }

  const dailyWarning = config.maxDailyLoss > 0 && status.dailyPct >= 0.75
  const totalWarning = config.maxTotalLoss > 0 && status.totalPct >= 0.75
  const dailyLockoutActive = hardLockout && config.maxDailyLoss > 0 && status.dailyPct >= 0.85
  const guardrail = (dailyWarning || totalWarning || dailyLockoutActive) && (
    <div role="alert" className={dailyLockoutActive ? 'flex flex-wrap items-center gap-2 bg-loss/15 px-3 py-1 text-ui-meta text-loss-bright'
      : 'flex flex-wrap items-center gap-2 bg-caution/10 px-3 py-1 text-ui-meta text-caution-bright'}>
      {dailyLockoutActive && <DailyLockout />}
      {dailyWarning && <span>Risk Guardrail: {Math.round(status.dailyPct * 100)}% of Daily Loss Limit used ({fmt$(status.dailyRemaining)} remaining).</span>}
      {totalWarning && <span>Risk Guardrail: {Math.round(status.totalPct * 100)}% of Max Drawdown used ({fmt$(status.totalRemaining)} remaining).</span>}
      {config.maxDailyLoss > 0 && <button type="button" onClick={() => setHardLockout(v => !v)} aria-pressed={hardLockout}
        className="min-h-(--ui-button) rounded-control border border-current/35 px-2 text-ui-meta font-semibold hover:bg-surface-2/40">
        {hardLockout ? 'Lockout ON (85%)' : 'Enable 85% Lockout'}
      </button>}
    </div>
  )

  if (collapsed) {
    return (
      <section className="shrink-0 border-t border-line bg-surface-1" aria-label="Collapsed evaluation progress">
        {guardrail}
        <div className="flex min-h-(--ui-toolbar) items-center justify-between gap-3 px-3">
          <div className="flex min-w-0 items-center gap-2 text-ui-meta">
            <span className="shrink-0 rounded-control bg-evaluation/10 px-2 py-1 text-ui-meta font-semibold text-evaluation">EVALUATION</span>
            <span className="truncate font-medium text-ink">{hideBalance ? 'Risk limits active' : evalAccountName(config)}</span>
            <span className="text-ui-meta font-semibold text-evaluation">
              LIVE
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-3">
            {!hideBalance && <span className={`hidden font-mono text-ui-body font-semibold tabular-nums sm:inline ${equityTone}`}>{fmt$(derivedEquity)}</span>}
            <button type="button" onClick={() => setCollapsed(false)} className="secondary-button px-2" aria-label="Show evaluation progress" aria-expanded="false">
              Show Eval
              <ChevronUp size={14} aria-hidden="true" />
            </button>
          </div>
        </div>
      </section>
    )
  }



  return (
    <section className="relative max-h-[40dvh] shrink-0 overflow-y-auto border-t border-line bg-surface-1" aria-label="Evaluation progress">
      <div className="flex min-h-(--ui-toolbar) flex-wrap items-center justify-between gap-x-3 gap-y-1 border-b border-line px-3 py-1">
        <div className="flex min-w-0 items-center gap-2 text-ui-body">
          <span className="shrink-0 rounded-control bg-evaluation/10 px-2 py-1 text-ui-meta font-semibold text-evaluation">EVALUATION</span>
          <span className="text-ui-meta font-semibold text-evaluation">LIVE</span>
          <span className="max-w-36 truncate font-medium text-ink sm:max-w-none">{hideBalance ? 'Risk limits active' : evalAccountName(config)}</span>
          <span className="hidden text-dim sm:inline" aria-hidden="true">·</span>
          {!blind && !sealed && <span className="hidden font-mono text-dim sm:inline">{session.startDate || '—'}</span>}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={() => setCollapsed(true)} className="secondary-button px-2" aria-label="Hide evaluation progress" aria-expanded="true">
            <span className="hidden sm:inline">Hide</span>
            <ChevronDown size={14} aria-hidden="true" />
          </button>
          <button type="button" onClick={() => { void replayEngine.exitEvaluation() }} className="secondary-button px-2" aria-label="Exit evaluation">
            <LogOut size={13} aria-hidden="true" />
            Exit Eval
          </button>
          {!hideBalance && <div className="text-right leading-tight">
            <span className="mr-1 text-ui-meta text-dim">Equity</span>
            <span className={`font-mono text-ui-body font-semibold tabular-nums ${equityTone}`}>
              {fmt$(derivedEquity)}
            </span>
          </div>}
        </div>
      </div>

      {guardrail}

      {!hideBalance && <div className="grid grid-cols-[auto_1fr_auto] items-center gap-3 px-3 py-1">
        <div className="contents text-ui-meta text-muted">
          <span>Start <span className="font-mono">{fmt$(config.accountSize)}</span></span>
          <span className="col-start-3">Target <span className="font-mono">{fmt$(passTarget)} · {Math.round(status.targetPct * 100)}%</span></span>
        </div>
        <div className="col-start-2 row-start-1 h-1 rounded-control bg-surface-3" role="progressbar" aria-label="Profit target progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(status.targetPct * 100)}>
          <div
            className={`h-full rounded-control ${meterTone}`}
            style={{ width: `${clampPct(status.targetPct)}%` }}
          />
        </div>
      </div>}

      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,14rem),1fr))] border-t border-line">
        {!hideBalance && <Gauge
          label="Profit target"
          value={`${fmt$(status.realizedProfit)} / ${fmt$(config.profitTarget)}`}
          pct={status.targetPct}
          tone={status.targetPct >= 1 ? 'profit' : 'accent'}
          buffer={status.targetPct >= 1 ? 'Target reached' : `${fmt$(Math.max(0, config.profitTarget - status.realizedProfit))} to pass`}
        />}
        {hideBalance ? <div className="border-r border-line px-3 py-2 text-ui-table">
          <p className="text-ui-meta text-muted">Risk limits</p>
          <p>Drawdown <b className="font-mono">{fmt$(config.maxTotalLoss)}</b></p>
          {config.maxDailyLoss > 0 && <p>Daily loss <b className="font-mono">{fmt$(config.maxDailyLoss)}</b></p>}
        </div> : <>
        <Gauge
          label="Drawdown"
          value={`${fmt$(status.totalDrawdown)} / ${fmt$(config.maxTotalLoss)}`}
          pct={status.totalPct}
          tone={status.totalPct >= 1 ? 'loss' : 'caution'}
          buffer={status.totalPct >= 1 ? 'Breached' : `${fmt$(status.totalRemaining)} to breach`}
        />
        {config.maxDailyLoss > 0 ? (
          <Gauge
            label="Daily loss"
            value={`${fmt$(status.dailyLoss)} / ${fmt$(config.maxDailyLoss)}`}
            pct={status.dailyPct}
            tone={status.dailyPct >= 1 ? 'loss' : 'caution'}
            buffer={status.dailyPct >= 1 ? 'Limit hit' : `${fmt$(status.dailyRemaining)} to limit`}
          />
        ) : null}
        </>}
        {config.minTradingDays > 0 ? (
          <Gauge
            label="Trading days"
            value={`${status.daysTraded} / ${config.minTradingDays}`}
            pct={config.minTradingDays > 0 ? status.daysTraded / config.minTradingDays : 0}
            tone={status.minDaysMet ? 'profit' : 'accent'}
            buffer={status.minDaysMet ? 'Minimum met' : `${Math.max(0, config.minTradingDays - status.daysTraded)} days to go`}
          />
        ) : null}
        {!hideBalance && config.consistencyRulePct > 0 ? (
          <Gauge
            label="Consistency"
            value={`${status.realizedProfit > 0 ? fmtPct(status.consistencyPct) : '—'} / ${config.consistencyRulePct}%`}
            pct={status.consistencyPct / (config.consistencyRulePct / 100)}
            tone={status.consistencyMet ? 'profit' : status.targetPct >= 1 ? 'loss' : 'caution'}
            buffer={status.consistencyMet
              ? `Best day ${fmt$(status.bestDayProfit)} · Within rule`
              : status.realizedProfit <= 0
                ? 'Starts after net profit'
                : `${fmt$(status.consistencyRemaining)} more net profit needed`}
          />
        ) : null}
      </div>

    </section>
  )
}
