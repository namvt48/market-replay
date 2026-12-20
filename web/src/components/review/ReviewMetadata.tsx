import {
  Check,
  CalendarDays, ChevronDown, ChevronsUp, CircleDollarSign, Database, GripVertical, Info, Plus,
  Search, Tag, Trash2, TrendingUp, X,
} from 'lucide-react'
import { useMemo, useState, type DragEvent, type ReactElement, type ReactNode } from 'react'
import type { SymbolMeta } from '../../api/types'
import type { ReviewTrade } from '../../review/types'
import { reviewDocumentKey, reviewTradeSnapshot } from '../../review/types'
import { useReviewStore, type ReviewTag, type ReviewTagGroup } from '../../store/review-store'
import { ExecutionGrade, ReviewAssessment } from './ReviewAssessment'
import { pnlLabel, pnlTone } from './review-format'
import { reviewTagBadge, reviewTagColors } from './tag-colors'
import { formatChartTime, type ChartTimezone } from '../../replay/chart-timezone'
import { useUiStore } from '../../store/ui-store'

const money = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2 })

function TagEditor({ group, tag, onClose }: { group: ReviewTagGroup; tag: ReviewTag; onClose: () => void }): ReactElement {
  const updateTag = useReviewStore((state) => state.updateTag)
  const deleteTag = useReviewStore((state) => state.deleteTag)
  const [name, setName] = useState(tag.name)
  return (
    <div role="dialog" aria-label={`Edit ${tag.name} tag`} className="mx-3 mb-2 rounded-control border border-line-strong bg-surface-0 p-3" onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); onClose() } }}>
      <div className="mb-2 flex items-center justify-between gap-2">
        <span className="truncate font-medium">Edit tag</span>
        <button type="button" className="tool-button" onClick={onClose} aria-label="Close tag editor"><X size={15} /></button>
      </div>
      <input autoFocus aria-label="Tag name" value={name} onChange={(event) => setName(event.target.value)} onBlur={() => updateTag(group.id, tag.id, { name })} className="field-input w-full font-sans text-ui-control" />
      <div className="mt-3 space-y-0.5">
        {reviewTagColors.map((color) => (
          <button key={color.id} type="button" onClick={() => updateTag(group.id, tag.id, { color: color.id })} className="flex min-h-8 w-full items-center gap-3 rounded-control px-2 text-left text-ui-control text-ink hover:bg-surface-3">
            <span className={`size-3 rounded-[3px] ${color.className}`} aria-hidden="true" />
            <span className="flex-1">{color.label}</span>
            {tag.color === color.id ? <Check size={13} aria-label="Selected" /> : null}
          </button>
        ))}
      </div>
      <div className="mt-3 border-t border-line pt-2">
        <button type="button" onClick={() => { deleteTag(group.id, tag.id); onClose() }} className="flex min-h-9 w-full items-center gap-2 rounded-control px-2 text-left text-loss-bright hover:bg-loss/10"><Trash2 size={14} />Delete tag</button>
      </div>
    </div>
  )
}

