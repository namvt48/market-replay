import { useEffect, useState, type ReactElement } from 'react'
import { performanceSnapshot, watchFrames, type TimingSummary } from '../../replay/performance-monitor'

interface TimingProps { label: string; reading: TimingSummary }

function format(ms: number | null): string {
  return ms === null ? '—' : ms.toFixed(2)
}

function Timing({ label, reading }: TimingProps): ReactElement {
  return <tr className="border-b border-line">
    <th scope="row" className="py-2 pr-2 text-left font-normal [overflow-wrap:anywhere]">{label}</th>
    <td>{reading.n}</td><td>{format(reading.last)}</td><td>{format(reading.p50)}</td><td>{format(reading.p95)}</td>
  </tr>
}

export function PerformanceInspector(): ReactElement {
  const [data, setData] = useState(performanceSnapshot)
  useEffect(() => {
    const stop = watchFrames()
    const timer = window.setInterval(() => setData(performanceSnapshot()), 1000)
    return () => { window.clearInterval(timer); stop() }
  }, [])
  const lookups = data.hits + data.misses
  return <div className="grid min-w-0 gap-4 text-ui-control text-ink tabular-nums">
    <h3 className="font-semibold">Performance Inspector</h3>
    <dl className="flex flex-wrap gap-x-8 gap-y-2 border-y border-line py-3 [&_dt]:text-muted [&_dd]:font-medium">
      <div><dt>Browser FPS</dt><dd>{data.fps?.toFixed(1) ?? '—'}</dd></div>
      <div><dt>Memory · JS heap</dt><dd>{data.heap === undefined ? 'Unavailable' : `${(data.heap / 1048576).toFixed(1)} MiB`}</dd></div>
      <div><dt>Cache hit rate</dt><dd>{lookups ? `${(100 * data.hits / lookups).toFixed(1)}%` : '—'}</dd></div>
      <div><dt>Hits / misses</dt><dd>{data.hits} / {data.misses}</dd></div>
      <div><dt>Bars reused</dt><dd>{data.reused.toLocaleString('en-US')}</dd></div>
      <div><dt>Bypassed runs</dt><dd>{data.uncached}</dd></div>
    </dl>
    <p className="text-ui-meta text-muted">Across all charts since page load. A cache hit reuses indicator results for unchanged bars. Bypassed runs do not count toward the hit rate.</p>
    <div className="overflow-x-auto">
      <table className="w-full text-right [&_td]:pl-3">
        <caption className="pb-2 text-left text-ui-meta text-muted">Milliseconds · up to 120 recent samples per row</caption>
        <thead className="border-b border-line text-muted [&_th]:pb-2 [&_th]:font-medium"><tr>
          <th scope="col" className="text-left">Timing</th><th scope="col">Samples</th><th scope="col">Last</th><th scope="col">P50</th><th scope="col">P95</th>
        </tr></thead>
        <tbody>
          <Timing label="Frame interval" reading={data.frame} />
          <Timing label="Chart update" reading={data.chart} />
          <Timing label="Indicator latency" reading={data.study} />
          <Timing label="Indicator worker" reading={data.worker} />
          {data.studies.map(study => <Timing key={study.script} label={study.script} reading={study} />)}
        </tbody>
      </table>
    </div>
    {!data.studies.length && <p>Add an indicator and advance replay to measure calculation time.</p>}
    <p className="text-ui-meta text-muted">Latency includes history loading, queueing and worker time. Worker times include feed preparation and calculation. Chart updates measure candle submission, not paint. Heap memory is browser-reported and may be shared.</p>
  </div>
}
