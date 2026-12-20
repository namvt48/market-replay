import { BookOpen, Columns2, Download, Tag, X } from 'lucide-react'
import { useEffect, useRef, useState, type SubmitEvent, type KeyboardEvent, type ReactElement } from 'react'
import { createPortal } from 'react-dom'
import { ReviewDialog } from '../components/review/ReviewLayout'
import { pnlLabel } from '../components/review/review-format'
import { useDismissableLayer } from '../hooks/use-dismissable-layer'
import { reviewTradeSnapshot } from '../review/types'
import { useReviewStore } from '../store/review-store'
import { attempt, documentKey, exit, inspect, signedR, stamp, typeOf } from './journal-data'
import type { Row } from './metrics'
import { tone } from './research-format'

export interface ActiveTrade { row: Row; trigger: HTMLElement; left: number; top: number }

function downloadTrade(row: Row): void {
  const { documents, tagGroups } = useReviewStore.getState()
  const review = row.rewoundAt ? undefined : documents[documentKey(row)]
  const assigned = new Set(Object.values(review?.tagAssignments ?? {}).flat())
  const tags = tagGroups.flatMap(group => group.tags.filter(tag => assigned.has(tag.id)).map(tag => ({ ...tag, group: group.name })))
  const data = JSON.stringify({ format: 'market-replay/trade', unit: 'ticks, USD cents, epoch seconds', trade: row, review, tags })
  const link = document.createElement('a')
  link.download = 'trade-' + row.entryTs + '.json'
  link.href = URL.createObjectURL(new Blob([data], { type: 'application/json' }))
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 10000)
}

function navigate(event: KeyboardEvent<HTMLDivElement>, restore: () => void): void {
  event.stopPropagation()
  if (event.key === 'Tab') { event.preventDefault(); restore(); return }
  const items = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('button:enabled')]
  const current = items.findIndex(item => item === document.activeElement)
  const index = { Home: 0, End: items.length - 1, ArrowDown: (current + 1) % items.length,
    ArrowUp: (current + items.length - 1) % items.length }[event.key]
  if (typeof index !== 'number') return
  event.preventDefault()
  items[index]?.focus()
}

interface CompareProps { row: Row; rows: Row[] }
function Compare({ row, rows }: CompareProps): ReactElement {
  const [other, setOther] = useState('')
  const options = rows.filter(r => r !== row)
  const second = options.find(r => attempt(r) === other) ?? options[0]
  return <>
    <label>Compare with<select value={attempt(second)} onChange={e => setOther(e.target.value)}>
      {options.map((t, i) => <option value={attempt(t)} key={attempt(t)}>{i + 1} · {stamp(t.entryTs)} · {t.symbol} {t.side} × {t.qty} · {pnlLabel(t.realizedCents)}</option>)}
    </select></label>
    <div className="lab-table"><table aria-label="Trade comparison">
      <thead><tr><th>Trade</th><th>Selected</th><th>Comparison</th></tr></thead>
      <tbody>{[
        ['Entry · UTC', stamp(row.entryTs), stamp(second.entryTs)], ['Session', row.title, second.title],
        ['Trade', row.symbol + ' · ' + row.side, second.symbol + ' · ' + second.side],
        ['Setup', row.plan?.setup ?? '—', second.plan?.setup ?? '—'], ['Quantity', row.qty, second.qty],
        ['Exit', exit[row.exitReason], exit[second.exitReason]], ['R', signedR(row.rMultiple), signedR(second.rMultiple)],
        ['MAE / MFE · ticks', Math.abs(row.maeTicks) + ' / ' + Math.abs(row.mfeTicks), Math.abs(second.maeTicks) + ' / ' + Math.abs(second.mfeTicks)],
      ].map(([label, first, last]) => <tr key={label}><th>{label}</th><td>{first}</td><td>{last}</td></tr>)}
      <tr><th>Net</th>{[row, second].map(t => <td key={attempt(t)} className={tone(t.realizedCents)}>{pnlLabel(t.realizedCents)}</td>)}</tr>
      </tbody>
    </table></div>
  </>
}

