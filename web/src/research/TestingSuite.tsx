import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { useUiStore } from '../store/ui-store'
import { challengeRoute } from './challenge-guard'
import { defaultSeed } from './risk-paths'
import { families, historyColumns, titleOf } from './testing-history'
import { fileLimit, type TestingSource } from './testing-matrix'
import { TestingResults } from './testing-report'
import type { TestingRequest, TestingResponse } from './testing-worker'
import type { LabProps } from './workbench'

type Group = ReturnType<typeof families>[number]
type Scope = Pick<LabProps, 'catalog' | 'phase' | 'study'>
interface Run extends Scope {
  form: FormData
  group?: Group
}

async function getSource({ form, group, catalog }: Run, signal: AbortSignal): Promise<TestingSource> {
  if (group) {
    const selected = new Set(form.getAll('strategy'))
    const columns = await historyColumns(catalog, group.filter(s => selected.has(s.id)), signal)
    return { columns, shared: form.has('shared') }
  }
  const file = form.get('matrix'), pasted = String(form.get('csv') ?? '')
  if (file instanceof File && file.name) {
    if (file.size > fileLimit) throw new Error('Choose a CSV up to 4 MB.')
    if (pasted.trim()) throw new Error('Choose a file or paste CSV, not both.')
    return { csv: await file.text() }
  }
  if (!pasted.trim()) throw new Error('Choose a CSV file or paste a return matrix.')
  return { csv: pasted }
}

function settings(form: FormData) {
  const read = (key: string) => Number(form.get(key))
  return { seed: read('seed'), draws: read('draws'), block: read('block'), folds: read('folds'), embargo: read('embargo'),
    lookback: read('lookback'), alpha: read('alpha'), independent: form.get('independent') ? read('independent') : null }
}

function useRun(scope: Scope) {
  const [request, setRequest] = useState<Run>()
  const [result, setResult] = useState<{ request: Run; data: TestingResponse }>()
  const active = request?.catalog === scope.catalog && request.phase === scope.phase && request.study === scope.study ? request : undefined
  useEffect(() => {
    if (!active) return
    const controller = new AbortController()
    let worker: Worker | undefined
    const finish = (data: TestingResponse) => {
      worker?.terminate()
      if (!controller.signal.aborted) setResult({ request: active, data })
    }
    void getSource(active, controller.signal).then(source => {
      if (controller.signal.aborted) return
      worker = new Worker(new URL('./testing-worker.ts', import.meta.url), { type: 'module', name: 'multiple-testing' })
      worker.onmessage = ({ data }: MessageEvent<TestingResponse>) => finish(data)
      worker.onerror = event => finish({ error: event.message || 'Testing worker failed.' })
      worker.onmessageerror = () => finish({ error: 'Could not read testing results.' })
      worker.postMessage({ source, settings: settings(active.form) } satisfies TestingRequest)
    }).catch(error => finish({ error: String(error) }))
    return () => { controller.abort(); worker?.terminate() }
  }, [active])
  const data = active && result?.request === active ? result.data : undefined
  return { data, pending: !!active && !data, run: (next?: Run) => { setResult(undefined); setRequest(next) } }
}

function Settings() {
  return <div className="lab-grid">
    <label>Bootstrap draws<input type="number" required name="draws" min={499} max={20000} defaultValue={1999} /></label>
    <label>Mean block length<input type="number" required name="block" min={1} max={2000} defaultValue={5} /></label>
    <label>Seed<input type="number" required name="seed" min={0} max={4294967295} defaultValue={defaultSeed} /></label>
    <label>Significance α<input type="number" required name="alpha" min={0.001} max={0.25} step={0.001} defaultValue={0.05} /></label>
    <label>Folds · even<input type="number" required name="folds" min={4} step={2} max={12} defaultValue={8} /></label>
    <label>Embargo · observations<input type="number" required name="embargo" min={0} max={9999} defaultValue={1} /></label>
    <label>Lookback · observations<input type="number" required name="lookback" min={0} max={9999} defaultValue={0} /></label>
    <label>Independent trials · optional<input type="number" name="independent" min={2} max={64} /></label>
  </div>
}

