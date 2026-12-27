import { useEffect, useMemo, useState } from 'react'
import { CalendarClock, ClipboardCheck, DatabaseBackup, Download, RefreshCw, ScanSearch } from 'lucide-react'
import { z } from 'zod'
import { fetchApi } from '../api/client'
import { useUiStore } from '../store/ui-store'
import './data-center.css'

const total = z.number().int().nonnegative()
const source = z.object({ symbol: z.string(), tf: z.string(), first: total, last: total, bars: total })
const inventory = z.array(source)
const reportSchema = source.extend({
  checked: total, zone: z.string(), schedule: z.enum(['futures', 'cash', 'continuous']),
  step: total, gapStep: total, minInterval: total, stale: z.boolean(), different: z.boolean(),
  duplicates: total, reversed: total, offGrid: total, invalidOHLC: total,
  gaps: total, breaks: total, missing: total, excluded: total,
  examples: z.array(z.object({ kind: z.string(), from: total, to: total, missing: total, excluded: total })),
  comparison: z.object({
    compared: total, incomplete: total, mismatched: total, unpaired: total, tailLag: z.number().int(),
  }).optional(),
})
const snapshot = z.object({
  id: z.string().regex(/^[\w.-]+\.db$/), kind: z.enum(['manual', 'auto', 'restore']), bytes: total,
  created: z.string().datetime(), sha256: z.string().regex(/^[a-f0-9]{64}$/), locked: z.boolean(),
})
const archive = z.object({ directory: z.string(), snapshots: z.array(snapshot) })
const marketSources = z.array(z.object({ symbol: z.string().min(1), marketSource: z.string().optional() }))
const statuses = ['COMPLETE', 'PARTIAL', 'MISSING', 'ESTIMATED', 'BLOCKED', 'UNVERIFIED', 'RETRY'] as const
const coverage = z.object({
  version: z.literal(1),
  rows: z.array(z.object({
    symbol: z.string().min(1), day: z.iso.date(), kind: z.string().min(1), status: z.enum(statuses),
    matched: total.nullable(), total: total.nullable(), detail: z.string(),
  })),
})
const quality = '/api/v1/data-quality'
const backups = '/api/v1/backups'
const n = (value: number) => value.toLocaleString('en-US')
const utc = (ts: number) => new Date(ts * 1000).toISOString().slice(0, 19).replace('T', ' ')
const keyOf = (s: z.infer<typeof source>) => s.symbol + ' / ' + s.tf
const schedule = {
  futures: 'Futures: Sunday 18:00 to Friday 17:00, excluding 17:00–18:00 daily.',
  cash: 'Cash session: weekdays 09:30–16:00. Extended hours are excluded from missing counts.',
  continuous: 'No exchange schedule configured. All unobserved intervals are candidates, including weekends.',
}

type ReadState<T> = { value: T } | { error: string } | undefined
function useReport<T>(url: string, schema: z.ZodType<T>, revision: number) {
  const [state, setState] = useState<ReadState<T>>()
  useEffect(() => {
    const controller = new AbortController()
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(100_000)])
    void fetchApi(url, { signal }).then(r => r.json()).then(json => schema.parse(json)).then(
      value => { if (!controller.signal.aborted) setState({ value }) },
      error => { if (!controller.signal.aborted) setState({ error: String(error) }) },
    )
    return () => controller.abort()
  }, [url, schema, revision])
  return state
}

type CoverageRows = z.infer<typeof coverage>['rows']
const feedNames: Record<string, string> = {
  ticks: 'Trade prints', big: 'Grouped trades', heat: 'Order book',
  gex: 'GEX', spot: 'Spot', levels: 'Levels', ivwalls: 'IV Walls', smile: 'IV Smile',
  dark: 'Dark pool', drift: 'Net premium drift', premium: 'Premium tape', premstrike: 'Premium by Strike',
}

