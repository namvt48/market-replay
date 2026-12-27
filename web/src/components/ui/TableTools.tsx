import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type ReactElement } from 'react'
import { createPortal } from 'react-dom'
import { ArrowDown, ArrowUp, Columns3, RotateCcw, X } from 'lucide-react'
import { installNumericKeys } from './numeric-keys'
import {
  columnStyles, customized, isDefaultLayout, defaults, maxWidth, minWidth, move, resize, restore, store, watchSheets,
  type Layout, type Sheet,
} from './table-layout'
import './table-tools.css'

interface Controls {
  sheet: Sheet
  layout: Layout
  apply: (layout: Layout) => void
}

function ColumnDialog({ sheet, layout, apply, close, error }: Controls & { close: () => void; error: boolean }) {
  const ref = useRef<HTMLDialogElement>(null)
  const title = useId()
  useLayoutEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    return () => {
      dialog.close()
      sheet.table.querySelector<HTMLButtonElement>('.column-trigger')?.focus({ preventScroll: true })
    }
  }, [sheet.table])
  return createPortal(<dialog ref={ref} className="table-dialog rounded-panel bg-surface-1 text-ui-body text-ink shadow-overlay"
    aria-labelledby={title} onCancel={event => { event.preventDefault(); close() }}
    onKeyDown={event => { if (event.key === 'Escape') event.stopPropagation() }}>
    <header className="flex items-center gap-3 border-b border-line px-4 py-3">
      <div className="min-w-0 flex-1"><h2 id={title} className="text-ui-title font-semibold">Columns</h2>
        <p className="truncate text-ui-table text-muted">{sheet.title}</p></div>
      <button type="button" className="tool-button" aria-label="Close columns" onClick={close}><X size={16} /></button>
    </header>
    <div className="table-column-list overflow-y-auto overscroll-contain">
      <div className="table-column-row sticky top-0 bg-surface-2 text-ui-meta text-muted">
        <span>Show</span><span>Width (px)</span><span className="text-center">Column order</span>
      </div>
      {layout.order.map((id, index) => <ColumnRow key={id} {...{ id, index, layout, apply, sheet }} />)}
    </div>
    {error && <p className="px-4 py-2 text-ui-table text-caution-bright" role="alert">Could not save columns on this device.</p>}
    <footer className="flex items-center justify-between gap-2 border-t border-line px-4 py-3">
      <button type="button" className="secondary-button" disabled={isDefaultLayout(sheet, layout)} onClick={() => apply(defaults(sheet))}>
        <RotateCcw size={14} />Reset columns
      </button>
      <button type="button" className="primary-button" onClick={close}>Done</button>
    </footer>
  </dialog>, document.body)
}

function ColumnRow({ sheet, layout, apply, id, index }: Controls & { id: number; index: number }) {
  const name = sheet.names[id]
  const hidden = layout.hidden.includes(id)
  const last = !hidden && layout.hidden.length === layout.order.length - 1
  const width = layout.widths[id]
  function toggle() {
    const ids = hidden ? layout.hidden.filter(item => item !== id) : [...layout.hidden, id]
    apply({ ...layout, hidden: ids })
  }
  return <div className="table-column-row">
    <label className="flex min-w-0 items-center gap-2">
      <input className="size-4 shrink-0 accent-active" type="checkbox" disabled={last} checked={!hidden} onChange={toggle} />
      <span className={hidden ? 'text-muted' : undefined}>{name}</span>
    </label>
    <input className="field-input w-full font-mono" type="number" key={width ?? 'auto'} placeholder="Auto"
      min={minWidth} max={maxWidth} defaultValue={width} disabled={hidden} aria-label={'Width: ' + name}
      onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur() }}
      onBlur={event => {
        const field = event.currentTarget
        if (!field.validity.valid) { field.value = width ? String(width) : ''; return }
        if (field.value) apply(resize(layout, id, field.valueAsNumber))
        else if (width) {
          const widths = { ...layout.widths }
          delete widths[id]
          apply({ ...layout, widths })
        }
      }} />
    <div className="flex gap-1">
      <button type="button" className="tool-button" aria-label={'Move left: ' + name} disabled={index === 0}
        onClick={() => apply(move(layout, id, layout.order[index - 1]))}><ArrowUp size={16} /></button>
      <button type="button" className="tool-button" aria-label={'Move right: ' + name} disabled={index === layout.order.length - 1}
        onClick={() => apply(move(layout, id, layout.order[index + 1]))}><ArrowDown size={16} /></button>
    </div>
  </div>
}

