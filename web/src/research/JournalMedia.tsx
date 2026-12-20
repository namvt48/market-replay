import { Expand, Minus, Plus, X } from 'lucide-react'
import { useEffect, useRef, useState, type ReactElement, type ReactNode } from 'react'
import { fetchChartBarsAt, listJournalImages } from '../api/client'
import type { ChartBarTicks, ReplaySession, SymbolMeta } from '../api/types'
import { ReviewDialog } from '../components/review/ReviewLayout'
import type { ReviewDocument } from '../store/review-store'
import { completedBars, entryWindow, stamp } from './journal-data'
import type { Row } from './metrics'

interface Image { src: string; label: string }
interface Frame extends Image { time: number; order: number; entry?: number; tradeId?: string; symbol: string }
interface FrameIndex { byEntry: Map<number, Frame[]>; byTrade: Map<string, Frame[]> }

function parseFrame(caption: string, id: string, cursor: number): Frame | undefined {
  if (!caption.startsWith('{') || !/^[\w-]+$/.test(id)) return
  let item: Record<string, unknown> | null
  try { item = JSON.parse(caption) } catch { return }
  if (item?.format !== 'timeline/1' || typeof item.at !== 'number' || !Number.isSafeInteger(item.at) || item.at <= 0 || item.at > cursor ||
      typeof item.order !== 'number' || !Number.isSafeInteger(item.order) || typeof item.symbol !== 'string' || typeof item.stage !== 'string') return
  const tradeId = typeof item.tradeId === 'string' ? item.tradeId : undefined
  const entry = typeof item.entryTs === 'number' && Number.isSafeInteger(item.entryTs) ? item.entryTs : undefined
  if (!tradeId && !entry) return
  return { time: item.at, entry, order: item.order, symbol: item.symbol, tradeId,
    label: item.stage + ' · ' + stamp(item.at) + ' UTC', src: '/api/v1/images/' + id }
}

async function loadFrames(session: ReplaySession): Promise<FrameIndex> {
  const index: FrameIndex = { byEntry: new Map(), byTrade: new Map() }
  for (const image of await listJournalImages(session.id)) {
    if (image.sessionId !== session.id) continue
    const frame = parseFrame(image.caption, image.id, session.cursorTs)
    if (!frame) continue
    if (frame.tradeId) {
      const list = index.byTrade.get(frame.tradeId) ?? []
      list.push(frame)
      index.byTrade.set(frame.tradeId, list)
    } else if (frame.entry) {
      const list = index.byEntry.get(frame.entry) ?? []
      list.push(frame)
      index.byEntry.set(frame.entry, list)
    }
  }
  return index
}

// Batches own immutable session snapshots. A refresh gets a new key; items on
// the same page share the request and a single index of execution captures.
const framesBySession = new WeakMap<ReplaySession, Promise<FrameIndex>>()
interface FrameState { source: ReplaySession; index?: FrameIndex; error?: boolean }
function useFrames(session?: ReplaySession): FrameState | undefined {
  const [state, setState] = useState<FrameState>()
  useEffect(() => {
    if (!session || session.sealed || session.status === 'active' || session.kind !== 'replay') return
    let live = true
    const request = framesBySession.get(session) ?? loadFrames(session)
    framesBySession.set(session, request)
    void request.then(index => { if (live) setState({ source: session, index }) }, () => {
      framesBySession.delete(session)
      if (live) setState({ source: session, error: true })
    })
    return () => { live = false }
  }, [session])
  return session && state?.source === session ? state : undefined
}

function captures(row: Row, doc?: ReviewDocument, index?: FrameIndex): Image[] {
  const images: Image[] = []
  if (row.plan?.captured && row.plan.cursorTs < row.entryTs) {
    images.push({ src: row.plan.captured, label: 'Decision · ' + stamp(row.plan.cursorTs) + ' UTC' })
  }
  if (row.rewoundAt) return images
  if (index) {
    const events = [...index.byEntry.get(row.entryTs) ?? [], ...index.byTrade.get(row.id) ?? []]
    images.push(...events.filter(f => f.symbol === row.symbol && f.time >= row.entryTs && f.time <= row.exitTs)
      .sort((a, b) => a.time - b.time || a.order - b.order))
  }
  doc?.screenshots.forEach((shot, i) => images.push({ src: shot.dataUrl, label: 'Review capture ' + (i + 1) }))
  return images
}

interface ZoomProps { label: string; children: ReactNode }
function Zoom({ label, children }: ZoomProps): ReactElement {
  const [scale, setScale] = useState(0)
  return <>
    <button type="button" className="journal-preview" aria-label={'Zoom ' + label} onClick={() => setScale(1)}>
      {children}<span><Expand size={16} aria-hidden="true" /></span>
    </button>
    {scale > 0 && <ReviewDialog layer="image" label={label} onClose={() => setScale(0)}>
      <div className="lab-row journal-zoom"><strong>{label}</strong>
        <button className="lab-actions" aria-label="Zoom out" disabled={scale <= 1} onClick={() => setScale(scale - 0.5)}><Minus size={16} /></button>
        <button aria-label="Fit image" onClick={() => setScale(1)}>{scale * 100}%</button>
        <button aria-label="Zoom in" disabled={scale >= 4} onClick={() => setScale(scale + 0.5)}><Plus size={16} /></button>
        <button aria-label="Close preview" onClick={() => setScale(0)}><X size={16} /></button>
      </div>
      <div className="journal-canvas" tabIndex={0}><div style={{ width: scale * 100 + '%', height: scale * 100 + '%' }}>{children}</div></div>
    </ReviewDialog>}
  </>
}

