import { preferenceStorage } from '../../store/preference-sync'

export interface Sheet {
  table: HTMLTableElement
  headers: HTMLTableCellElement[]
  names: string[]
  title: string
  sessions: boolean
  key: string
  instance: number
}

export interface Layout {
  order: number[]
  hidden: number[]
  widths: Record<number, number>
}

// Restrict enhancements to data grids. Working orders, chart internals and
// challenge controls must keep their dedicated layout and interaction model.
const sessions = '[aria-labelledby="session-manager-title"] table'
const targets = [sessions, '.lab-ledger > table', '.lab-scroll .lab-table > table',
  '.journal-dialog .lab-table > table', 'table.analytics-table', '#analytics-panel table',
  'section:has(> div > #deleted-sessions-title) > div > table', '[role="region"] > table.table-fixed',
].join(',')

let instance = 0
function describe(table: HTMLTableElement): Sheet | undefined {
  const head = table.tHead
  if (!head || head.rows.length !== 1) return
  const headers = Array.from(head.rows[0].cells)
  if (headers.length < 2 || headers.some(cell => cell.colSpan !== 1 || cell.rowSpan !== 1)) return
  const names = headers.map((cell, i) => cell.textContent?.trim() || String(i + 1))
  const manager = table.matches(sessions)
  const title = table.getAttribute('aria-label') || table.caption?.textContent || 'Deleted sessions'
  // Persist position indices, never values from user-authored tags or notes. A
  // changed schema (e.g. hidden outcomes) must not inherit another view's order.
  const signature = manager ? 'sessions:' + names.length : JSON.stringify([title, names])
  let hash = 0
  for (let i = 0; i < signature.length; i++) hash = Math.imul(31, hash) + signature.charCodeAt(i) | 0
  return { table, headers, names, title, sessions: manager, key: 'market-replay:columns:v1:' + hash.toString(36), instance: ++instance }
}

export function watchSheets(update: (sheets: Sheet[]) => void): () => void {
  const sheets = new Map<HTMLTableElement, Sheet>()
  function refresh(table: HTMLTableElement): boolean {
    const old = sheets.get(table)
    const next = table.isConnected && table.matches(targets) ? describe(table) : undefined
    if (!next) return sheets.delete(table)
    if (old && old.key === next.key && old.title === next.title && old.headers.every((h, i) =>
      h === next.headers[i] && old.names[i] === next.names[i] && h.querySelector('.table-tools'))) return false
    sheets.set(table, next)
    return true
  }
  document.querySelectorAll<HTMLTableElement>(targets).forEach(refresh)
  if (sheets.size) update([...sheets.values()])
  const observer = new MutationObserver(records => {
    const changed = new Set<HTMLTableElement>()
    for (const { target, addedNodes } of records) {
      if (target instanceof HTMLTableElement) changed.add(target)
      for (const node of addedNodes) {
        if (node instanceof HTMLTableElement) changed.add(node)
        else if (node instanceof HTMLElement && node.childElementCount && !(node instanceof HTMLTableRowElement)) {
          node.querySelectorAll('table').forEach(table => changed.add(table))
        }
      }
    }
    for (const table of sheets.keys()) if (!table.isConnected) changed.add(table)
    if (changed.size) reconcile(changed)
  })
  // Observe text only inside managed headers, not charts, clocks or live data.
  const headers = new MutationObserver(records => {
    const changed = new Set<HTMLTableElement>()
    for (const record of records) {
      const node = record.target instanceof Element ? record.target : record.target.parentElement
      const table = node?.closest('table')
      if (table && !node?.closest('.table-tools')) changed.add(table)
    }
    if (changed.size) reconcile(changed)
  })
  function reconcile(changed: Set<HTMLTableElement>) {
    let dirty = false
    for (const table of changed) if (refresh(table)) dirty = true
    if (!dirty) return
    watchHeaders()
    update([...sheets.values()])
  }
  function watchHeaders() {
    headers.disconnect()
    for (const table of sheets.keys()) {
      headers.observe(table.tHead!, { childList: true, subtree: true, characterData: true })
      headers.observe(table, { attributes: true, attributeFilter: ['aria-label'] })
    }
  }
  watchHeaders()
  observer.observe(document.body, { childList: true, subtree: true })
  return () => { observer.disconnect(); headers.disconnect() }
}

export function defaults(sheet: Sheet): Layout {
  const order = sheet.names.map((_, i) => i)
  const hidden = order.filter(i => sheet.headers[i].hasAttribute('data-secondary'))
  return { order, widths: {}, hidden }
}