// Mount into a separate host so replacing a translated or time-zone-specific
// header in the source component never detaches a child owned by this portal.
function Header({ cell, first, open, changed }: {
  cell: HTMLTableCellElement; first: boolean; open: () => void; changed: boolean
}) {
  const [host] = useState(() => document.createElement('span'))
  useLayoutEffect(() => {
    host.className = 'table-tools'
    cell.append(host)
    return () => host.remove()
  }, [cell, host])
  return createPortal(<>
    {first && <button type="button" className="column-trigger tool-button" data-custom={changed} onClick={open}
      aria-label="Columns" aria-haspopup="dialog" title="Columns"><Columns3 size={16} /></button>}
    <span className="column-grip" aria-hidden="true" title="Drag to resize" />
  </>, host)
}

function bindHeaders({ sheet, layout, apply }: Controls, preview: (next: Layout) => void) {
  const head = sheet.table.tHead!
  let drag: { source: HTMLTableCellElement; x: number; width: number; sizing: boolean; pointer: number } | undefined
  let drop: HTMLTableCellElement | undefined
  function begin(event: PointerEvent) {
    if (drag || event.button !== 0 || !event.isPrimary || !(event.target instanceof Element)) return
    const cell = event.target.closest('th')
    if (!(cell instanceof HTMLTableCellElement) || event.target.closest('button,a,input,select,[role=button]')) return
    const sizing = event.target.matches('.column-grip')
    if (!sizing && event.pointerType === 'touch') return
    drag = { source: cell, x: event.clientX, width: cell.offsetWidth, sizing, pointer: event.pointerId }
    head.setPointerCapture(event.pointerId)
    head.dataset.drag = sizing ? 'resize' : 'move'
    event.preventDefault()
  }
  function next(event: PointerEvent) {
    if (!drag || drag.pointer !== event.pointerId) return
    const id = drag.source.cellIndex
    if (drag.sizing) return resize(layout, id, drag.width + event.clientX - drag.x)
    const target = document.elementFromPoint(event.clientX, event.clientY)?.closest('th')
    if (target instanceof HTMLTableCellElement && head.contains(target) && target !== drag.source) {
      drop = target
      target.dataset.drop = ''
      return move(layout, id, target.cellIndex)
    }
  }
  function track(event: PointerEvent) {
    if (!drag) return
    clearDrop()
    const candidate = next(event)
    if (drag.sizing && candidate) preview(candidate)
  }
  function clearDrop() {
    if (drop) delete drop.dataset.drop
    drop = undefined
  }
  function finish(event: PointerEvent) {
    if (!drag || drag.pointer !== event.pointerId) return
    clearDrop()
    const candidate = event.type === 'pointerup' && event.clientX !== drag.x ? next(event) : undefined
    if (candidate) apply(candidate)
    else if (drag.sizing) preview(layout)
    clearDrop()
    delete head.dataset.drag
    drag = undefined
  }
  head.addEventListener('pointerdown', begin)
  head.addEventListener('pointermove', track)
  head.addEventListener('pointerup', finish)
  head.addEventListener('lostpointercapture', finish)
  return () => {
    clearDrop()
    delete head.dataset.drag
    head.removeEventListener('pointerdown', begin)
    head.removeEventListener('pointermove', track)
    head.removeEventListener('pointerup', finish)
    head.removeEventListener('lostpointercapture', finish)
  }
}

function ManagedTable({ sheet }: { sheet: Sheet }) {
  const scope = useId().replace(/[^a-zA-Z0-9_-]/g, '')
  const [layout, setLayout] = useState(() => restore(sheet))
  const [open, setOpen] = useState(false)
  const [error, setError] = useState(false)
  const [preview, setPreview] = useState<Layout>()
  const first = layout.order.find(id => !layout.hidden.includes(id))
  const current = preview ?? layout
  const apply = useCallback((next: Layout) => {
    setPreview(undefined)
    setLayout(next)
    setError(!store(sheet, next))
  }, [sheet])
  useLayoutEffect(() => {
    const table = sheet.table
    table.dataset.columns = scope
    return () => { delete table.dataset.columns; delete table.dataset.arranged }
  }, [sheet.table, scope])
  useLayoutEffect(() => {
    sheet.table.toggleAttribute('data-arranged', customized(current))
  }, [sheet.table, current])
  useLayoutEffect(() => bindHeaders({ sheet, layout, apply }, setPreview), [sheet, layout, apply])
  return <>
    {createPortal(<style>{columnStyles('table[data-columns="' + scope + '"]', sheet, current)}</style>, document.head)}
    {sheet.headers.map((cell, i) => <Header key={i} cell={cell} first={i === first} open={() => setOpen(true)} changed={!isDefaultLayout(sheet, layout)} />)}
    {open && <ColumnDialog sheet={sheet} layout={layout} apply={apply} close={() => setOpen(false)} error={error} />}
  </>
}

export function TableTools(): ReactElement {
  const [sheets, setSheets] = useState<Sheet[]>([])
  useEffect(installNumericKeys, [])
  useLayoutEffect(() => watchSheets(setSheets), [])
  return <>{sheets.map(sheet => createPortal(<ManagedTable sheet={sheet} />, sheet.table, sheet.instance))}</>
}
