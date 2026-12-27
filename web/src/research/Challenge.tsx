import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactElement } from 'react'
import { CalendarClock, Dices, ShieldCheck } from 'lucide-react'
import { z } from 'zod'
import { fetchApi, fetchSymbols, sessionSchema, tradeSchema } from '../api/client'
import type { ReplaySession, SymbolMeta, Timeframe } from '../api/types'
import type { OrderSide } from '../fill-engine/types'
import { sessionDateValue } from '../replay/session-date'
import { useReplaySelector } from '../replay/use-replay'
import { replayEngine } from '../replay/replay-engine'
import { useEvalStore } from '../store/eval-store'
import { finishChallengeDay, installChallenge, percentCents } from './challenge-guard'
import { measure, type Row } from './metrics'
import type { Catalog } from './records'
import { cash, EvidenceTable } from './ResearchTables'
import './research.css'
import './practice.css'

const modes = {
  random: 'Random days', month: 'Consecutive month', prop: 'Prop firm', rules: 'Rules only',
  high: 'High volatility', low: 'Low volatility', news: 'News days',
}
const labels = {
  random: 'Uniform draw without replacement from eligible weekdays.',
  month: 'Draw one whole calendar month with at least 15 covered sessions. Play in date order, without skipping viewed days.',
  prop: 'Fixed $50,000 account reference. Maximum 3 trades, $250 risk and $750 daily loss. Target +$3,000 with no $2,000 drawdown breach in draw order.',
  rules: 'Practice discipline. Score sessions inside the daily limits, not profit. No P/L report.',
  high: 'Practice only. Upper third by realized high–low range during the selected window. Selection uses future prices.',
  low: 'Practice only. Lower third by realized high–low range during the selected window. Selection uses future prices.',
  news: 'Practice only. A high-impact US release scheduled for the New York date, known before the opening bar.',
}
const modeSchema = z.enum(['random', 'month', 'high', 'low', 'news', 'prop', 'rules'])
type Mode = keyof typeof modes
const practice = (mode: Mode) => ['high', 'low', 'news', 'rules'].includes(mode)
const positive = z.number().int().positive()
const challenge = z.object({
  id: z.string().min(1), completed: z.number().int().nonnegative(), seed: positive.optional(), contaminated: z.boolean(),
  rules: z.object({ name: z.string(), mode: modeSchema, symbol: z.string(), feed: z.enum(['1m','5s']), digest: z.string(),
    from: z.string(), to: z.string(), open: z.string(), close: z.string(), count: positive, maxTrades: positive,
    riskCents: positive, lossCents: positive, cost: z.object({ tickValueCents: positive,
      commissionPerSideCents: z.number().int().nonnegative(), slippageTicks: z.number().nonnegative() }) }),
})
const launchSchema = challenge.extend({ session: sessionSchema, revision: positive, end: positive, tradeCount: z.number().int().nonnegative() })
const results = z.array(z.object({ startTs: positive, trades: z.array(tradeSchema) }))
type Report = z.infer<typeof results>
type Draw = z.infer<typeof challenge>
type Run = z.infer<typeof launchSchema>
const endpoint = '/api/v1/challenges'
const lobby = '/research?challenge=1'
const zone = 'America/New_York'
const path = (id: string) => '/?challenge=' + encodeURIComponent(id)
const detail = (error: unknown) => error instanceof Error ? error.message : 'Challenge storage unavailable.'

function Rules({ draw }: { draw: Draw }) {
  const r = draw.rules
  return <><p>{modes[r.mode]} · {r.symbol} · {r.open}–{r.close} ET · {r.maxTrades} trades/day · {cash(r.riskCents)} risk · {cash(r.lossCents)} daily loss</p>
    <small>{r.from} to {r.to} · {r.feed} · {cash(r.cost.commissionPerSideCents)}/side · {r.cost.slippageTicks} ticks slippage</small>
    {draw.contaminated && <p className="lab-flag">Practice only: overlap with another replay after the draw.</p>}</>
}