function TagGroupRow({ group, trade, dragging, onDragStart, onDragOver, onDrop, onDragEnd }: {
  group: ReviewTagGroup
  trade: ReviewTrade
  dragging: boolean
  onDragStart: () => void
  onDragOver: (event: DragEvent<HTMLElement>) => void
  onDrop: () => void
  onDragEnd: () => void
}): ReactElement {
  const key = reviewDocumentKey(trade.sourceType, trade.sourceId, trade.id)
  const assignment = useReviewStore((state) => state.documents[key]?.tagAssignments[group.id] ?? null)
  const assignTag = useReviewStore((state) => state.assignTag)
  const addTag = useReviewStore((state) => state.addTag)
  const deleteTagGroup = useReviewStore((state) => state.deleteTagGroup)
  const [query, setQuery] = useState('')
  const [pickerOpen, setPickerOpen] = useState(false)
  const [manageOpen, setManageOpen] = useState(false)
  const [editingTag, setEditingTag] = useState<string | null>(null)
  const selectedIds = Array.isArray(assignment) ? assignment : assignment ? [assignment] : []
  const selected = group.tags.filter((tag) => selectedIds.includes(tag.id))
  const editing = group.tags.find((tag) => tag.id === editingTag) ?? null
  const filtered = group.tags.filter((tag) => tag.name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()))
  const assign = (tagId: string | null): void => assignTag(key, reviewTradeSnapshot(trade), group.id, tagId)
  const create = (): void => {
    const name = query.trim()
    if (!name) return
    const tagId = group.tags.find(tag => tag.name.toLowerCase() === name.toLowerCase())?.id ?? addTag(group.id, name)
    assign(tagId)
    setQuery('')
    setPickerOpen(true)
  }
  return (
    <section className={`relative transition-opacity ${dragging ? 'opacity-45' : ''}`} aria-labelledby={`review-tag-group-${group.id}`} draggable onDragStart={onDragStart} onDragOver={onDragOver} onDrop={onDrop} onDragEnd={onDragEnd}>
      <div className="group flex min-h-(--ui-row) flex-wrap items-center gap-x-2 gap-y-1 px-3 py-1 text-ui-body">
        <GripVertical size={13} className="shrink-0 cursor-grab text-muted opacity-60 active:cursor-grabbing" aria-label="Drag to reorder tag group" />
        <Tag size={14} className="shrink-0 text-active-bright" aria-hidden="true" />
        <button type="button" onClick={() => setManageOpen((open) => !open)} id={`review-tag-group-${group.id}`} className="min-w-0 flex-1 truncate text-left text-muted hover:text-ink" aria-expanded={manageOpen}>{group.name}</button>
        {selected.length ? (
          <button type="button" onClick={() => setPickerOpen((open) => !open)} className="flex w-full flex-wrap items-center gap-1 pl-5 text-left" aria-label={`Change ${group.name} tag: ${selected.map((tag) => tag.name).join(', ')}`} aria-expanded={pickerOpen}>{selected.map((tag) => <span key={tag.id} className={`max-w-full rounded-control px-2 py-1 [overflow-wrap:anywhere] text-ui-meta font-semibold ${reviewTagBadge(tag.color)}`}>{tag.name}</span>)}</button>
        ) : (
          <button type="button" onClick={() => setPickerOpen((open) => !open)} className="min-h-(--ui-icon) shrink-0 px-1 text-ui-body text-active-bright hover:underline" aria-expanded={pickerOpen}>Add tag</button>
        )}
      </div>
      {manageOpen ? (
        <div className="mx-3 mb-2 flex items-center justify-between rounded-control border border-line bg-surface-2 px-2 py-1.5">
          <span className="truncate text-ui-meta text-muted">Manage {group.name}</span>
          <button type="button" onClick={() => deleteTagGroup(group.id)} className="flex min-h-7 items-center gap-1.5 rounded-control px-2 text-ui-meta text-loss-bright hover:bg-loss/10"><Trash2 size={13} />Delete group</button>
        </div>
      ) : null}
      {editing ? <TagEditor group={group} tag={editing} onClose={() => setEditingTag(null)} /> : null}
      {pickerOpen ? (
        <div className="mx-3 mb-2 rounded-control border border-line-strong bg-surface-0 p-2">
          <div className="relative">
            <Search size={14} className="pointer-events-none absolute left-2.5 top-2.5 text-muted" />
            <input autoFocus aria-label={`Select tag for ${group.name}`} value={query} onChange={(event) => setQuery(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); create() }; if (event.key === 'Escape') { event.stopPropagation(); setPickerOpen(false) } }} placeholder="Select tag or create new one" className="field-input w-full pl-8 pr-8 font-sans" />
            <button type="button" onClick={() => setPickerOpen(false)} className="absolute right-1 top-1 grid size-7 place-items-center rounded-control text-muted hover:bg-surface-3 hover:text-ink" aria-label="Close tag picker"><X size={13} /></button>
          </div>
          <div className="mt-1 max-h-40 overflow-y-auto">
            {selected.length ? <button type="button" onClick={() => assign(null)} className="flex min-h-8 w-full items-center gap-2 rounded-control px-2 text-left text-ui-body text-muted hover:bg-surface-3"><X size={13} />Clear all tags</button> : null}
            {filtered.map((tag) => <div key={tag.id} className="group/tag flex items-center rounded-control hover:bg-surface-3"><button type="button" onClick={() => { assign(tag.id); setQuery('') }} aria-pressed={selectedIds.includes(tag.id)} className="flex min-h-8 min-w-0 flex-1 items-center gap-2 px-2 text-left"><span className={`size-2.5 shrink-0 rounded-[3px] ${reviewTagColors.find((color) => color.id === tag.color)?.className}`} /><span className="min-w-0 flex-1 truncate text-ui-body text-ink">{tag.name}</span>{selectedIds.includes(tag.id) ? <Check size={14} aria-hidden="true" className="text-active-bright" /> : null}</button><button type="button" onClick={() => setEditingTag(tag.id)} className="mr-1 min-h-(--ui-icon) rounded-control px-2 text-ui-meta text-muted hover:text-ink" aria-label={`Edit ${tag.name} tag`}>Edit</button></div>)}
            {query.trim() && !group.tags.some((tag) => tag.name.toLocaleLowerCase() === query.trim().toLocaleLowerCase()) ? <button type="button" onClick={create} className="flex min-h-8 w-full items-center gap-2 rounded-control px-2 text-left text-ui-body text-active-bright hover:bg-active/10"><Plus size={13} />Create “{query.trim()}”</button> : null}
          </div>
        </div>
      ) : null}
    </section>
  )
}