function CoverageTable({ rows }: { rows: CoverageRows }) {
  if (!rows.length) return <p role="status">No coverage report for this symbol and session. Feed availability is unknown.</p>
  const counts = new Map<string, number>()
  for (const row of rows) counts.set(row.status, (counts.get(row.status) ?? 0) + 1)
  return <>
    <div className="coverage-counts" role="status">
      <strong>{n(rows.length)} {rows.length === 1 ? 'feed' : 'feeds'}</strong>
      {statuses.map(status => counts.has(status) && <span key={status} data-status={status}>{counts.get(status)} {status}</span>)}
    </div>
    <div className="lab-table coverage-table"><table aria-label="Data Coverage">
      <thead><tr><th>Symbol</th><th>Feed</th><th>Status</th><th>Matched / total</th><th>Detail</th></tr></thead>
      <tbody>{rows.map(row => <tr key={row.symbol + ':' + row.kind}>
        <td>{row.symbol}</td><td>{Object.hasOwn(feedNames, row.kind) ? feedNames[row.kind] : row.kind}</td>
        <td data-status={row.status}>{row.status}</td>
        <td data-label="Matched / total">{row.matched === null ? '—' : n(row.matched)} / {row.total === null ? '—' : n(row.total)}</td>
        <td>{row.detail}</td>
      </tr>)}</tbody>
    </table></div>
    <small>— means no count was reported. Counts use each feed’s own units.</small>
  </>
}

function CoverageReport({ revision }: { revision: number }) {
  const state = useReport('/api/v1/trtrade?coverage=1', coverage, revision)
  const rows = state && 'value' in state ? state.value.rows : undefined
  const [symbol, setSymbol] = useState('')
  const [day, setDay] = useState('')
  const options = useMemo(() => {
    const symbols = new Set<string>(), days = new Set<string>()
    if (rows) for (const row of rows) {
      symbols.add(row.symbol)
      days.add(row.day)
    }
    return { symbols: [...symbols].sort(), days: [...days].sort().reverse() }
  }, [rows])
  if (!state) return <p role="status">Reading trtrade coverage…</p>
  if ('error' in state) return <p role="alert">Could not read trtrade coverage. {state.error}</p>
  if (!rows?.length) return <p role="status">No coverage rows have been published for this archive.</p>
  const selected = options.symbols.includes(symbol) ? symbol : ''
  const session = options.days.includes(day) ? day : options.days[0]
  return <>
    <div className="lab-row data-heading coverage-filters">
      <label>Symbol<select value={selected} onChange={e => setSymbol(e.target.value)}>
        <option value="">All symbols</option>
        {options.symbols.map(s => <option key={s}>{s}</option>)}
      </select></label>
      <label>Session day<select value={session} onChange={e => setDay(e.target.value)}>
        {options.days.map(d => <option key={d}>{d}</option>)}
      </select></label>
    </div>
    <CoverageTable key={selected + session} rows={rows.filter(row => row.day === session && (!selected || row.symbol === selected))} />
  </>
}

function DataCoverage() {
  const [revision, refresh] = useState(0)
  const catalog = useReport('/api/v1/symbols', marketSources, revision)
  const enabled = catalog && 'value' in catalog && catalog.value.some(s => s.marketSource === 'trtrade')
  return <section>
    <div className="lab-row data-heading">
      <div>
        <h2><ClipboardCheck size={19} aria-hidden />Data Coverage</h2>
        {enabled && <small>Published trtrade feeds by New York session date. Futures use the ETH session ending on that date.</small>}
      </div>
      {(enabled || (catalog && 'error' in catalog)) && <button className="secondary-button" onClick={() => refresh(v => v + 1)}>
        <RefreshCw size={15} aria-hidden />Refresh coverage
      </button>}
    </div>
    {!catalog ? <p role="status">Checking market source…</p> : 'error' in catalog ? <p role="alert">Could not check market source. {catalog.error}</p>
      : enabled ? <CoverageReport revision={revision} /> : <p>Data Coverage is unavailable outside trtrade mode.</p>}
  </section>
}

function Comparison({ result }: { result: z.infer<typeof reportSchema> }) {
  const a = result.comparison
  if (!a) return <p>No cross-check available. This requires an ordered, aligned source and both 5s and 1m archives.</p>
  return <>
    <p>5s → 1m · <strong>{n(a.mismatched)}</strong> OHLCV mismatches in {n(a.compared)} complete minutes.
      {' '}{n(a.unpaired)} minutes appear on only one feed in the overlap. {n(a.incomplete)} sparse minutes were not compared.</p>
    {!a.compared && <p className="lab-flag">No complete overlapping minutes. Agreement could not be tested.</p>}
    {!!a.tailLag && <p className="lab-flag">Last minute differs by {n(Math.abs(a.tailLag) / 60)} min.
      {' '}{a.tailLag > 0 ? 'The 1m source ends earlier.' : 'The 5s source ends earlier.'}</p>}
    <small>Compared with the other loaded feed, using 12 aligned five-second bars per UTC minute. Prices are in ticks.</small>
  </>
}