function ReportBody({ draw, days }: { draw: Draw; days: Report }) {
  const r = draw.rules
  const [chosen, setChosen] = useState(0)
  const report = useMemo(() => {
    const rows: Row[] = []
    let compliant = 0, net = 0, peak = 0, drawdown = 0
    const records = days.map((d, i) => {
      let day = 0, breach = false
      for (const trade of d.trades) {
        day += trade.realizedCents
        net += trade.realizedCents
        peak = Math.max(peak, net)
        drawdown = Math.max(drawdown, peak - net)
        if (day <= -r.lossCents || trade.realizedCents < -r.riskCents) breach = true
        rows.push({ ...trade, phase: 'Discovery', title: r.name + ' · ' + (i+1), kind: 'replay' })
      }
      if (!breach && d.trades.length) compliant++
      return { day, breach, date: sessionDateValue(d.startTs, zone), trades: d.trades }
    })
    return { records, compliant, net, drawdown, stats: r.mode === 'rules' ? null : measure(rows) }
  }, [days, r])
  const active = report.records[chosen]
  const traded = report.records.filter(d => d.trades.length > 0).length
  return <><p>{report.compliant}/{traded} traded days within realized loss limits · {days.length-traded} no-trade days. Gaps may exceed stop budgets.</p>
    {r.mode === 'prop' && <p className="lab-flag">Prop result: {report.drawdown >= 200000 || report.compliant !== traded ? 'Limit breached' : report.net >= 300000 ? 'Passed' : 'Target missed'} · closed equity in draw order</p>}
    {report.stats && <EvidenceTable samples={[[practice(r.mode) || draw.contaminated ? 'Practice · draw order' : 'Blind · draw order', report.stats]]} />}
    <div className="lab-row"><label>Session<select value={chosen} onChange={e => setChosen(Number(e.target.value))}>
      {report.records.map((day, i) => <option key={day.date} value={i}>{i+1} · {day.date} · {day.trades.length} trades{day.breach ? ' · breach' : ''}</option>)}
    </select></label>{r.mode !== 'rules' && <strong className="font-mono text-ui-title">{active.day > 0 ? '+' : ''}{cash(active.day)}</strong>}</div>
    {!active.trades.length ? <p>No fills this session.</p> : <div className="lab-table" tabIndex={0}><table aria-label="Challenge trades" className="[&_td:nth-child(3)]:text-right [&_td:nth-child(4)]:text-right [&_td:nth-child(6)]:text-right [&_th:nth-child(3)]:text-right [&_th:nth-child(4)]:text-right [&_th:nth-child(6)]:text-right">
      <thead><tr><th>Entry · ET</th><th>Side</th><th>Qty</th><th>Stop risk + costs</th><th>Exit</th>{r.mode !== 'rules' && <th>Net</th>}</tr></thead>
      <tbody>{active.trades.map(t => <tr key={t.id}><td className="font-mono">{new Date(t.entryTs*1000).toLocaleTimeString('en-US',{timeZone:zone})}</td><td>{t.side}</td><td className="font-mono">{t.qty}</td>
        <td className="font-mono">{cash((t.initialRiskCents ?? 0)+t.feesCents+(t.stopSlippageCents ?? 0))}</td><td>{t.exitReason}</td>{r.mode !== 'rules' && <td className="font-mono">{t.realizedCents > 0 ? '+' : ''}{cash(t.realizedCents)}</td>}</tr>)}</tbody>
    </table></div>}
  </>
}