function TagGroups({ trade }: { trade: ReviewTrade }): ReactElement {
  const groups = useReviewStore((state) => state.tagGroups)
  const addTagGroup = useReviewStore((state) => state.addTagGroup)
  const moveTagGroup = useReviewStore((state) => state.moveTagGroup)
  const [adding, setAdding] = useState(false)
  const [searching, setSearching] = useState(false)
  const [name, setName] = useState('')
  const [groupQuery, setGroupQuery] = useState('')
  const [draggedGroupId, setDraggedGroupId] = useState<string | null>(null)
  const save = (): void => {
    addTagGroup(name)
    setName('')
    setAdding(false)
  }
  const visibleGroups = groups.filter((group) => group.name.toLocaleLowerCase().includes(groupQuery.trim().toLocaleLowerCase()))
  return (
    <div>
      <div className="px-3 pb-1 pt-1.5">
        <div className="flex h-8 items-center justify-between">
          <button type="button" onClick={() => setAdding(true)} className="flex min-h-8 items-center gap-2 text-ui-body text-muted hover:text-ink"><Plus size={17} />Tag group</button>
          <button type="button" onClick={() => { setSearching(!searching); setGroupQuery('') }} className="tool-button size-8" aria-label="Search tag groups" aria-pressed={searching}><Search size={16} /></button>
        </div>
        {searching ? <div className="relative mb-1"><Search size={14} className="pointer-events-none absolute left-2.5 top-2.5 text-muted" /><input autoFocus aria-label="Search tag groups" value={groupQuery} onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); setSearching(false); setGroupQuery('') } }} onChange={(event) => setGroupQuery(event.target.value)} placeholder="Search groups" className="field-input w-full pl-8 pr-8 font-sans" /><button type="button" onClick={() => { setSearching(false); setGroupQuery('') }} className="absolute right-1 top-1 grid size-7 place-items-center rounded-control text-muted hover:bg-surface-3 hover:text-ink" aria-label="Close tag group search"><X size={13} /></button></div> : null}
        {adding ? (
          <div role="dialog" aria-label="Add tag group" className="mb-1 rounded-control border border-line-strong bg-surface-2 p-2">
            <label className="flex items-center gap-2 rounded-control border border-line bg-surface-0 px-2"><Tag size={15} className="text-muted" /><input autoFocus aria-label="Tag group name" value={name} onChange={(event) => setName(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') save(); if (event.key === 'Escape') { event.stopPropagation(); setAdding(false) } }} placeholder={`New tag group (${groups.length + 1})`} className="field-input min-w-0 flex-1 font-sans" /></label>
            <div className="mt-2 flex justify-end gap-2"><button type="button" onClick={() => setAdding(false)} className="secondary-button min-h-8">Cancel</button><button type="button" onClick={save} className="primary-button min-h-8">Add group</button></div>
          </div>
        ) : null}
      </div>
      {groups.length === 0 ? <p className="px-3 py-3 text-ui-meta leading-5 text-muted">No tag groups yet. Add one to classify this trade.</p> : visibleGroups.length === 0 ? <p className="px-3 py-3 text-ui-meta text-muted">No matching tag groups.</p> : visibleGroups.map((group) => <TagGroupRow key={group.id} group={group} trade={trade} dragging={draggedGroupId === group.id} onDragStart={() => setDraggedGroupId(group.id)} onDragOver={(event) => event.preventDefault()} onDrop={() => { if (draggedGroupId) moveTagGroup(draggedGroupId, group.id); setDraggedGroupId(null) }} onDragEnd={() => setDraggedGroupId(null)} />)}
    </div>
  )
}