function ScanResults({ result: r }: { result: z.infer<typeof reportSchema> }) {
  const intervalMismatch = r.step > 0 && (r.offGrid > 0 || (r.minInterval > 0 && r.minInterval !== r.step))
  return <>
    <div className="scan-coverage">
      <span><CalendarClock aria-hidden size={16} />{n(r.bars)} bars · {utc(r.first)} – {utc(r.last)} UTC</span>
      <small>Scanned at {utc(r.checked)} UTC</small>
    </div>
    {r.different && <p className="lab-flag">The disk file differs from the loaded archive. Results below describe the disk file. Check the import and reload before replaying.</p>}
    {r.stale && <p className="lab-flag">Stale archive: the last bar is more than 72 hours old. Check coverage before using recent dates.</p>}
    {r.last > r.checked && <p className="lab-flag">The last bar is ahead of the server clock.</p>}
    {!r.step && <p className="lab-flag">No fixed intraday interval for this source. Gap and alignment checks are unavailable.</p>}
    {intervalMismatch && <p className="lab-flag">Possible timeframe mismatch. Check the file interval and UTC alignment.</p>}
    {r.gapStep !== r.step && <p>Gap counts use the coarser observed grid: {r.gapStep} s. Every timestamp aligns to it.</p>}
    <dl className="lab-kpis">
      <div><dt>Potential gaps</dt><dd>{r.step ? n(r.gaps) : '—'}</dd></div>
      <div><dt>Expected breaks</dt><dd>{r.step ? n(r.breaks) : '—'}</dd></div>
      <div><dt>Duplicate timestamps</dt><dd>{n(r.duplicates)}</dd></div>
      <div><dt>Off-grid bars</dt><dd>{r.step ? n(r.offGrid) : '—'}</dd></div>
      <div><dt>Invalid OHLC</dt><dd>{n(r.invalidOHLC)}</dd></div>
    </dl>
    <div className="scan-details">
      <div>
        <h3>Trading schedule</h3>
        <p>Expected interval: {r.step || '—'} s · Shortest positive interval: {r.minInterval || '—'} s · Out of order: {n(r.reversed)}</p>
        {!!r.step && <p>{schedule[r.schedule]} {r.zone || 'UTC'} · {n(r.missing)} unobserved slots in session, {n(r.excluded)} outside.
          {' '}Holidays, shortened sessions and no-trade periods may explain gaps. Misaligned intervals are not counted as gaps.</p>}
      </div>
      <div>
        <h3>Cross-check</h3>
        <Comparison result={r} />
      </div>
    </div>
    {!!r.examples.length && <details><summary>Inspect intervals in UTC</summary>
      <p>First eight examples of each finding. Gap boundaries are observed bar times.</p>
      <div className="lab-table"><table><thead><tr><th>Finding</th><th>From</th><th>To</th><th>Missing slots</th><th>Excluded slots</th></tr></thead>
        <tbody>{r.examples.map((e, i) => <tr key={i}><td>{e.kind}</td><td>{utc(e.from)}</td>
          <td>{e.from === e.to ? '—' : utc(e.to)}</td><td>{n(e.missing)}</td><td>{n(e.excluded)}</td></tr>)}</tbody>
      </table></div>
    </details>}
  </>
}

function Scan({ symbol, tf }: z.infer<typeof source>) {
  const result = useReport(quality + '?' + new URLSearchParams({ symbol, tf }), reportSchema, 0)
  if (!result) return <p role="status">Checking timestamps and overlapping bars…</p>
  if ('error' in result) return <p role="alert">{result.error}</p>
  return <ScanResults result={result.value} />
}

function QualityCenter() {
  const [revision, refresh] = useState(0)
  const [choice, select] = useState('')
  const state = useReport(quality, inventory, revision)
  const rows = state && 'value' in state ? state.value : []
  const selected = rows.find(s => keyOf(s) === choice) ?? rows.find(s => s.tf === '1m') ?? rows[0]
  return <section>
    <div className="lab-row data-heading">
      <div>
        <h2><ScanSearch size={19} aria-hidden />Data quality</h2>
        <small>Read-only scan of the full local bar file. No price series is displayed.</small>
      </div>
      {selected && <label>Local dataset<select value={keyOf(selected)} onChange={e => select(e.target.value)}>
        {rows.map(s => <option key={keyOf(s)} value={keyOf(s)}>{keyOf(s)}</option>)}
      </select></label>}
      <button className="secondary-button" onClick={() => refresh(v => v + 1)}><RefreshCw size={15} aria-hidden />Rescan</button>
    </div>
    {!state ? <p role="status">Reading dataset inventory…</p> : 'error' in state ? <p role="alert">{state.error}</p>
      : selected ? <Scan key={keyOf(selected) + ':' + revision} {...selected} /> : <p>No bar files are loaded.</p>}
  </section>
}

