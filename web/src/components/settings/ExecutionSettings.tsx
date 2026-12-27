import { ChevronDown, RotateCcw, Save, SlidersHorizontal } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { fetchEconWeek } from '../../api/client'
import { executionModelSchema, hasStress, instantModel, type ExecutionModel } from '../../fill-engine/execution-model'
import { challengeRoute } from '../../research/challenge-guard'
import { useDisclosure } from '../trading/disclosure'
import type { SymbolMeta } from '../../api/types'
import { MAX_EXECUTION_COST, useWorkspaceSettingsStore, type ExecutionCostOverride } from '../../store/workspace-settings-store'
import { estimate, money } from '../trading/ticket'

type CostInputs = Record<keyof ExecutionCostOverride, string | number>
interface RiskProps { symbol: SymbolMeta; costs: CostInputs; stop: number }

function netRisk({ symbol, costs, stop }: RiskProps) {
  const slip = Number(costs.spreadTicks)
  const commission = Number(costs.commissionPerSide)
  if (costs.spreadTicks === '' || costs.commissionPerSide === '' || !Number.isSafeInteger(stop) || stop < 1 ||
    ![slip, commission].every(value => Number.isFinite(value) && value >= 0 && value <= MAX_EXECUTION_COST)) return null
  const result = estimate({
    symbol: symbol.symbol, tickValueCents: Math.round(symbol.tickSize * symbol.pointValue * 100),
    commissionPerSideCents: Math.round(commission * 100), slippageTicks: slip, maxContracts: 1, startingEquityCents: 0,
  }, 'market', 1, stop, null)
  return Number.isSafeInteger(result.netRisk) ? result.netRisk : null
}

interface InstrumentProps extends RiskProps {
  update: (name: keyof ExecutionCostOverride, value: string) => void
  reset: () => void
}

function Instrument({ symbol, stop, costs, update, reset }: InstrumentProps) {
  const isDefault = costs.spreadTicks !== '' && costs.commissionPerSide !== '' &&
    Number(costs.spreadTicks) === symbol.defaultSlippageTicks && Number(costs.commissionPerSide) === symbol.commissionPerSide
  const risk = netRisk({ symbol, stop, costs })
  return <div className="instrument-cost border-b border-line py-2.5">
    <div className="min-w-0">
      <div className="flex flex-wrap items-center gap-2">
        <strong className="text-ui-control text-ink">{symbol.symbol}</strong>
        {!isDefault && <span className="text-ui-meta text-active-bright">Custom</span>}
      </div>
      <p className="mt-1 wrap-anywhere text-ui-meta text-muted" title={symbol.name}>{symbol.name}</p>
    </div>
    <label>
      <span>Slippage (ticks)</span>
      <input aria-label={symbol.symbol + ' spread in ticks'} type="number" required min="0" max={MAX_EXECUTION_COST} step="any" value={costs.spreadTicks}
        onChange={event => update('spreadTicks', event.target.value)} className="field-input min-w-0 text-right font-mono" />
    </label>
    <label>
      <span>Commission / side</span>
      <input aria-label={symbol.symbol + ' commission per side'} type="number" required min="0" max={MAX_EXECUTION_COST} step="0.01" value={costs.commissionPerSide}
        onChange={event => update('commissionPerSide', event.target.value)} className="field-input min-w-0 text-right font-mono" />
    </label>
    <div className="instrument-risk">
      <span>Est. net risk</span>
      <span className="text-right font-mono text-ui-table text-ink">{money(risk === null ? null : -risk)} <span className="font-sans text-ui-meta text-dim">{symbol.currency}</span></span>
    </div>
    {!isDefault && <button type="button" onClick={reset} className="tool-button" aria-label={'Reset ' + symbol.symbol + ' costs'} title="Reset to instrument defaults">
      <RotateCcw size={15} />
    </button>}
  </div>
}

const modelField = 'field-input w-full min-w-0 text-right font-mono text-ink'
const fieldGrid = 'grid grid-cols-[repeat(auto-fit,minmax(min(100%,10rem),1fr))] items-end gap-3 [&_label]:grid [&_label]:min-w-0 [&_label]:gap-1'
const utcString = (ts: number) => new Date(ts * 1000).toISOString().slice(0, 19).replace('T', ' ')
const timeValue = (minutes: number) => Number.isFinite(minutes)
  ? String(Math.floor(minutes / 60)).padStart(2, '0') + ':' + String(minutes % 60).padStart(2, '0') : ''

interface ModelProps {
  model: ExecutionModel
  change: (patch: Partial<ExecutionModel>) => void
}