function DetailRow({ icon, label, value, tone = '' }: { icon: ReactElement; label: string; value: string; tone?: string }): ReactElement {
  return <div className="flex min-h-(--ui-row) items-center gap-2 border-b border-line px-3 py-2"><span className="text-muted">{icon}</span><dt className="flex-1 text-ui-body text-muted">{label}</dt><dd className={`max-w-[58%] text-right text-ui-table tabular-nums [overflow-wrap:anywhere] ${['Source', 'Asset', 'Side', 'Exit reason'].includes(label) ? '' : 'font-mono'} ${tone || 'text-ink'}`}>{value}</dd></div>
}

function priceLabel(ticks: number | null, symbol: SymbolMeta | undefined, live: boolean): string {
  if (ticks === null) return '—'
  if (live) return money.format(ticks / 100)
  return symbol ? (ticks * symbol.tickSize).toFixed(symbol.priceDecimals) : `${ticks.toLocaleString('en-US')} ticks`
}

function Details({ trade, symbol, timezone }: { trade: ReviewTrade; symbol: SymbolMeta | undefined; timezone: ChartTimezone }): ReactElement {
  const blind = useUiStore((s) => s.blindReplay)
  const grossCents = trade.realizedCents + trade.feesCents
  const rows = useMemo(() => [
    { section: 'context', icon: <Database size={14} />, label: 'Source', value: trade.sourceType === 'session' ? 'Replay session' : trade.sourceType === 'evaluation' ? 'Evaluation account' : 'Live account' },
    { section: 'context', icon: <TrendingUp size={14} />, label: 'Asset', value: trade.symbol },
    { section: 'context', icon: <ChevronsUp size={14} />, label: 'Side', value: trade.side === 'long' ? 'Long' : 'Short' },
    { section: 'execution', icon: <Info size={14} />, label: 'Exit reason', value: trade.exitReason ? trade.exitReason.replace(/([A-Z])/g, ' $1') : '—' },
    { section: 'execution', icon: <CalendarDays size={14} />, label: 'Entry date', value: trade.entryTs ? formatChartTime(trade.entryTs, timezone, !blind, true) : '—' },
    { section: 'execution', icon: <CircleDollarSign size={14} />, label: 'Entry price', value: priceLabel(trade.entryPriceTicks, symbol, trade.sourceType === 'live') },
    { section: 'execution', icon: <CircleDollarSign size={14} />, label: 'Total size', value: trade.qty.toFixed(2) },
    { section: 'execution', icon: <CircleDollarSign size={14} />, label: 'Stop loss', value: priceLabel(trade.initialStopTicks, symbol, trade.sourceType === 'live') },
    { section: 'execution', icon: <CircleDollarSign size={14} />, label: 'Take profit', value: priceLabel(trade.initialTakeProfitTicks, symbol, trade.sourceType === 'live') },
    { section: 'execution', icon: <CalendarDays size={14} />, label: 'Exit date', value: formatChartTime(trade.exitTs, timezone, !blind, true) },
    { section: 'execution', icon: <CircleDollarSign size={14} />, label: 'Exit price', value: priceLabel(trade.exitPriceTicks, symbol, trade.sourceType === 'live') },
    { section: 'result', icon: <CircleDollarSign size={14} />, label: 'Gross P/L', value: pnlLabel(grossCents), tone: pnlTone(grossCents) },
    { section: 'result', icon: <CircleDollarSign size={14} />, label: 'Commission', value: money.format(trade.feesCents / 100) },
    { section: 'result', icon: <CircleDollarSign size={14} />, label: 'Net P/L', value: pnlLabel(trade.realizedCents), tone: pnlTone(trade.realizedCents) },
  ], [blind, grossCents, symbol, timezone, trade])
  return <dl>{rows.map((row, index) => <div key={row.label} className={index > 0 && row.section !== rows[index - 1].section ? 'border-t border-line-strong' : ''}><DetailRow icon={row.icon} label={row.label} value={row.value} tone={row.tone} /></div>)}</dl>
}