function Completed({ draw }: { draw: Draw }) {
  const [days, setDays] = useState<Report>()
  const [error, setError] = useState('')
  async function open() {
    setError('')
    try {
      const response = await fetchApi(endpoint + '/' + encodeURIComponent(draw.id) + '/results', { signal: AbortSignal.timeout(20000) })
      const data = results.parse(await response.json())
      if (data.length !== draw.rules.count) throw new Error('Incomplete challenge report.')
      setDays(data)
    } catch (e) { setError(detail(e)) }
  }
  return <details className="px-4 py-1 open:bg-surface-0" onToggle={e => { if (e.currentTarget.open && !days) void open() }}>
    <summary className="w-full! py-3!">
      <strong className="font-semibold">{draw.rules.name}</strong> · {draw.completed} days · {modes[draw.rules.mode]}
      <span className="ml-2 text-ui-table text-muted">{draw.rules.symbol}</span>
    </summary>
    <Rules draw={draw} /><p className="text-ui-meta">PCG seed <span className="font-mono">{draw.seed}</span> · {draw.rules.digest}</p>
    {error ? <p role="alert">{error} <button onClick={open}>Retry</button></p> : days ? <ReportBody draw={draw} days={days} /> : <p role="status">Reading journal…</p>}
  </details>
}

interface WizardProps { symbols: SymbolMeta[]; preferred: string; created: () => void }
function Wizard({ symbols, preferred, created }: WizardProps) {
  const [mode, setMode] = useState<Mode>('random')
  const [code, setCode] = useState(preferred)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [review, setReview] = useState(false)
  const symbol = symbols.find(s => s.symbol === code) ?? symbols[0]
  const range = symbol.ranges['5s'] ?? symbol.ranges['1m']!
  const from = sessionDateValue(range.from, zone), to = sessionDateValue(range.to, zone)
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!review) { setReview(true); return }
    const fields = new FormData(event.currentTarget)
    const number = (key: string) => Number(fields.get(key))
    const rules = { mode, symbol: symbol.symbol, name: fields.get('name'), from: fields.get('from'), to: fields.get('to'),
      open: fields.get('open'), close: fields.get('close'), count: mode === 'month' ? 1 : number('count'),
      maxTrades: number('trades'), riskCents: percentCents(number('risk')), lossCents: percentCents(number('loss')) }
    setBusy(true)
    setError('')
    try {
      await fetchApi(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(30000), body: JSON.stringify(rules) })
      created()
    } catch (e) { setError(detail(e)); setReview(false); setBusy(false) }
  }
  return <form onSubmit={submit}><fieldset className="practice-layout" disabled={busy} onChange={() => setReview(false)}>
    <div className="practice-sheet">
      <div className={mode === 'month' ? 'lab-grid practice-trio' : 'lab-grid'}>
        <label>Challenge name<input name="name" required maxLength={60} defaultValue="Blind replay" /></label>
        <label>Draw<select value={mode} onChange={e => setMode(modeSchema.parse(e.target.value))}>
          {Object.entries(modes).map(([key,label]) => <option key={key} value={key}>{label}</option>)}
        </select></label>
        <label>Symbol<select value={symbol.symbol} onChange={e => setCode(e.target.value)}>
          {symbols.map(s => <option key={s.symbol}>{s.symbol}</option>)}
        </select></label>
        {mode !== 'month' && <label>Sessions<input type="number" name="count" required defaultValue={10} min={1} max={250} /></label>}
      </div>
      <p className="draw-description">{practice(mode) ? 'Practice · ' : ''}{labels[mode]}</p>
      <h3><CalendarClock size={17} aria-hidden />Session window</h3>
      <div key={symbol.symbol} className="lab-grid">
        <label>From<input name="from" type="date" min={from} max={to} defaultValue={from} required /></label>
        <label>Through<input name="to" type="date" min={from} max={to} defaultValue={to} required /></label>
        <label>Open · ET<input type="time" name="open" defaultValue="09:30" required /></label>
        <label>Close · ET<input type="time" name="close" defaultValue="11:30" required /></label>
      </div>
      <h3><ShieldCheck size={17} aria-hidden />Risk limits</h3>
      <div className="lab-grid practice-trio">
        <label>Risk per trade · %<input name="risk" type="number" step="0.01" min="0.01" max={mode === 'prop' ? 0.5 : 100} defaultValue="0.5" required /></label>
        <label>Daily loss · %<input name="loss" type="number" step="0.01" min="0.01" max={mode === 'prop' ? 1.5 : 100} defaultValue="1.5" required /></label>
        <label>Max trades/day<input name="trades" type="number" min={1} max={mode === 'prop' ? 3 : 50} defaultValue={3} required /></label>
      </div>
    </div>
    <aside className="practice-sheet practice-notes">
      <h3>Challenge rules</h3>
      <p>Limits use a fixed $50,000 reference (0.50% = {cash(percentCents(0.5))}, 1.50% = {cash(percentCents(1.5))}) and include commissions and stop slippage. One protected entry at a time. The last bar opens flat or liquidates at market. No overnight risk.</p>
      <p>Weekdays with every minute covered, excluding recorded replay and evaluation spans, including archived replays. No replacement, redraw or rewind. Dates, seed and aggregate results stay sealed until all sessions finish.</p>
      {review && <p role="status" className="lab-flag">Review the values above. Locking commits every day in the draw. You can pause, but cannot abandon a difficult session.</p>}
      {error && <p role="alert">{error}</p>}
      <button className="primary-button">{busy ? 'Locking…' : review ? 'Lock draw' : 'Review limits'}</button>
    </aside>
  </fieldset></form>
}

