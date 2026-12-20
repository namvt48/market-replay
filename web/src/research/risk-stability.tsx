import { useEffect, useMemo, useState, type ReactElement } from 'react'
import { matchesCondition } from './discovery-core'
import { journalRows, measure, type Row, type WindowStats } from './metrics'
import { cash, keyOf } from './ResearchTables'
import { phases, loadBatches, type Catalog, type Experiment } from './records'
import { contextsFor, type LabProps } from './workbench'
import { dateOf, Evidence, riskR, type Group, type Journal } from './risk-evidence'
import { changePoint, monitor } from './risk-inference'
import { dayOf, defaultSeed } from './risk-paths'

const widths = [20, 50, 100]
interface Windows extends Journal { width: number }
function Rolling({ rows, inspect, width }: Windows): ReactElement {
  const [page, setPage] = useState(0)
  const last = Math.max(0, Math.floor((rows.length - width) / 12)), current = Math.min(page, last)
  const groups = useMemo(() => {
    const result: Group[] = []
    const end = rows.length - 12 * current
    for (let i = end; i >= width && i > end - 12; i--) {
      result.push(['#' + i + ' · ' + dateOf(rows[i - 1]), rows.slice(i - width, i)])
    }
    return result
  }, [rows, current, width])
  if (!groups.length) return <p>Need {width} closed trades for this rolling window.</p>
  return <><div className="lab-row"><button disabled={current === last} onClick={() => setPage(current + 1)}>Older windows</button>
    <button disabled={!current} onClick={() => setPage(current - 1)}>Newer windows</button>
    <small>Last exit in each window · {rows.length - width + 1} overlapping windows</small></div>
    <Evidence groups={groups} inspect={inspect} /></>
}

function Recent({ rows, inspect, width }: Windows): ReactElement {
  const snapshot = useMemo(() => {
    try {
      const comparison = monitor(rows, width)
      if (!comparison) return null
      const { early, recent } = comparison
      return { comparison, base: measure(early), now: measure(recent) }
    } catch (error) { return String(error) }
  }, [rows, width])
  if (typeof snapshot === 'string') return <p role="alert">{snapshot}</p>
  if (!snapshot) return <p>Need a separate baseline before the last {width} trades. A UTC exit day is never split.</p>
  const { comparison: { early, recent, current, limit }, base, now } = snapshot
  const weak = base.rDays < 5 || now.rDays < 5 || base.eligible !== early.length || now.eligible !== recent.length
  const lower = base.mean !== null && now.mean !== null && now.mean < base.mean
  const flags = [lower && 'Lower recent mean R', limit !== null && current > limit && 'Current drawdown above simulated p95']
  const alerts = flags.filter(Boolean).join(' · ')
  return <><p className="lab-flag">{alerts || 'No deterioration flag from available comparisons'}.
    {' '}{weak && 'Limited dates or missing R. '}Investigate the trades; these checks cannot establish whether an edge persists.</p>
    <div className="lab-row"><strong>Baseline {riskR(base.mean)} → recent {riskR(now.mean)}</strong>
      <span>Current DD {cash(current)} · simulated p95 max DD {cash(limit)}</span></div>
    <p>Last {width} exits extended to the start of that UTC day. DD resets at the split. Reference: 2,000 day bootstraps
      from earlier trades over {now.days} active dates, seed {defaultSeed}. Requires two baseline days.</p>
    <Evidence groups={[["Earlier", early], ["Recent", recent]]} stats={[["Earlier", base], ["Recent", now]]} inspect={inspect} /></>
}

function Breaks({ rows, inspect }: Journal): ReactElement {
  const evidence = useMemo(() => {
    const point = changePoint(rows)
    if (!point) return null
    const index = rows.findIndex(row => dayOf(row) >= point.day)
    const groups: Group[] = [['Before', rows.slice(0, index)], ['From split', rows.slice(index)]]
    return { ...point, date: dateOf(rows[index]), groups }
  }, [rows])
  if (!evidence) return <p>No measurable split. Need at least ten distinct R days and a change in cumulative excess R.</p>
  return <><p className="lab-flag">Largest shift candidate: {evidence.date} · max |CUSUM| {riskR(evidence.score)} ·
    permutation p = {evidence.p.toFixed(3)} across {evidence.candidates} possible splits.</p>
    <p>Cumulative excess over the sample mean, five R days minimum per side. Each of 999 day shuffles repeats the full search
      (seed {defaultSeed}). Assumes exchangeable days. Serial dependence, repeated filters or overlapping samples can mislead.
      Post-selection intervals below are descriptive only.</p>
    <Evidence groups={evidence.groups} inspect={inspect} /></>
}

function Calendar({ rows, contexts, inspect }: LabProps): ReactElement {
  const [unit, setUnit] = useState('Month')
  const groups = useMemo(() => {
    const bins = new Map<string, Row[]>()
    for (const row of rows) {
      const date = dateOf(row), year = date.slice(0, 4)
      const label = unit === 'Volatility' ? contexts.get(keyOf(row))?.labels.volatility || 'Unavailable'
        : unit === 'Month' ? date.slice(0, 7) : unit === 'Quarter' ? year + ' Q' + Math.ceil(Number(date.slice(5, 7)) / 3) : year
      const bin = bins.get(label)
      if (bin) bin.push(row)
      else bins.set(label, [row])
    }
    return [...bins].reverse()
  }, [rows, unit, contexts])
  return <section><div className="lab-row"><h2>Performance by period and regime</h2>
    <label>Group by<select value={unit} onChange={e => setUnit(e.target.value)}>
      {['Month', 'Quarter', 'Year', 'Volatility'].map(value => <option key={value}>{value}</option>)}
    </select></label></div><p>{unit === 'Volatility' ? 'Entry context; no inference from future prices.' : 'UTC exit dates. Boundary periods may be incomplete.'}</p>
    <Evidence groups={groups} inspect={inspect} /></section>
}