function ScheduledNews({ model, change }: ModelProps) {
  const [at, setAt] = useState('')
  const [request, setRequest] = useState<AbortController | null>(null)
  const [feedback, setFeedback] = useState('')
  useEffect(() => () => request?.abort(), [request])
  const timestamp = Date.parse(at + 'Z') / 1000
  const valid = Number.isInteger(timestamp) && timestamp > 0 && timestamp <= 0xffffffff
  function append(times: number[]) {
    const newsTimes = [...new Set([...model.newsTimes, ...times])].sort((a, b) => a - b)
    if (newsTimes.length > 512) { setFeedback('Schedule full. Remove times before adding this batch.'); return }
    if (newsTimes.length === model.newsTimes.length) { setFeedback('No new scheduled times.'); return }
    change({ newsTimes })
    setFeedback('Schedule updated. Save costs to keep it.')
  }
  async function importWeek() {
    const controller = new AbortController()
    setRequest(controller)
    setFeedback('Loading calendar…')
    try {
      // Zero reveals scheduled events only, irrespective of the requested week.
      const week = await fetchEconWeek({ at: timestamp, cursorTs: 0, timeZone: 'UTC', minImportance: 'high' },
        AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]))
      if (controller.signal.aborted) return
      if (week.cursorTs !== 0 || timestamp < week.weekStart || timestamp >= week.weekEnd) throw new Error('Invalid calendar window')
      const times = week.events.filter(event => !event.released && event.importance === 'high' &&
        event.ts >= week.weekStart && event.ts < week.weekEnd && event.ts <= 0xffffffff).map(event => event.ts)
      if (!times.length) setFeedback('No scheduled high-impact events available for that UTC week.')
      else append(times)
    } catch {
      if (!controller.signal.aborted) setFeedback('Calendar unavailable. Enter a UTC time manually or try again.')
    } finally {
      if (!controller.signal.aborted) setRequest(null)
    }
  }
  return <div className="mt-3 grid gap-2">
    <p>Enter a release time or import its UTC week of scheduled high-impact events, all countries. Only the times listed here apply.</p>
    <div className="flex flex-wrap items-end gap-2">
      <label className="min-w-0">Release time · UTC<input type="datetime-local" className={modelField} disabled={!!request}
        value={at} onChange={event => { setAt(event.target.value); setFeedback('') }} /></label>
      <button type="button" className="secondary-button" disabled={!valid || !!request} onClick={() => append([timestamp])}>Add time</button>
      <button type="button" className="secondary-button" disabled={!valid || !!request} onClick={importWeek}>Import week</button>
      {request && <button type="button" className="secondary-button" onClick={() => { request.abort(); setRequest(null); setFeedback('') }}>Cancel</button>}
    </div>
    {feedback && <p role="status">{feedback}</p>}
    {!!model.newsTimes.length && <details>
      <summary className="cursor-pointer text-active-bright">Scheduled releases · UTC ({model.newsTimes.length})</summary>
      <ul className="max-h-36 overflow-y-auto">{model.newsTimes.map(ts => <li key={ts} className="flex items-center justify-between border-b border-line py-1">
        <span className="font-mono">{utcString(ts)}</span>
        <button type="button" className="text-active-bright" disabled={!!request} aria-label={'Remove ' + utcString(ts)}
          onClick={() => { change({ newsTimes: model.newsTimes.filter(time => time !== ts) }); setFeedback('') }}>Remove</button>
      </li>)}</ul>
      <button type="button" className="secondary-button mt-2" disabled={!!request} onClick={() => { change({ newsTimes: [] }); setFeedback('') }}>Clear schedule</button>
    </details>}
  </div>
}

