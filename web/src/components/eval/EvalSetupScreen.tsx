import { navigate } from '../../workspace-route'
import { ArrowLeft, ArrowRight, BookOpen, Dices, ShieldCheck } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type ReactElement } from 'react'
import { fetchCalendar, fetchSymbols } from '../../api/client'
import type { CalendarEntry, SymbolMeta } from '../../api/types'
import {
  customConfig,
  evalConfigSchema,
  evalStatus,
  newRuntime,
  type EvalConfig,
} from '../../eval/rules'
import { SOURCE_NAME_MAX_LENGTH, normalizedSourceName } from '../../sources/source-name'
import { getEvalState, renameEvalAccount, useEvalStore } from '../../store/eval-store'
import { flushPreferenceSync } from '../../store/preference-sync'

const MONEY_STEP = 500

function terminalEvalConfig(config: EvalConfig): EvalConfig {
  return { ...config, phase: 'eval', verificationProfitTarget: 0, payout: undefined }
}

function formatMoney(value: number): string {
  return value.toLocaleString('en-US', { maximumFractionDigits: 0 })
}

function parseDateToEpoch(date: string): number {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date)
  if (!match) return Math.floor(Date.now() / 1000)
  return Math.floor(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])) / 1000)
}

function epochToDate(timestamp: number): string {
  return new Date(timestamp * 1000).toISOString().slice(0, 10)
}

interface NumberFieldProps {
  label: string
  value: number
  min: number
  max?: number
  step?: number
  hint?: string
  onChange: (value: number) => void
}

function NumberField({ label, value, min, max, step = MONEY_STEP, hint, onChange }: NumberFieldProps): ReactElement {
  return (
    <label className="field-label row-span-2 min-w-0 grid-rows-subgrid self-stretch lg:col-span-2">
      <span className="font-medium text-ui-table text-muted">
        {label}{hint ? <span className="font-normal"> {hint}</span> : null}
      </span>
      <input
        type="number"
        inputMode="numeric"
        value={value}
        min={min}
        max={max}
        step={step}
        onChange={(event) => {
          const next = event.currentTarget.valueAsNumber
          if (Number.isFinite(next)) onChange(next)
        }}
        className="field-input min-w-0 w-full font-mono text-ui-control tabular-nums"
      />
    </label>
  )
}

interface CheckOptionProps {
  checked: boolean
  label: string
  onChange: (checked: boolean) => void
}

function CheckOption({ checked, label, onChange }: CheckOptionProps): ReactElement {
  return (
    <label className="flex min-h-(--ui-button) cursor-pointer items-center gap-2 text-ui-control text-ink">
      <input type="checkbox" checked={checked} onChange={(event) => onChange(event.currentTarget.checked)} />
      <span>{label}</span>
    </label>
  )
}

interface PropFirmPreset {
  id: string
  label: string
  config: Partial<EvalConfig>
}

const PROP_FIRM_PRESETS: PropFirmPreset[] = [
  {
    id: 'topstep-50k',
    label: 'Topstep 50K Combine (EOD Trailing)',
    config: { accountSize: 50_000, profitTarget: 3_000, maxTotalLoss: 2_000, maxDailyLoss: 1_000, drawdownType: 'trailing', consistencyRulePct: 50, minTradingDays: 2 },
  },
  {
    id: 'topstep-150k',
    label: 'Topstep 150K Combine (EOD Trailing)',
    config: { accountSize: 150_000, profitTarget: 9_000, maxTotalLoss: 4_500, maxDailyLoss: 3_000, drawdownType: 'trailing', consistencyRulePct: 50, minTradingDays: 2 },
  },
  {
    id: 'apex-50k',
    label: 'Apex 50K Full (Trailing)',
    config: { accountSize: 50_000, profitTarget: 3_000, maxTotalLoss: 2_500, maxDailyLoss: 0, drawdownType: 'trailing', consistencyRulePct: 30, minTradingDays: 7 },
  },
  {
    id: 'mffu-50k',
    label: 'MFFU 50K Starter',
    config: { accountSize: 50_000, profitTarget: 3_000, maxTotalLoss: 2_500, maxDailyLoss: 1_200, drawdownType: 'trailing', consistencyRulePct: 40, minTradingDays: 1 },
  },
  {
    id: 'ftmo-100k',
    label: 'FTMO 100K Challenge (Static)',
    config: { accountSize: 100_000, profitTarget: 10_000, maxTotalLoss: 10_000, maxDailyLoss: 5_000, drawdownType: 'static', consistencyRulePct: 0, minTradingDays: 4 },
  },
]