async function comparePhases(catalog: Catalog, study: Experiment, signal: AbortSignal) {
  const revealed = catalog.records.some(r => r.type === 'reveal' && r.experimentId === study.id)
  const pins = catalog.assignments.filter(a => a.experimentId === study.id && (a.phase !== 'Holdout' || revealed))
  const links = new Map(pins.map(pin => [pin.sessionId, pin]))
  if (links.size !== pins.length) throw new Error('Duplicate session assignments. Resolve them before comparing phases.')
  const sessions = catalog.sessions.filter(s => links.has(s.id) && !s.sealed)
  const batches = await loadBatches(sessions, pins, signal)
  signal.throwIfAborted()
  const groups: Group[] = [], notes: string[] = []
  let previous = -1
  for (const phase of phases) {
    if (phase === 'Holdout' && !revealed) continue
    const source = batches.filter(b => links.get(b.session.id)?.phase === phase)
    if (source.length !== pins.filter(p => p.phase === phase).length) {
      notes.push(phase + ': missing or sealed sessions; omitted.')
      continue
    }
    if (!source.length) continue
    const cursors = new Map(source.map(b => [b.session.id, b.session.cursorTs]))
    const plans = catalog.plans.filter(p => p.cursorTs <= (cursors.get(p.sessionId) ?? -1))
    const rows = journalRows(source, plans, phase, false)
    const condition = study.condition
    const points = condition ? await contextsFor(rows, signal) : undefined
    signal.throwIfAborted()
    const cohort = condition ? rows.filter(r => matchesCondition(r, points?.get(keyOf(r)), condition)) : rows
    groups.push([phase, cohort])
    if (source.some(b => b.changed || b.rewound.length || b.session.rewound || b.session.status !== 'stopped')) {
      notes.push(phase + ': open session, rewind or source drift.')
    }
    for (const { session } of source.sort((a, b) => a.session.startTs - b.session.startTs)) {
      if (Math.floor(session.startTs / 86400) <= previous) notes.push(phase + ': overlapping or out-of-order sessions.')
      previous = Math.max(previous, Math.floor(session.cursorTs / 86400))
    }
  }
  return { groups, notes: [...new Set(notes)] }
}

function PhasePanel({ catalog, study, inspect }: LabProps): ReactElement {
  const [request, setRequest] = useState(0)
  const [report, setReport] = useState<Awaited<ReturnType<typeof comparePhases>> | string>()
  useEffect(() => {
    if (!study || !request) return
    const controller = new AbortController()
    void comparePhases(catalog, study, controller.signal).then(result => {
      if (!controller.signal.aborted) setReport(result)
    }, error => { if (!controller.signal.aborted) setReport(String(error)) })
    return () => controller.abort()
  }, [catalog, study, request])
  if (!study) return <p>Open a strategy version in Experiments to compare phases.</p>
  const pending = request > 0 && !report
  return <section><div className="lab-row"><h2>Same-version cohorts</h2>
    <button disabled={pending} onClick={() => { setReport(undefined); setRequest(r => r + 1) }}>Compare phases</button></div>
    <p>Active ledger with locked conditions, without ad hoc filters or extra stress. Sealed holdouts are not fetched.
      Comparisons are exploratory, not a validation decision.</p>
    {pending && <p role="status">Loading phase cohorts…</p>}
    {typeof report === 'string' ? <p role="alert">{report}</p> : report && <>
      {report.notes.map(note => <p key={note} className="lab-flag">{note}</p>)}
      {report.groups.length < 2 && <p>Need at least two available phases for a comparison.</p>}
      <Evidence groups={report.groups} inspect={inspect} /></>}
  </section>
}

export function Stability(props: LabProps): ReactElement {
  const { rows, inspect } = props
  const [width, setWidth] = useState(50)
  const latest = useMemo(() => widths.filter(w => w <= rows.length).map((w): [string, WindowStats] => [
    'Last ' + w, measure(rows.slice(-w))]), [rows])
  if (rows.some(r => r.rewoundAt)) return <p>Switch to the active ledger to track performance over time.</p>
  return <>{rows.length ? <><section><div className="lab-row"><h2>Baseline vs recent</h2>
    {widths.map(w => <button key={w} aria-pressed={width === w} onClick={() => setWidth(w)}>{w} trades</button>)}</div>
    <p>Selected closes at recorded costs. Extra filter stress is not applied.</p>
    <Recent rows={rows} inspect={inspect} width={width} /></section>
    <section><h2>Rolling performance</h2>
      {!!latest.length && <Evidence groups={latest.map(([name, stats]) => [name, rows.slice(-stats.count)])} stats={latest} inspect={inspect} />}
      <Rolling key={width} rows={rows} inspect={inspect} width={width} /></section>
    <section><h2>Change-point evidence</h2><Breaks rows={rows} inspect={inspect} /></section>
    <Calendar {...props} /></> : <p>No closed trades in this selection.</p>}
    <PhasePanel key={props.study?.id} {...props} /></>
}