function ExecutionControls({ model, change, locked }: ModelProps & { locked: boolean }) {
  const numeric = (key: Exclude<keyof ExecutionModel, 'latency' | 'newsTimes'>, label: string, min: number, max: number, step: number | 'any' = 1) =>
    <label>{label}<input type="number" required className={modelField} min={min} max={max} step={step}
      value={Number.isNaN(model[key]) ? '' : model[key]} onChange={event => change({ [key]: event.target.valueAsNumber })} /></label>
  const utc = (key: 'spreadStartUtc' | 'spreadEndUtc', label: string) =>
    <label>{label}<input type="time" required className={modelField} value={timeValue(model[key])}
      onChange={event => change({ [key]: event.target.valueAsNumber / 60000 })} /></label>
  return <fieldset aria-label="Execution model" className="grid min-w-0 gap-3 border-t border-line p-3 text-ui-table text-muted">
    <div className={fieldGrid}>
      <label>Order latency<select className="field-input w-full text-ink" value={model.latency}
        onChange={event => change({ latency: event.target.value as ExecutionModel['latency'] })}>
        <option value="instant">Instant · next open</option><option value="fixed">Fixed latency</option><option value="seeded">Seeded random latency</option>
      </select></label>
      {model.latency !== 'instant' && numeric('delayBars', model.latency === 'fixed' ? 'Extra bars' : 'Max extra bars', 1, 120)}
      {model.latency === 'seeded' && numeric('seed', 'Random seed', 0, 2147483647)}
    </div>
    <p>Instant means no added delay. Entries and manual exits first qualify on the next source bar after the delay. Protection activates with the fill. Cancellations are immediate.</p>
    <p>Count observed 5s or 1m bars, not chart candles or milliseconds. OHLC cannot resolve intrabar timing.</p>
    {model.latency === 'seeded' && <p>Each submission skips zero to the maximum extra bars, using the seed and order sequence.</p>}
    <div className={fieldGrid}>
      {numeric('volatilityPct', 'Prior bar range (%)', 0, 100, 'any')}
      {numeric('spreadTicks', 'Extra spread (ticks/side)', 0, 1000, 'any')}
      {utc('spreadStartUtc', 'Spread from · UTC')}
      {utc('spreadEndUtc', 'Until · UTC')}
    </div>
    <p>Market and stop fills add a share of the previous completed bar’s high–low range and the extra spread during the UTC window. Windows can cross midnight and exclude the end time.</p>
    {locked ? <p>News settings hidden during restricted replay.</p> : <>
      <div className={fieldGrid}>
        {numeric('newsTicks', 'News stress (ticks/side)', 0, 1000, 'any')}
        {numeric('newsWindowMinutes', 'Minutes before and after', 1, 120)}
      </div>
      <p>News stress applies once per fill inside overlapping windows, from the start through the last bar before the end. Zero turns it off.</p>
      <ScheduledNews model={model} change={change} />
    </>}
    <button type="button" className="secondary-button justify-self-start" onClick={() => change(instantModel)}>Reset model</button>
  </fieldset>
}

function validateModel(model: ExecutionModel): ExecutionModel | undefined {
  if (model.spreadTicks && model.spreadStartUtc === model.spreadEndUtc) throw new Error('Choose different spread start and end times.')
  if (model.newsTicks && !model.newsTimes.length) throw new Error('Add a scheduled release or set news stress to zero.')
  const result = executionModelSchema.safeParse(model)
  if (!result.success) throw new Error('Check latency, stress and UTC settings.')
  return model.latency === 'instant' && !hasStress(model) && !model.newsTimes.length ? undefined : result.data
}