function Matrix() {
  return <>
    <p>Header: <code>date,start,benchmark,Fast,Slow</code>. Use 2–64 named configurations and decimal net returns (0.01 = 1%).
      Benchmark is required; use zero for cash. Dates must be distinct, ascending UTC YYYY-MM-DD. Optional start is the earliest information date for that row, inclusive; omit the column for same-day observations.</p>
    <p>Only complete, unquoted CSV. Include every observed date for the family. Do not impute missing outcomes, mix scales or use protected data. No upload to the server.</p>
    <div className="lab-grid"><label>CSV file · up to 4 MB<input type="file" name="matrix" accept=".csv,text/csv" /></label>
      <label className="wide">Or paste CSV<textarea name="csv" rows={5} spellCheck={false} maxLength={fileLimit} /></label></div>
  </>
}

function label(group: Group, i: number) {
  const source = group[0], pin = source.pins[0]
  return '#' + (i + 1) + ' · ' + pin.cost?.symbol + ' · ' + pin.tf + ' · ' + pin.feed + ' · ' + group.length + ' strategies'
}

function History({ group }: { group: Group }) {
  const pin = group[0].pins[0]
  return <>
    <p>Dataset {pin.dataset} · {pin.cost?.commissionPerSideCents}¢ per side · {pin.cost?.slippageTicks} ticks · {pin.cost?.executionModel ? 'Recorded execution model' : 'Static fills'}.</p>
    <p>Uses locked study conditions, not current journal filters. Sums recorded net cents by UTC exit date, divided by fixed initial capital. No repricing or mark-to-market. Benchmark: zero. Earliest entry sets the interval start.</p>
    <div className="lab-grid">{group.map(source => <label key={source.id}><span>
      <input type="checkbox" name="strategy" value={source.id} defaultChecked /> {titleOf(source)}</span></label>)}</div>
    <label><span><input type="checkbox" name="shared" /> Restrict to shared active dates if calendars differ. This conditions on activity and can bias results.</span></label>
  </>
}

function TestForm(scope: Scope) {
  const { catalog, phase, study } = scope
  const groups = useMemo(() => families(catalog, phase), [catalog, phase])
  const [choice, setChoice] = useState(() => Math.max(0, groups.findIndex(g => g.some(s => s.id === study?.id))))
  const group = groups[choice]
  const { run, data, pending } = useRun(scope)
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    run({ ...scope, form: new FormData(event.currentTarget), group })
  }
  return <section>
    <h2>Statistical multiple testing</h2>
    <p>Compare a complete search family on 40–10,000 aligned observations. Include unsuccessful trials. Use the same opportunity set, capital basis and costs. Missing dates are never filled with zero.</p>
    <form onSubmit={submit} onChange={() => run()}>
      <label>Return source<select value={group ? choice : -1} onChange={event => setChoice(Number(event.target.value))}>
        {groups.map((g, i) => <option key={i} value={i}>{phase} · {label(g, i)}</option>)}
        <option value={-1}>Import return matrix</option></select></label>
      {!groups.length && <p>No comparable family in {phase}. Enroll at least two strategy versions with matching symbol, timeframe, feed, data, costs and starting balance. Finish flat without rewinds or overlapping replay dates within each version. Holdouts are excluded.</p>}
      {group ? <History key={choice} group={group} /> : <Matrix />}
      <Settings />
      <p>Use ≥5 expected blocks and ≥5 dates per fold. Set lookback to cover feature history and embargo to cover delayed dependence. Blank independent trials assumes the full family; reduce only with external justification.</p>
      <div className="lab-row"><button className="primary-button" disabled={pending}>Run multiple tests</button>
        {pending && <><span role="status">Calculating family tests…</span><button type="button" onClick={() => run()}>Cancel</button></>}
      </div>
    </form>
    {data && ('error' in data ? <p role="alert">{data.error}</p> : <TestingResults report={data.report} />)}
  </section>
}

export function TestingSuite({ catalog, phase, study, batches, pins }: LabProps) {
  const blind = useUiStore(s => s.blindReplay)
  if (blind || challengeRoute || phase === 'Holdout' || pins.some(p => p.phase === 'Holdout') ||
    batches.some(b => b.session.sealed || b.session.studyPhase === 'Holdout' || b.session.kind === 'eval')) {
    return <p>Use an unprotected research phase outside Blind Replay, challenges, evaluations and holdouts.</p>
  }
  return <TestForm key={phase + ':' + (study?.id ?? '')} catalog={catalog} phase={phase} study={study} />
}