interface ChallengeProps { catalog: Catalog }
export function Challenge({ catalog }: ChallengeProps): ReactElement {
  const [draws, setDraws] = useState<Draw[]>()
  const [symbols, setSymbols] = useState<SymbolMeta[]>([])
  const [error, setError] = useState('')
  const [version, setVersion] = useState(0)
  useEffect(() => {
    const abort = new AbortController()
    Promise.all([fetchApi(endpoint, { signal: abort.signal }).then(async r => z.array(challenge).parse(await r.json())), fetchSymbols()])
      .then(([items, meta]) => {
        if (abort.signal.aborted) return
        setSymbols(meta.filter(s => s.currency === 'USD' && (s.ranges['5s'] || s.ranges['1m']) && s.pointValue*s.tickSize*100 >= 0.5))
        setDraws(items)
      }).catch(e => { if (!abort.signal.aborted) setError(detail(e)) })
    return () => abort.abort()
  }, [version, catalog])
  const refresh = () => { setError(''); setDraws(undefined); setVersion(v => v+1) }
  if (error) return <p role="alert">{error} <button onClick={refresh}>Refresh</button></p>
  if (!draws) return <p role="status">Opening challenges…</p>
  const active = draws.find(d => d.completed < d.rules.count)
  const done = draws.filter(d => d !== active)
  return <div className="practice-page">
    <section>
      <div className="lab-row lab-heading">
        <h2><Dices size={21} aria-hidden />{active ? active.rules.name : 'Blind randomized backtest'}</h2>
        <a href="/start" className="ml-auto">All practice modes</a>
      </div>
      {active ? <>
        <div className="lab-row border-y border-line bg-surface-1 p-4">
          <div className="mr-auto min-w-0">
            <strong className="block text-ui-title font-semibold">{active.completed} / {active.rules.count} days complete</strong>
            <progress className="mt-2 block h-2 w-72 max-w-full" aria-label="Completed days" value={active.completed} max={active.rules.count} />
          </div>
          <a href={path(active.id)} className="primary-button bg-active! text-on-active! hover:bg-(--ui-pressed)!">Continue day {active.completed+1}</a>
        </div>
        <Rules draw={active} />
        <p>{labels[active.rules.mode]}</p>
        <p className="lab-flag">Dates and results are sealed. A paused session resumes from its latest saved checkpoint.</p>
      </> : symbols.length
        ? <Wizard symbols={symbols} preferred={catalog.sessions[0]?.symbol ?? 'NQ'} created={refresh} />
        : <p className="lab-empty">No supported USD feeds are installed. Add a 1m or 5s USD feed, then refresh.</p>}
    </section>
    <div className="draw-history">
      {['Blind draws', 'Practice only'].map((heading, i) => {
        const records = done.filter(d => (practice(d.rules.mode) || d.contaminated) === !!i)
        return <section key={heading} aria-label={heading}>
          <div className="lab-row">
            <h2>{heading}</h2>
            <span className="font-mono text-ui-body text-muted">{records.length}</span>
            {records.length > 0 && <span className="rounded-control bg-surface-3 px-2 py-1 text-ui-meta font-medium text-muted">Read-only</span>}
          </div>
          {records.length ? <div className="mt-3 divide-y divide-line border-y border-line bg-surface-1">
            {records.map(d => <Completed key={d.id} draw={d} />)}
          </div> : <p>No completed challenges.</p>}
        </section>
      })}
    </div>
  </div>
}