export function ExecutionSettings({ symbols }: { symbols: SymbolMeta[] }) {
  const stored = useWorkspaceSettingsStore(state => state.executionCosts)
  const { blind, sealed } = useDisclosure()
  const storedModel = useWorkspaceSettingsStore(state => state.executionModel)
  const saveExecution = useWorkspaceSettingsStore(state => state.saveExecution)
  const [modelDraft, setModelDraft] = useState<ExecutionModel | null>(null)
  const [revision, resetControls] = useState(0)
  const parsed = executionModelSchema.safeParse(storedModel ?? instantModel)
  const model = modelDraft ?? parsed.data ?? instantModel
  const [draft, setDraft] = useState<Record<string, Partial<CostInputs>>>({})
  const [stop, setStop] = useState('10')
  const [message, report] = useState('')
  const saveStatus = useRef<HTMLSpanElement>(null)
  const dirty = modelDraft !== null || Object.keys(draft).length > 0
  if (challengeRoute) return <p role="status" className="p-6 text-ui-body text-muted">Execution costs and latency are locked for this challenge.</p>
  const costs = (meta: SymbolMeta): CostInputs => ({
    spreadTicks: draft[meta.symbol]?.spreadTicks ?? stored[meta.symbol]?.spreadTicks ?? meta.defaultSlippageTicks,
    commissionPerSide: draft[meta.symbol]?.commissionPerSide ?? stored[meta.symbol]?.commissionPerSide ?? meta.commissionPerSide,
  })
  function update(symbol: string, patch: Partial<CostInputs>) {
    report('Unsaved changes')
    setDraft(current => ({ ...current, [symbol]: { ...current[symbol], ...patch } }))
  }
  function save() {
    let next: ExecutionModel | undefined
    try { next = validateModel(model) }
    catch (error) { report(error instanceof Error ? error.message : 'Invalid execution model.'); return }
    try {
      const changes: Record<string, ExecutionCostOverride> = {}
      for (const meta of symbols) {
        if (!draft[meta.symbol]) continue
        const value = costs(meta)
        changes[meta.symbol] = { spreadTicks: Number(value.spreadTicks), commissionPerSide: Number(value.commissionPerSide) }
      }
      saveExecution(changes, next)
      resetControls(n => n + 1)
      setModelDraft(null)
      setDraft({})
      report('Saved for future sessions')
      saveStatus.current?.focus({ preventScroll: true })
    } catch { report('Could not save all costs. Check your inputs and browser storage.') }
  }
  return <div className="flex min-h-full flex-col px-4 sm:px-6">
    <div className="execution-heading">
      <h2 id="execution-settings-title">Slippage &amp; commissions</h2>
      <p className="text-ui-table text-muted">Costs apply to new replays and evaluations.</p>
      <details className="text-ui-table text-muted">
        <summary className="cursor-pointer font-medium text-active-bright">How orders fill</summary>
        <p className="mt-2 max-w-prose">Market and stop fills incur slippage per side. Fractional ticks affect P/L to the nearest cent. Chart prices use whole ticks. Limit orders fill at their price or better. Commission applies per contract on every fill.</p>
        <p className="mt-2 max-w-prose">Protection starts on the entry bar. Opening gaps fill first. If the order of touches is unknown, the stop wins and an uncertain target is deferred.</p>
      </details>
    </div>
    <div className="flex flex-wrap items-center justify-between gap-3 py-4">
      <div className="flex-[1_1_16rem]"><h3 className="text-ui-control font-semibold">Risk preview</h3>
        <p className="mt-1 max-w-prose text-ui-table text-muted">Estimate for one contract with a market entry and stop exit. Gaps, latency and stress can increase losses.</p>
      </div>
      <label className="flex items-center gap-2 text-ui-table text-muted">Preview stop (ticks)
        <input className="field-input w-24 text-right font-mono" type="number" min="1" step="1" value={stop} onChange={event => setStop(event.target.value)} />
      </label>
    </div>
    <form data-unsaved={dirty} onInvalid={event => {
      const details = event.target instanceof Element && event.target.closest('details')
      if (details) details.open = true
    }} aria-labelledby="execution-settings-title" onSubmit={event => { event.preventDefault(); save() }} className="flex flex-1 flex-col">
      {!parsed.success && <p role="alert">Invalid saved execution settings. Reset the model before saving.</p>}
      <details className="execution-model" open={storedModel !== undefined || !parsed.success}>
        <summary>
          <SlidersHorizontal size={16} aria-hidden="true" />
          <span className="font-medium">Execution model</span>
          <span className="text-ui-table text-muted">
            {model.latency === 'instant' ? 'Instant · next open' : model.latency === 'fixed' ? 'Fixed latency' : 'Seeded random latency'}
            {hasStress(model) && <> · <span>Custom</span></>}
          </span>
          <ChevronDown size={16} aria-hidden="true" />
        </summary>
        <ExecutionControls key={revision} model={model} locked={blind || sealed} change={patch => {
          if (patch === instantModel) resetControls(n => n + 1)
          setModelDraft(current => ({ ...(current ?? model), ...patch }))
          report('Unsaved changes')
        }} />
      </details>
      <div className="instrument-costs">
        <div className="instrument-head border-y border-line py-2 text-right text-ui-meta font-medium text-muted">
          <span className="text-left">Instrument</span><span>Slippage (ticks)</span><span>Commission / side</span><span>Est. net risk</span><span className="sr-only">Reset</span>
        </div>
        {symbols.map(symbol => <Instrument key={symbol.symbol} symbol={symbol} costs={costs(symbol)} stop={Number(stop)}
          update={(name, value) => update(symbol.symbol, { [name]: value })}
          reset={() => update(symbol.symbol, { spreadTicks: symbol.defaultSlippageTicks, commissionPerSide: symbol.commissionPerSide })} />)}
      </div>
      {!symbols.length && <p role="status" className="py-6 text-ui-body text-muted">No instrument metadata available. Check your data source.</p>}
      <footer className="execution-footer sticky bottom-0 mt-auto flex flex-wrap items-center justify-end gap-2 border-t border-line bg-surface-1 py-3">
        <span ref={saveStatus} tabIndex={-1} role="status" className="mr-auto text-ui-table text-muted">{message}</span>
        {dirty && <button type="button" className="secondary-button" onClick={() => {
          setDraft({})
          setModelDraft(null)
          resetControls(n => n + 1)
          report('Changes discarded')
          saveStatus.current?.focus({ preventScroll: true })
        }}>Discard</button>}
        <button type="submit" disabled={!dirty || !symbols.length} className="primary-button gap-2"><Save size={15} />Save costs</button>
      </footer>
    </form>
  </div>
}