function PracticeHub(): ReactElement {
  const destinations = [
    { name: 'Challenges', href: '/research?challenge=1', icon: Dices, mode: 'Blind draw', color: 'text-caution-bright',
      description: 'Trade a locked set of sessions. Dates and results stay hidden until the draw is complete.' },
    { name: 'Playbooks', href: '/research?playbooks=1', icon: BookOpen, mode: 'Setup library', color: 'text-active-bright',
      description: 'Define entry rules, save examples and compare versions of a setup.' },
    { name: 'Evaluation', href: '/start/eval', icon: ShieldCheck, mode: 'Simulator', color: 'text-evaluation',
      description: 'Choose a preset or set your own profit target, loss limits and trading rules.' },
  ]
  return (
    <main className="h-full min-h-0 overflow-y-auto bg-surface-0 text-ink">
      <div className="mx-auto w-full max-w-5xl px-4 py-5 sm:px-8 sm:py-10">
        <h1 className="text-ui-page font-semibold tracking-tight">Practice</h1>
        <nav aria-label="Practice" className="mt-5 divide-y divide-line rounded-panel border border-line bg-surface-1">
          {destinations.map(({ name, href, icon: Icon, mode, color, description }) => (
            <a key={href} href={href} aria-label={name}
              className="group grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 p-4 hover:bg-surface-2 focus-visible:bg-surface-2 md:grid-cols-[auto_12rem_minmax(0,1fr)_auto] md:gap-x-5 md:p-6">
              <Icon size={24} className={color} aria-hidden />
              <div>
                <h2 className="text-ui-section font-semibold group-hover:text-active-bright">{name}</h2>
                <span className={`text-ui-table font-medium ${color}`}>{mode}</span>
              </div>
              <p className="col-span-full max-w-prose text-ui-body leading-relaxed text-muted md:col-span-1">{description}</p>
              <ArrowRight aria-hidden size={18} className="col-start-3 row-start-1 text-muted group-hover:text-active-bright md:col-start-4" />
            </a>
          ))}
        </nav>
        <a href="/" className="mt-6 inline-flex min-h-(--ui-button) items-center gap-2 text-ui-control font-medium text-active-bright hover:underline">
          <ArrowLeft size={16} aria-hidden="true" /> Back to workspace
        </a>
      </div>
    </main>
  )
}

export function EvalSetupScreen(): ReactElement {
  // Escape returns to the workspace.
  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented && !document.querySelector('dialog[open], [role=dialog]')) {
        void navigate('/')
      }
    }
    window.addEventListener('keydown', handleKey)
    return () => window.removeEventListener('keydown', handleKey)
  }, [])

  return /^\/start\/?$/.test(window.location.pathname) ? <PracticeHub /> : <EvaluationSetup />
}