async function launch(): Promise<Run> {
  const id = new URLSearchParams(location.search).get('challenge')
  if (!id || !/^[a-f0-9-]{36}$/.test(id)) throw new Error('Choose an active challenge in Strategy Lab.')
  if (useEvalStore.getState().phase === 'running') throw new Error('Pause the evaluation before continuing.')
  const response = await fetchApi(endpoint + '/' + id + '/launch', { method: 'POST', signal: AbortSignal.timeout(20000) })
  const day = launchSchema.parse(await response.json())
  const session: ReplaySession = { ...day.session, tf: '1m', tradeCount: day.tradeCount }
  const meta = replayEngine.getSnapshot().symbols.find(s => s.symbol === day.rules.symbol)
  if (!meta || (meta.ranges['5s'] ? '5s' : '1m') !== day.rules.feed) throw new Error('Restore the original feed before continuing.')
  installChallenge({ ...day, session })
  await replayEngine.resumeSession(session)
  const snapshot = replayEngine.getSnapshot()
  if (snapshot.sessionId !== session.id || snapshot.cursorTs !== session.cursorTs || snapshot.fill?.trades.length !== day.tradeCount) {
    throw new Error('Could not restore the saved session. Reload the challenge to retry.')
  }
  return day
}

function Trading({ disabled }: { disabled: boolean }) {
  const { qty, position, entry, timeframe } = useReplaySelector(s => ({ qty: s.qty, position: s.fill?.position?.qty,
    entry: s.fill?.orders.find(o => o.role === 'entry')?.id, timeframe: s.timeframe }))
  const [type, setType] = useState('market')
  function ticket(side: OrderSide) {
    replayEngine.pause()
    if (type === 'limit' || type === 'stop') replayEngine.placePendingAtLast(side, type)
    else replayEngine.placeMarket(side)
  }
  return <fieldset aria-label="Challenge orders" className="flex min-w-0 flex-wrap items-center gap-2 border-line md:border-l md:pl-4" disabled={disabled}>
    <select className="field-input" aria-label="Chart timeframe" value={timeframe} onChange={e => void replayEngine.setTimeframe(e.target.value as Timeframe)}>
      {['1m','3m','5m','15m','30m','1h'].map(tf => <option key={tf}>{tf}</option>)}
    </select>
    {position ? <><span>{position > 0 ? 'Long' : 'Short'} × {Math.abs(position)}</span><button className="secondary-button" disabled={!!entry} onClick={() => replayEngine.flatten()}>Flatten</button></>
      : !entry && <><input aria-label="Contracts" type="number" className="field-input w-20 font-mono" min={1} max={1000} value={qty} onChange={e => replayEngine.setQty(Number(e.target.value))} />
        <select className="field-input" aria-label="Order type" value={type} onChange={e => setType(e.target.value)}><option value="market">Market</option><option value="limit">Limit</option><option value="stop">Stop</option></select>
        <button className="secondary-button border-profit/40 bg-profit/10 text-profit-bright" onClick={() => ticket('buy')}>Buy</button>
        <button className="secondary-button border-loss/40 bg-loss/10 text-loss-bright" onClick={() => ticket('sell')}>Sell</button></>}
    {entry && <button className="secondary-button" onClick={() => replayEngine.cancelOrder(entry)}>Cancel {position ? 'flatten' : 'entry'}</button>}
  </fieldset>
}