type Snapshot = z.infer<typeof snapshot>
function Recovery() {
  const [revision, refresh] = useState(0)
  const state = useReport(backups, archive, revision)
  const catalog = state && 'value' in state ? state.value : undefined
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [receipt, setReceipt] = useState<Snapshot>()
  async function run(item?: Snapshot) {
    setBusy(true)
    setError('')
    setReceipt(undefined)
    try {
      const path = item ? backups + '/' + item.id + '/restore' : backups
      const response = await fetchApi(path, { method: 'POST', signal: AbortSignal.timeout(310_000) })
      const next = snapshot.parse(await response.json())
      if (item && (next.kind !== 'restore' || next.sha256 !== item.sha256)) throw new Error('Restore verification failed.')
      setReceipt(next)
      refresh(v => v + 1)
    } catch (e) { setError(String(e)) }
    finally { setBusy(false) }
  }
  return <section>
    <div className="lab-row data-heading">
      <h2><DatabaseBackup size={19} aria-hidden />Database backups</h2>
      <button className="secondary-button" disabled={busy} onClick={() => refresh(v => v + 1)}><RefreshCw size={15} aria-hidden />Refresh list</button>
      <button className="primary-button" disabled={busy || !catalog} onClick={() => void run()}>Create backup</button>
    </div>
    <p>One automatic snapshot per UTC day while the server runs. Includes saved SQLite data, not market files or unsynced browser changes. Keep these files private.</p>
    {!state ? <p role="status">Loading snapshots…</p> : 'error' in state && <p role="alert">{state.error}</p>}
    {busy && <p role="status">Writing and verifying the database copy…</p>}
    {error && <p role="alert">{error}</p>}
    {receipt && <p className="lab-flag" role="status">
      {receipt.kind === 'restore' ? 'Restored to a separate file. The active database is unchanged.' : 'Verified backup created.'}
      <br /><code>{catalog?.directory}/{receipt.id}</code><br />SHA-256: <code>{receipt.sha256}</code>
    </p>}
    {catalog && <SnapshotTable items={catalog.snapshots} disabled={busy} restore={run} />}
    <small>Downloads are blocked for snapshots containing active evaluations, unfinished challenges or sealed holdouts.</small>
    <details>
      <summary>Backup location and recovery</summary>
      {catalog && <p>Location: <code>{catalog.directory}</code> beside the database. Copies are retained until you move them. Download a copy to another disk for recovery from disk failure.</p>}
      <p>Restore creates a separate file after checksum and SQLite integrity checks. The running database never changes. To use a restored copy, start a separate server with DB_PATH set to the new file.</p>
    </details>
  </section>
}

interface TableProps { items: Snapshot[]; disabled: boolean; restore: (s: Snapshot) => Promise<void> }
function SnapshotTable({ items, disabled, restore }: TableProps) {
  if (!items.length) return <p>No snapshots yet. Create a backup now or check the automatic backup in the server log.</p>
  return <div className="lab-table snapshot-table"><table>
    <thead><tr><th>Created · UTC</th><th>Source</th><th>Bytes</th><th>SHA-256</th><th>Recovery</th></tr></thead>
    <tbody>{items.map(item => <tr key={item.id}>
      <td data-label="Created · UTC">{utc(Date.parse(item.created) / 1000)}</td>
      <td data-label="Source">{item.kind === 'auto' ? 'Automatic' : item.kind === 'restore' ? 'Restored copy' : 'Manual'}</td>
      <td data-label="Bytes">{n(item.bytes)}</td>
      <td data-label="SHA-256" className="lab-wrap"><code>{item.sha256}</code></td>
      <td><div className="lab-row">{item.locked ? <small>Download locked</small> : <a href={backups + '/' + item.id} download><Download size={14} aria-hidden />Download</a>}
        <button disabled={disabled} onClick={() => void restore(item)}>Restore to new file</button></div></td>
    </tr>)}</tbody>
  </table></div>
}

export function DataCenter() {
  const blind = useUiStore(s => s.blindReplay)
  if (blind) return <p role="status">Dataset dates and backups are hidden during Blind Replay.</p>
  return <div className="data-center"><DataCoverage /><QualityCenter /><Recovery /></div>
}