export const minWidth = 72
export const maxWidth = 960

export function restore(sheet: Sheet): Layout {
  const fallback = defaults(sheet)
  try {
    const saved: unknown = JSON.parse(preferenceStorage.getItem(sheet.key) ?? 'null')
    if (!saved || typeof saved !== 'object' || !('order' in saved && 'hidden' in saved && 'widths' in saved)) return fallback
    const { order, hidden, widths } = saved
    const isList = (items: unknown): items is number[] => Array.isArray(items) && items.length <= sheet.names.length
      && items.every(i => fallback.order.includes(i)) && new Set(items).size === items.length
    if (!isList(order) || order.length !== sheet.names.length || !isList(hidden) || hidden.length >= order.length) return fallback
    if (!widths || typeof widths !== 'object' || Array.isArray(widths)) return fallback
    const validWidths: Record<number, number> = {}
    for (const [key, width] of Object.entries(widths)) {
      if (!order.includes(Number(key)) || !Number.isInteger(width) || width < minWidth || width > maxWidth) return fallback
      validWidths[Number(key)] = width
    }
    return { order, hidden, widths: validWidths }
  } catch {
    console.warn('Unable to load table columns.')
    return fallback
  }
}

export function customized(layout: Layout): boolean {
  return !!layout.hidden.length || !!Object.keys(layout.widths).length || layout.order.some((id, index) => id !== index)
}

export function isDefaultLayout(sheet: Sheet, layout: Layout): boolean {
  const { hidden } = defaults(sheet)
  return !Object.keys(layout.widths).length && layout.order.every((id, index) => id === index)
    && layout.hidden.length === hidden.length && hidden.every(id => layout.hidden.includes(id))
}

export function store(sheet: Sheet, layout: Layout): boolean {
  try {
    const value = isDefaultLayout(sheet, layout) ? null : JSON.stringify(layout)
    if (value) preferenceStorage.setItem(sheet.key, value)
    else preferenceStorage.removeItem(sheet.key)
    return preferenceStorage.getItem(sheet.key) === value
  } catch {
    return false
  }
}

export function move(layout: Layout, id: number, target: number): Layout {
  const order = layout.order.filter(item => item !== id)
  order.splice(layout.order.indexOf(target), 0, id)
  return { ...layout, order }
}

export function resize(layout: Layout, id: number, width: number): Layout {
  const px = Math.round(Math.max(minWidth, Math.min(maxWidth, width)))
  return { ...layout, widths: { ...layout.widths, [id]: px } }
}

// CSS placement keeps every original cell, event handler, accessible name and
// header association in place. New rows immediately pick up the same rules.
export function columnStyles(scope: string, sheet: Sheet, layout: Layout): string {
  const visible = layout.order.filter(id => !layout.hidden.includes(id))
  const cell = scope + ' > :is(thead,tbody,tfoot) > tr > '
  const trigger = scope + ' > thead > tr > :nth-child(' + (visible[0] + 1) + ') { padding-inline-start: calc(var(--ui-icon) + 8px) }'
  if (!customized(layout)) return trigger
  const tracks = visible.map(id => layout.widths[id] ? layout.widths[id] + 'px' : 'auto')
  const css = [trigger, scope + ' { grid-template-columns: ' + tracks.join(' ') + ' }']
  for (const id of layout.order) {
    const position = visible.indexOf(id)
    const size = layout.widths[id] ? ';min-width:0;max-width:none;white-space:normal;overflow-wrap:anywhere;overflow:auto' : ''
    const style = position < 0 ? 'display:none' : 'grid-column:' + (position + 1) + size
    css.push(cell + ':nth-child(' + (id + 1) + '):not([colspan]) { ' + style + ' }')
  }
  if (sheet.sessions) {
    // A sealed or private row has ONE combined metric cell and then Actions.
    // Never stretch its label over an unrelated column after reordering.
    const metric = (id: number) => id >= 4 && id <= 6
    const start = visible.findIndex(metric)
    const end = visible.findIndex((id, i) => i > start && !metric(id))
    const span = start < 0 ? 'display:none' : 'grid-column:' + (start + 1) + '/' + (end < 0 ? -1 : end + 1)
    css.push(cell + '[colspan="3"] { ' + span + ' }')
    const actions = visible.indexOf(7)
    const style = actions < 0 ? 'display:none' : 'display:block;grid-column:' + (actions + 1)
    css.push(cell + 'td[colspan="3"] + td:last-child:not([colspan]) { ' + style + ' }')
  }
  return css.join('\n')
}