function Screenshot({ src, label }: Image): ReactElement {
  const [error, setError] = useState(false)
  return error ? <p role="alert">Image unavailable</p> : <Zoom label={label}>
    <img src={src} loading="lazy" alt={label} onError={() => setError(true)} />
  </Zoom>
}

function Candles({ bars, symbol }: { bars: ChartBarTicks[]; symbol: string }): ReactElement {
  const low = Math.min(...bars.map(b => b.lowTicks))
  const high = Math.max(...bars.map(b => b.highTicks))
  const y = (tick: number) => low === high ? 90 : 10 + (high - tick) * 160 / (high - low)
  const step = 392 / bars.length
  return <svg viewBox="0 0 408 180" aria-label={symbol + ' · completed candles before entry'} role="img">
    <path d="M0 45H408 M0 90H408 M0 135H408" stroke="var(--color-chart-grid-y)" strokeDasharray="4 3" />
    {bars.map((b, i) => {
      const x = 8 + (i + 0.5) * step
      return <g key={b.time} stroke="currentColor" className={b.closeTicks >= b.openTicks ? 'text-profit-bright' : 'text-loss-bright'}>
        <path d={'M' + x + ' ' + y(b.lowTicks) + ' V' + y(b.highTicks)} />
        <path strokeLinecap="square" strokeWidth={Math.min(6, step * 0.56)} d={'M' + x + ' ' + y(b.openTicks) + ' V' + y(b.closeTicks)} />
      </g>
    })}
  </svg>
}

interface ChartProps { row: Row; meta?: SymbolMeta; pending: boolean }
function BeforeEntry({ row, meta, pending }: ChartProps): ReactElement {
  const [bars, setBars] = useState<ChartBarTicks[]>()
  const [error, setError] = useState(false)
  const [retry, setRetry] = useState(0)
  const { symbol, entryTs } = row
  const minute = meta?.ranges['1m']
  const tf = minute && minute.from <= entryTs && minute.to + 60 >= entryTs ? '1m' : '5s'
  const range = meta?.ranges[tf]
  const seconds = tf === '5s' ? 5 : 60
  const until = entryWindow(entryTs, seconds)
  const available = !!range && until >= range.from && until <= range.to
  useEffect(() => {
    if (!available) return
    const controller = new AbortController()
    void fetchChartBarsAt(symbol, tf, until, 60, 0, until, controller.signal).then(data => {
      if (!controller.signal.aborted) setBars(completedBars(data, entryTs, seconds))
    }).catch(() => { if (!controller.signal.aborted) setError(true) })
    return () => controller.abort()
  }, [available, symbol, tf, until, entryTs, seconds, retry])
  if (error) return <p role="alert">History unavailable. <button onClick={() => { setError(false); setRetry(retry + 1) }}>Retry</button></p>
  if (pending || (available && !bars)) return <p role="status">Loading completed bars…</p>
  if (!available || !bars?.length) return <p>No completed bars before entry.</p>
  const gap = bars.some((bar, i) => i > 0 && bar.time - bars[i - 1].time !== seconds) || bars.at(-1)!.time !== until
  const label = tf + ' · Before entry · Last bar ' + stamp(bars.at(-1)!.time) + ' UTC'
  return <><Zoom label={label}><Candles bars={bars} symbol={symbol} /></Zoom>
    <small>{tf} · Before entry{gap && ' · Gaps in history'}</small></>
}

interface MediaProps extends ChartProps { session?: ReplaySession; doc?: ReviewDocument; practice: boolean }
export function JournalMedia(props: MediaProps): ReactElement {
  const target = useRef<HTMLDivElement>(null)
  const [visible, setVisible] = useState(() => typeof IntersectionObserver === 'undefined')
  useEffect(() => {
    if (visible) return
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) setVisible(true)
    }, { rootMargin: '120px' })
    observer.observe(target.current!)
    return () => observer.disconnect()
  }, [visible])
  return visible ? <VisibleMedia {...props} /> : <div ref={target} className="journal-media"><p>Chart before entry</p></div>
}

function VisibleMedia({ session, doc, practice, ...chart }: MediaProps): ReactElement {
  const [selected, setSelected] = useState<string>()
  const { row } = chart
  const frames = useFrames(practice || row.rewoundAt ? undefined : session)
  const images = practice ? [] : captures(row, doc, frames?.index)
  const index = selected === '' ? -1 : Math.max(0, images.findIndex(item => item.src === selected))
  const shot = images[index]
  return <div className="journal-media">
    {shot ? <Screenshot key={shot.src} {...shot} /> : session?.kind === 'replay' && session.status !== 'active' && !session.sealed && !practice && !row.rewoundAt && !frames
      ? <p role="status">Checking event screenshots…</p> : <BeforeEntry {...chart} />}
    {!!images.length && <select aria-label="Chart or screenshot" value={index} onChange={event => setSelected(images[Number(event.target.value)]?.src ?? '')}>
      <option value={-1}>Chart before entry</option>
      {images.map((image, i) => <option value={i} key={i}>{image.label}</option>)}
    </select>}
    {frames?.error && <small role="alert">Event screenshots unavailable.</small>}
  </div>
}