function EvaluationSetup(): ReactElement {
  const startEvaluation = useEvalStore((state) => state.startEvaluation)

  const [symbols, setSymbols] = useState<SymbolMeta[]>([])
  const [symbolsFailed, setSymbolsFailed] = useState(false)
  const [calendar, setCalendar] = useState<CalendarEntry[]>([])
  const [calendarFailed, setCalendarFailed] = useState(false)
  const [calendarLoaded, setCalendarLoaded] = useState(false)
  const [startDate, setStartDate] = useState('')
  const [accountName, setAccountName] = useState('')
  const [nameTouched, setNameTouched] = useState(false)
  const [config, setConfig] = useState<EvalConfig>(() => terminalEvalConfig(customConfig()))
  const [starting, setStarting] = useState(false)
  const startingRef = useRef(false)

  // The selected market provides the initial chart, calendar, and timezone
  // anchor. The account can still accumulate trades across symbols afterward.
  useEffect(() => {
    let cancelled = false
    fetchSymbols()
      .then((list) => {
        if (cancelled) return
        setSymbols(list)
        setSymbolsFailed(list.length === 0)
      })
      .catch(() => {
        if (cancelled) return
        setSymbolsFailed(true)
      })
    return () => { cancelled = true }
  }, [])

  useEffect(() => {
    const meta = symbols[0]
    if (!meta) return
    const range = meta?.ranges['1m']
    const now = Math.floor(Date.now() / 1000)
    const from = range?.from ?? now - 730 * 86400
    const to = range?.to ?? now
    let cancelled = false
    setCalendar([])
    setCalendarFailed(false)
    setCalendarLoaded(false)
    setStartDate('')
    fetchCalendar(meta.symbol, '1m', from, to)
      .then((entries) => {
        if (cancelled) return
        setCalendarLoaded(true)
        setCalendar(entries)
        const mid = entries[Math.floor(entries.length / 2)]
        if (mid) setStartDate(mid.date)
      })
      .catch(() => {
        if (cancelled) return
        setCalendarFailed(true)
      })
    return () => { cancelled = true }
  }, [symbols])

  const selectedMeta = symbols[0] ?? null
  const updateConfig = (changes: Partial<EvalConfig>): void => {
    setConfig((current) => ({ ...current, ...changes, firm: 'Custom' }))
  }

  const preview = useMemo(() => {
    const runtime = newRuntime(config)
    const status = evalStatus(config, runtime, {
      balance: config.accountSize,
      equity: config.accountSize,
      trades: [],
    })
    return { passAt: config.accountSize + config.profitTarget, floor: status.floor }
  }, [config])

  const validation = evalConfigSchema.safeParse(config)
  const normalizedAccountName = normalizedSourceName(accountName)
  const canStart = selectedMeta !== null && startDate !== '' && normalizedAccountName !== '' && validation.success
  const calendarBounds = useMemo(() => {
    const first = calendar[0]
    const last = calendar[calendar.length - 1]
    if (first && last) return { min: first.date, max: last.date }
    const range = selectedMeta?.ranges['1m']
    if (!range) return null
    return { min: epochToDate(range.from), max: epochToDate(range.to) }
  }, [calendar, selectedMeta])
  const validationMessage = validation.success
    ? null
    : config.accountSize <= 0
      ? 'Account size must be greater than 0.'
      : config.profitTarget <= 0
        ? 'Profit target must be greater than 0.'
        : config.maxTotalLoss <= 0
          ? 'Max total loss must be greater than 0.'
          : config.consistencyRulePct < 0 || config.consistencyRulePct > 100
            ? 'Consistency must be between 0 and 100%.'
            : 'Rule parameters contain an invalid value.'

  async function handleStart() {
    if (!canStart || startingRef.current) return
    startingRef.current = true
    setStarting(true)
    const entry = calendar.find((e) => e.date === startDate)
    const startTs = entry?.firstTs ?? parseDateToEpoch(startDate)
    if (!selectedMeta) return
    // The first available market only supplies the shared calendar/timezone
    // anchor. Evaluation ownership is workspace-wide, never symbol-owned.
    startEvaluation(config, null, startDate, startTs, selectedMeta.sessionTz || 'UTC')
    const accountId = getEvalState().accountId
    if (accountId) renameEvalAccount(accountId, normalizedAccountName)
    await flushPreferenceSync()
    window.location.assign('/')
  }

  const trailing = config.drawdownType === 'trailing'
  const consistencyEnabled = config.consistencyRulePct > 0

  return (
    <main className="h-full min-h-0 overflow-y-auto bg-surface-0 text-ink">
      <div className="mx-auto w-full max-w-[84rem] p-(--ui-gutter) md:px-8 md:py-6">
        <header className="mb-5 flex flex-wrap items-center gap-3">
          <button type="button" onClick={() => navigate('/')} className="tool-button" aria-label="Back to workspace" title="Back to workspace (Esc)">
            <ArrowLeft size={16} aria-hidden="true" />
          </button>
          <h1 className="text-ui-page font-semibold tracking-tight">New evaluation</h1>
          <a href="/start" className="ml-auto inline-flex min-h-(--ui-button) items-center text-ui-control font-medium text-active-bright hover:underline">All practice modes</a>
        </header>
        <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(18rem,28%)]">
          <div className="min-w-0 rounded-panel border border-line bg-surface-1 p-(--ui-gutter) md:p-5">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3 border-b border-line pb-4">
              <h2 className="text-ui-section font-semibold">Account rules</h2>
              <label className="flex min-w-0 flex-wrap items-center gap-2 text-ui-table text-muted max-sm:w-full">
                <span className="font-medium">Preset</span>
                <select
                  aria-label="Prop-firm preset"
                  defaultValue=""
                  onChange={(event) => {
                    const preset = PROP_FIRM_PRESETS.find((item) => item.id === event.currentTarget.value)
                    if (!preset) return
                    setConfig((current) => terminalEvalConfig({ ...current, ...preset.config, firm: 'Custom' }))
                    if (!accountName.trim()) setAccountName(preset.label.split(' (')[0])
                  }}
                  className="field-input min-w-0 max-w-full flex-[1_1_13rem]"
                >
                  <option value="">Custom configuration…</option>
                  {PROP_FIRM_PRESETS.map((preset) => (
                    <option key={preset.id} value={preset.id}>{preset.label}</option>
                  ))}
                </select>
              </label>
            </div>

            <section className="grid grid-cols-2 items-start gap-x-4 gap-y-3 lg:grid-cols-6" aria-label="Evaluation rules">
              <label className="field-label col-span-2 min-w-0 sm:col-span-1 lg:col-span-3">
                <span className="font-medium text-ui-table text-muted">Account name <span aria-hidden className="text-active-bright">*</span></span>
                <input
                  type="text"
                  value={accountName}
                  maxLength={SOURCE_NAME_MAX_LENGTH}
                  required
                  autoComplete="off"
                  placeholder="e.g. August NQ evaluation"
                  onChange={(event) => setAccountName(event.currentTarget.value)}
                  className="field-input min-w-0 w-full font-sans text-ui-control"
                  onBlur={() => setNameTouched(true)}
                  aria-invalid={nameTouched && !normalizedAccountName}
                  aria-describedby="evaluation-name-hint"
                  aria-label="Account name"
                />
                {nameTouched && !normalizedAccountName
                  ? <span id="evaluation-name-hint" role="alert" className="text-ui-meta text-loss-bright">Enter a name for this evaluation account.</span>
                  : <span id="evaluation-name-hint" className="text-ui-meta text-muted">Shown in your accounts and reports.</span>}
              </label>

              <label className="field-label col-span-2 min-w-0 sm:col-span-1 lg:col-span-3">
                <span className="font-medium text-ui-table text-muted">Start date</span>
                <input type="date" value={startDate} min={calendarBounds?.min || undefined} max={calendarBounds?.max || undefined} onChange={(event) => { if (event.currentTarget.value) setStartDate(event.currentTarget.value) }} className="field-input min-w-0 w-full text-ui-control" aria-label="Start date" />
                <span className="text-ui-meta text-muted">{!symbolsFailed && !calendarFailed && !calendarLoaded ? 'Loading calendar…' : calendarLoaded && !calendar.length ? 'No dates returned. Enter a start date.' : 'Locked once you begin.'}</span>
                {symbolsFailed ? <span role="alert" className="text-loss-bright">Markets are unavailable. Reload to try again.</span> : null}
                {calendarFailed ? <span role="alert" className="text-loss-bright">Calendar is unavailable. Reload to try again.</span> : null}
              </label>

              <h3 className="mt-1 border-t border-line pt-3 text-ui-title font-semibold col-span-2 lg:col-span-6">Limits <span className="text-ui-table font-normal text-muted">USD · consistency in %</span></h3>
              <NumberField label="Account size" value={config.accountSize} min={MONEY_STEP} onChange={(accountSize) => updateConfig({ accountSize })} />
              <NumberField label="Profit target" value={config.profitTarget} min={MONEY_STEP} onChange={(profitTarget) => updateConfig({ profitTarget })} />
              <NumberField label="Max daily loss" hint="(0 = none)" value={config.maxDailyLoss} min={0} onChange={(maxDailyLoss) => updateConfig({ maxDailyLoss })} />
              <NumberField label="Max total loss" value={config.maxTotalLoss} min={MONEY_STEP} onChange={(maxTotalLoss) => updateConfig({ maxTotalLoss })} />
              <NumberField label="Min trading days" hint="(0 = none)" value={config.minTradingDays} min={0} max={365} step={1} onChange={(minTradingDays) => updateConfig({ minTradingDays })} />
              <NumberField label="Consistency" hint="(0 = none)" value={config.consistencyRulePct} min={0} max={100} step={5} onChange={(consistencyRulePct) => updateConfig({ consistencyRulePct })} />
            </section>

            <section className="mt-5 border-t border-line pt-4" aria-labelledby="drawdown-heading">
              <h2 id="drawdown-heading" className="text-ui-title font-semibold text-ink">Drawdown type</h2>
              <div className="mt-2 flex flex-wrap items-center gap-x-5 gap-y-2">
                <div className="grid max-w-full grid-cols-2 gap-1 rounded-control bg-surface-0 p-1" role="group" aria-label="Drawdown type">
                  {(['static', 'trailing'] as const).map((type) => (
                    <button key={type} type="button" onClick={() => updateConfig({ drawdownType: type, ...(type === 'static' ? { trailingLocksAtStart: false, trailingEod: false } : {}) })} aria-pressed={config.drawdownType === type} className={`min-h-(--ui-button) rounded-control border px-2 py-1 text-ui-control font-medium sm:px-4 ${config.drawdownType === type ? 'border-active-bright bg-(--ui-selection) text-active-bright' : 'border-transparent text-muted hover:bg-surface-2 hover:text-ink'}`}>
                      {type === 'static' ? 'Static' : 'Trailing limit'}
                    </button>
                  ))}
                </div>
                {trailing ? (
                  <div className="flex flex-col gap-x-5 sm:flex-row sm:items-center">
                    <CheckOption checked={config.trailingLocksAtStart} label="Lock at starting balance" onChange={(trailingLocksAtStart) => updateConfig({ trailingLocksAtStart })} />
                    <CheckOption checked={config.trailingEod} label="EOD trailing" onChange={(trailingEod) => updateConfig({ trailingEod })} />
                  </div>
                ) : null}
                <CheckOption checked={consistencyEnabled} label="Consistency rule" onChange={(enabled) => updateConfig({ consistencyRulePct: enabled ? 40 : 0 })} />
              </div>
            </section>

          </div>
          <section className="min-w-0 rounded-panel border border-line bg-surface-1 p-(--ui-gutter) md:p-5 lg:sticky lg:top-6" aria-label="Evaluation summary">
            <h2 className="mb-4 flex items-center gap-2 text-ui-section font-semibold">
              <ShieldCheck size={18} className="shrink-0 text-evaluation" aria-hidden />Evaluation summary
            </h2>
            <dl className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,8rem),1fr))] gap-4 border-y border-line py-4 lg:grid-cols-1 [&_dd]:wrap-anywhere">
              <div>
                <dt className="text-ui-meta text-dim">Pass balance</dt>
                <dd className="mt-0.5 font-mono text-ui-section font-semibold tabular-nums text-profit-bright sm:text-ui-page">${formatMoney(preview.passAt)}</dd>
              </div>
              <div>
                <dt className="text-ui-meta text-dim">Loss floor · {trailing ? 'Trailing limit' : 'Static'}{config.trailingEod ? ' EOD' : ''}</dt>
                <dd className="mt-0.5 font-mono text-ui-title font-semibold tabular-nums text-loss-bright">${formatMoney(preview.floor)}</dd>
              </div>
              <div>
                <dt className="text-ui-meta text-dim">Daily stop</dt>
                <dd className="mt-0.5 font-mono text-ui-title font-semibold tabular-nums text-ink">{config.maxDailyLoss > 0 ? `$${formatMoney(config.maxDailyLoss)}` : 'None'}</dd>
              </div>
              <div>
                <dt className="text-ui-meta text-dim">Best day limit</dt>
                <dd className={`mt-0.5 font-mono text-ui-title font-semibold tabular-nums ${consistencyEnabled ? 'text-caution-bright' : 'text-muted'}`}>{consistencyEnabled ? `≤ ${config.consistencyRulePct}%` : 'None'}</dd>
              </div>
            </dl>
            <div className="mt-4 flex flex-col gap-3">
              <div className="min-h-5">
                {validationMessage ? <p role="alert" className="text-ui-body text-loss-bright">{validationMessage}</p> : <p className="text-ui-body text-muted">Start date <span className="font-mono text-ink">{startDate || '—'}</span></p>}
              </div>
              <button type="button" onClick={() => { void handleStart() }} disabled={!canStart || starting} className="primary-button w-full gap-2">
                {starting ? 'Starting evaluation…' : 'Start evaluation'} {!starting ? <ArrowRight size={14} aria-hidden="true" /> : null}
              </button>
            </div>
          </section>
        </div>
      </div>
    </main>
  )
}