export function ReviewMetadata({ trade, symbols, timezone, note }: { trade: ReviewTrade; symbols: SymbolMeta[]; timezone: ChartTimezone; note?: ReactNode }): ReactElement {
  const [tab, setTab] = useState<'note' | 'tags' | 'details'>(note ? 'note' : 'tags')
  const [expanded, setExpanded] = useState(true)
  const symbol = symbols.find(item => item.symbol === trade.symbol)
  const snapshot = reviewTradeSnapshot(trade)
  const live = trade.sourceType === 'live'
  const views = note ? ['note', 'tags', 'details'] as const : ['tags', 'details'] as const
  return (
    <section className={note ? 'mt-3 min-w-0' : 'min-h-0 flex-1 overflow-auto overscroll-contain'} aria-label="Trade metadata">
      {!note && <div className="space-y-3 px-4 py-3">
        <h2 className="text-ui-title font-semibold">Trade details</h2>
        <dl className="grid grid-cols-2 gap-x-3 gap-y-2">
          {[
            ['Entry', priceLabel(trade.entryPriceTicks, symbol, live)], ['Exit', priceLabel(trade.exitPriceTicks, symbol, live)],
            ['MAE', '−' + Math.abs(trade.maeTicks) + ' ticks'], ['MFE', '+' + Math.abs(trade.mfeTicks) + ' ticks'],
          ].map(([label, value]) => <div key={label}>
            <dt className="text-ui-meta text-muted">{label}</dt>
            <dd className="font-mono text-ui-body font-medium [overflow-wrap:anywhere]">{value}</dd>
          </div>)}
        </dl>
        <ExecutionGrade trade={snapshot} />
      </div>}
      <header className="flex min-h-(--ui-panel) items-center justify-between border-y border-line">
        <div className="flex min-w-0 flex-1" role="tablist" aria-label="Trade metadata views">
          {views.map((view, index) => (
            <button key={view} type="button" role="tab" aria-selected={tab === view} tabIndex={tab === view ? 0 : -1}
              onClick={() => { setTab(view); setExpanded(true) }}
              onKeyDown={event => {
                if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
                event.preventDefault()
                const next = (index + (event.key === 'ArrowRight' ? 1 : -1) + views.length) % views.length
                const button = event.currentTarget.parentElement?.querySelectorAll('button')[next]
                button?.focus()
                button?.click()
              }}
              className="min-h-(--ui-panel) flex-1 border-b-2 border-transparent px-2 text-ui-body font-medium text-muted hover:text-ink aria-selected:border-active-bright aria-selected:text-active-bright">
              {view === 'note' ? 'Note' : view === 'tags' ? 'Tag groups' : 'Details'}
            </button>
          ))}
        </div>
        {note && <button type="button" onClick={() => setExpanded(!expanded)} className="tool-button"
          aria-label={expanded ? 'Hide trade metadata' : 'Show trade metadata'} aria-expanded={expanded}>
          <ChevronDown size={16} className={expanded ? '' : '-rotate-90'} aria-hidden="true" />
        </button>}
      </header>
      {expanded && <div role="tabpanel" className={note ? 'max-h-[48vh] overflow-auto' : 'pb-2'}>
        {tab === 'note' ? note : tab === 'tags' ? <TagGroups trade={trade} /> : <Details trade={trade} symbol={symbol} timezone={timezone} />}
      </div>}
      {!note && <ReviewAssessment trade={trade} />}
    </section>
  )
}