function Tags({ row }: { row: Row }): ReactElement {
  const key = documentKey(row)
  const groups = useReviewStore(s => s.tagGroups)
  const assigned = useReviewStore(s => s.documents[key]?.tagAssignments)
  const [current, setCurrent] = useState(groups[0]?.id ?? '')
  const group = groups.find(item => item.id === current) ?? groups[0]
  const value = group && assigned?.[group.id]
  const ids = Array.isArray(value) ? value : value ? [value] : []
  const snapshot = reviewTradeSnapshot({ ...row, sourceId: row.sessionId, sourceType: typeOf(row) })
  function add(event: SubmitEvent<HTMLFormElement>): void {
    event.preventDefault()
    const form = event.currentTarget
    const name = String(new FormData(form).get('name') ?? '').trim()
    if (!name) return
    const store = useReviewStore.getState()
    const groupId = group?.id ?? store.addTagGroup('Journal')
    const tag = group?.tags.find(t => t.name.toLowerCase() === name.toLowerCase())
    const tagId = tag?.id ?? store.addTag(groupId, name, 'blue')
    if (!ids.includes(tagId)) store.assignTag(key, snapshot, groupId, tagId)
    form.reset()
  }
  return <>
    <p>{stamp(row.entryTs)} UTC · {row.symbol} · {row.side}</p>
    {group && <label>Tag group<select value={group.id} onChange={event => setCurrent(event.target.value)}>
      {groups.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}
    </select></label>}
    <form onSubmit={add} className="lab-row">
      <label className="grow">New tag<input required name="name" maxLength={100} pattern=".*\S.*" /></label>
      <button className="primary-button">Add tag</button>
    </form>
    <div className="lab-row">{group?.tags.map(tag => <button key={tag.id} aria-pressed={ids.includes(tag.id)}
      onClick={() => useReviewStore.getState().assignTag(key, snapshot, group.id, tag.id)}>{tag.name}</button>)}</div>
    <p>Tags are saved to this trade’s review.</p>
  </>
}

interface ActionProps { active: ActiveTrade; rows: Row[]; close: () => void }
export function JournalActions({ active, rows, close }: ActionProps): ReactElement {
  const { trigger, row, left, top } = active
  const [dialog, setDialog] = useState<'Compare trades' | 'Tag trade'>()
  const menu = useRef<HTMLDivElement>(null)
  const restore = () => { close(); trigger.focus({ preventScroll: true }) }
  useDismissableLayer({ open: !dialog, layerRef: menu, onDismiss: reason => reason === 'escape' ? restore() : close() })
  useEffect(() => { menu.current?.querySelector<HTMLButtonElement>('button:enabled')?.focus() }, [])
  if (dialog) return <ReviewDialog layer="image" label={dialog} onClose={restore}>
    <div className="journal-dialog">
      <div className="lab-row"><h2>{dialog}</h2><button className="lab-actions" aria-label="Close" onClick={restore}><X size={16} /></button></div>
      {dialog === 'Tag trade' ? <Tags row={row} /> : <Compare row={row} rows={rows} />}
    </div>
  </ReviewDialog>
  return createPortal(<div className="lab journal-menu" style={{ left, top }} ref={menu} role="menu" aria-label="Trade actions" onKeyDown={e => navigate(e, restore)}>
    <button role="menuitem" disabled={rows.length < 2} onClick={() => setDialog('Compare trades')}><Columns2 size={16} />Compare</button>
    <button role="menuitem" disabled={!!row.rewoundAt} onClick={() => setDialog('Tag trade')}><Tag size={16} />Tag</button>
    <button role="menuitem" onClick={() => { downloadTrade(row); restore() }}><Download size={16} />Export</button>
    <button role="menuitem" disabled={!!row.rewoundAt} onClick={() => { restore(); inspect(row) }}><BookOpen size={16} />Review</button>
  </div>, document.body)
}