export function ChallengeBar(): ReactElement {
  const [day, setDay] = useState<Run>()
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const started = useRef(false)
  const { status, cursor, count, rejected, notice } = useReplaySelector(s => ({ status: s.status, cursor: s.cursorTs,
    count: s.fill?.trades.length ?? 0, rejected: s.fill?.rejectedOrders, notice: s.error }))
  useEffect(() => {
    if (started.current || status !== 'ready') return
    started.current = true
    launch().then(setDay, e => setError(detail(e)))
  }, [status])
  const ended = !!day && cursor === day.end
  useEffect(() => { if (ended) replayEngine.pause() }, [ended])
  async function leave(finish: boolean) {
    if (!day || saving) return
    setSaving(true)
    setError('')
    try {
      if (!await replayEngine.flushReplayCheckpoint()) throw new Error('Checkpoint failed. Retry or reopen the saved day.')
      if (finish) await finishChallengeDay()
      location.assign(finish && day.completed+1 < day.rules.count ? path(day.id) : lobby)
    } catch (e) { setError(detail(e)); setSaving(false) }
  }
  if (!day) return (
    <div className="fixed inset-0 z-50 grid place-content-center gap-4 bg-surface-0 p-6 text-ui-body text-ink">
      <p role={error || status === 'error' ? 'alert' : 'status'}>
        {error || (status === 'error' ? 'Replay unavailable.' : 'Opening your locked session…')}
      </p>
      <a className="secondary-button" href={lobby}>Back to challenges</a>
    </div>
  )
  const r = day.rules
  return (
    <section className="flex min-h-(--ui-toolbar) shrink-0 flex-wrap items-center gap-x-4 gap-y-2 border-b border-line bg-surface-1 px-3 py-2 text-ui-table text-ink" aria-label="Blind challenge">
      <div className="flex items-center gap-2">
        <span className="shrink-0 rounded-control bg-caution/10 px-2 py-1 text-ui-meta font-semibold text-caution-bright">Challenge</span>
        <div>
          <strong className="block text-ui-control font-semibold">{r.symbol} · Day {day.completed+1}/{r.count}</strong>
          <span className="text-ui-meta text-muted">{r.open}–{r.close} ET · {count}/{r.maxTrades} closed</span>
        </div>
      </div>
      <Trading disabled={ended || saving} />
      <div className="grid grid-cols-[auto_auto] gap-x-2 text-ui-meta text-muted">
        <span>With stop</span><span className="text-right font-mono text-ink">{cash(r.riskCents)}</span>
        <span>Daily loss</span><span className="text-right font-mono text-ink">{cash(r.lossCents)}</span>
      </div>
      <div className="ml-auto flex flex-wrap items-center gap-2">
        {ended && <span className="rounded-control bg-surface-3 px-2 py-1 text-ui-meta font-medium text-muted">Read-only</span>}
        <button className="secondary-button" disabled={saving} onClick={() => void leave(false)}>Save &amp; pause</button>
        {ended && <button className="primary-button" disabled={saving} onClick={() => void leave(true)}>{day.completed+1 === r.count ? 'Finish & reveal' : 'Finish & continue'}</button>}
      </div>
      {saving && <span role="status" className="text-ui-table text-muted">Saving checkpoint…</span>}
      {!!rejected && <span className="text-ui-table text-caution-bright">{rejected} entries cancelled at execution</span>}
      {(error || notice) && <span role="alert" className="basis-full text-ui-body text-loss-bright">{error || (notice?.startsWith('Challenge:') ? notice : 'Replay notice. Check the ticket, protection and connection.')}</span>}
    </section>
  )
}
