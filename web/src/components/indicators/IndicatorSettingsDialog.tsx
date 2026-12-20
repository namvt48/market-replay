import { ChevronDown, ChevronRight, X } from 'lucide-react'
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import type { ActiveIndicator, IndicatorDescriptor, IndicatorInputValue } from '../../api/types'
import { mergeIndicatorInputs, textSizeField, textSizePercent } from '../../replay/indicator-input-settings'
import { uiText } from '../../locale/text'
import { changeStudyTemplate, DEFAULT_STUDY_TEMPLATE, studyTemplates } from '../../replay/indicator-templates'
import { preferenceStorage } from '../../store/preference-sync'
import { IndicatorSettingsField } from './IndicatorSettingsField'
import { displayedValue, editStudyValue, studyGroups } from './indicator-parameters'
import './indicator-controls.css'

const tabs = ['Inputs', 'Style', 'Visibility'] as const
type Tab = typeof tabs[number]
function sectionTab(group: string): Tab {
  if (group === 'Visibility') return 'Visibility'
  return /^(?:look|lines?|style|colou?rs?|appearance|display|labels?|text|watermark|candle style)\b/i.test(group) ? 'Style' : 'Inputs'
}

type Inputs = Record<string, IndicatorInputValue>
interface Props {
  indicator: ActiveIndicator
  descriptor: IndicatorDescriptor
  onApply: (inputs: Inputs) => void
  onVisibility?: (visible: boolean) => void
  onClose: () => void
  portalTarget?: HTMLElement
}
function groupKey(scriptId: string, group: string) {
  return 'market-replay:study-section:' + JSON.stringify([scriptId, group])
}

export function IndicatorSettingsDialog({ indicator, descriptor, onApply, onVisibility, onClose, portalTarget = document.body }: Props) {
  const tabsId = useId()
  const body = useRef<HTMLDivElement>(null)
  const presetSelect = useRef<HTMLSelectElement>(null)
  const search = useRef<HTMLInputElement>(null)
  const [original] = useState(() => ({ inputs: indicator.inputs, visible: indicator.visible }))
  const defaults = useMemo(() => Object.fromEntries(descriptor.inputs.map(d => [d.key, d.default])) as Inputs, [descriptor])
  const [draft, setDraft] = useState<Inputs>(() => ({ ...defaults, ...indicator.inputs }))
  const [visible, setVisible] = useState(indicator.visible)
  const changedInputs = useRef(false)
  const [q, setQ] = useState('')
  const [fieldRevision, setFieldRevision] = useState(0)
  const [templates, setTemplates] = useState(() => studyTemplates(descriptor.id))
  const [templateAction, setTemplateAction] = useState<'save' | 'delete' | null>(null)
  const [templateName, setTemplateName] = useState('')
  const groups = useMemo(() => studyGroups(descriptor, draft), [descriptor, draft])
  const periodPresets = descriptor.inputs.some(f => f.presetValues) ? descriptor.inputs.find(f => f.key === 'preset')?.options : undefined
  const [shut, setShut] = useState(() => new Set([...groups.keys()].filter(g => preferenceStorage.getItem(groupKey(descriptor.id, g)) === 'closed')))
  const [tab, setTab] = useState<Tab>(() => [...groups.keys()].some(g => sectionTab(g) === 'Inputs') ? 'Inputs'
    : 'Style')
  const query = q.trim().toLowerCase()
  const sizeLabel = uiText(textSizeField.label)
  const showSize = query ? [sizeLabel, textSizeField.label, 'text size', 'Style'].some(s => s.toLowerCase().includes(query)) : tab === 'Style'
  const shown = [...groups].filter(([group]) => query || sectionTab(group) === tab)
    .map(([group, fields]) => ({ group, fields: !query || group.toLowerCase().includes(query) ? fields
      : fields.filter(f => f.label.toLowerCase().includes(query)) })).filter(g => g.fields.length)
  const visibility = <label className="tv-study-visible"><input type="checkbox" checked={visible} disabled={!onVisibility}
    onChange={e => show(e.target.checked)} />Visible</label>
  const showVisibility = !query ? tab === 'Visibility' : 'visibility visible'.includes(query)
  function selectTab(next: Tab) {
    setQ('')
    setTab(next)
    body.current?.scrollTo?.(0, 0)
  }
  function navigateTabs(e: KeyboardEvent<HTMLDivElement>) {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return
    e.preventDefault()
    const index = e.key === 'Home' ? 0 : e.key === 'End' ? tabs.length - 1
      : (tabs.indexOf(tab) + (e.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length
    selectTab(tabs[index])
    e.currentTarget.querySelectorAll<HTMLButtonElement>('[role=tab]')[index]?.focus()
  }

  useEffect(() => {
    const previous = portalTarget.ownerDocument.activeElement as HTMLElement | null
    search.current?.focus()
    return () => previous?.focus?.()
  }, [portalTarget])

  function closePrompt() {
    setTemplateAction(null)
    queueMicrotask(() => presetSelect.current?.focus())
  }
  const preview = (inputs: Inputs) => { changedInputs.current = true; setDraft(inputs); onApply(inputs) }
  const show = (v: boolean) => { if (onVisibility && v !== visible) { setVisible(v); onVisibility(v) } }
  const cancel = () => {
    if (templateAction) { closePrompt(); return }
    if (changedInputs.current) onApply(original.inputs)
    if (visible !== original.visible) onVisibility?.(original.visible)
    onClose()
  }
  const toggle = (group: string) => {
    if (query) return
    const next = new Set(shut)
    if (next.has(group)) next.delete(group); else next.add(group)
    setShut(next)
    preferenceStorage.setItem(groupKey(descriptor.id, group), next.has(group) ? 'closed' : 'open')
  }
  const keys = (e: KeyboardEvent<HTMLFormElement>) => {
    e.stopPropagation()
    if (e.key === 'Escape') { e.preventDefault(); cancel(); return }
    if (e.key !== 'Tab') return
    const focusables = e.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), select:not(:disabled)')
    const first = focusables[0], last = focusables[focusables.length - 1], active = portalTarget.ownerDocument.activeElement
    if (e.shiftKey && active === first) { e.preventDefault(); last.focus() }
    else if (!e.shiftKey && active === last) { e.preventDefault(); first.focus() }
  }
  const chooseTemplate = (choice: string) => {
    if (choice.startsWith('period:')) { preview({ ...draft, preset: choice.slice(7) }); setFieldRevision(v => v + 1); return }
    if (choice === 'save') { setTemplateName('My style'); setTemplateAction('save'); return }
    if (choice === 'default') { setTemplates(changeStudyTemplate(descriptor.id, DEFAULT_STUDY_TEMPLATE, draft)); return }
    const name = choice.slice(2)
    if (choice.startsWith('d:')) { setTemplateName(name); setTemplateAction('delete'); return }
    const selected = templates.get(name)
    if (selected) { preview(mergeIndicatorInputs(descriptor, selected)); setFieldRevision(v => v + 1) }
  }
  return createPortal(<div className="tv-study-backdrop" onMouseDown={e => { if (e.target === e.currentTarget) cancel() }}>
    <form role="dialog" aria-modal="true" aria-label={indicator.name + ' settings'} onKeyDown={keys}
      className={templateAction ? 'tv-study-dialog tv-study-prompt' : 'tv-study-dialog'} onSubmit={e => {
        e.preventDefault()
        if (!templateAction) { onClose(); return }
        const name = templateName.trim()
        if (!name) return
        setTemplates(changeStudyTemplate(descriptor.id, name, templateAction === 'save' ? draft : undefined)); closePrompt()
      }}>
      {templateAction ? <><header>{templateAction === 'save' ? 'Template name' : 'Delete template “' + templateName + '”?'}</header>
        {templateAction === 'save' && <input className="field-input" autoFocus required aria-label="Template name" value={templateName} onFocus={e => e.target.select()} onChange={e => setTemplateName(e.target.value)} />}
        <footer><span className="tv-study-grow"/><button type="button" autoFocus={templateAction === 'delete'} className="secondary-button" onClick={cancel}>Cancel</button><button className="primary-button" disabled={!templateName.trim()} type="submit">{templateAction === 'save' ? 'Save' : 'Delete'}</button></footer></> : <>
        <header><h2>Settings — {indicator.name}</h2><button type="button" className="tool-button" onClick={cancel} aria-label="Close indicator settings"><X size={20} aria-hidden="true" /></button></header>
        <div className="tv-study-strip">
          <div role="tablist" aria-label="Indicator settings" onKeyDown={navigateTabs}>
            {tabs.map(name => <button type="button" role="tab" key={name} id={tabsId + name}
              aria-controls={tabsId + 'panel'} aria-selected={tab === name} tabIndex={tab === name ? 0 : -1}
              onClick={() => selectTab(name)}>{name}</button>)}
          </div>
          {!showVisibility && visibility}
        </div>
        <div className="tv-study-search"><input ref={search} className="field-input" aria-label="Search settings" type="search" placeholder="Search all settings" value={q}
          onChange={e => { setQ(e.target.value); body.current?.scrollTo?.(0, 0) }} /></div>
        <div className="tv-study-body" ref={body} id={tabsId + 'panel'} role="tabpanel" aria-labelledby={tabsId + tab}>
          {query && <p role="status">Results across all tabs</p>}
          {showVisibility && <section className="tv-study-field"><span>{onVisibility ? 'Show on this chart' : 'Visibility is controlled by the chart.'}</span>{visibility}</section>}
          {showSize && <IndicatorSettingsField key={fieldRevision} descriptor={{ ...textSizeField, label: sizeLabel }}
            value={textSizePercent(draft)} onChange={value => preview({ ...draft, [textSizeField.key]: value })} />}
          {shown.map(({ group, fields }) => {
            const open = !!query || !shut.has(group)
            return <section key={group}><button type="button" className="tv-study-heading" aria-label={group} aria-expanded={open} disabled={!!query} onClick={() => toggle(group)}>{open ? <ChevronDown size={20} aria-hidden="true" /> : <ChevronRight size={20} aria-hidden="true" />} {group}</button>
              {open && <div key={fieldRevision}>{fields.map(d => <IndicatorSettingsField key={d.key} descriptor={d} value={displayedValue(d, draft)} onChange={v => preview(editStudyValue(descriptor, draft, d, v))} />)}</div>}
            </section>
          })}
          {!shown.length && !showVisibility && !showSize && <p>{query ? 'Nothing matches “' + q.trim() + '”.' : 'This indicator has no adjustable inputs.'}</p>}
        </div>
        <div className="tv-study-hint">Live preview · Cancel restores the previous settings.</div>
        <footer><button type="button" className="secondary-button" onClick={() => { preview({ ...defaults }); show(true); setFieldRevision(v => v + 1) }}>Reset defaults</button>
          <select ref={presetSelect} className="field-input" aria-label="Indicator template" value="" onChange={e => chooseTemplate(e.target.value)}>
            <option value="">Presets</option><option value="save">Save as preset…</option><option value="default">Save as default for new ones</option>
            {periodPresets && <optgroup label="Period presets">{periodPresets.map(n => <option key={n} value={'period:' + n}>{n}{n === draft.preset ? ' ✓' : ''}</option>)}</optgroup>}
            {[...templates.keys()].map(n => <option key={n} value={'t:' + n}>{n}</option>)}
            {!!templates.size && <optgroup label="Delete">{[...templates.keys()].map(n => <option key={n} value={'d:' + n}>Delete {n}</option>)}</optgroup>}
          </select><span className="tv-study-grow"/><button type="button" className="secondary-button" onClick={cancel}>Cancel</button><button type="submit" className="primary-button">Ok</button>
        </footer></>}
    </form></div>, portalTarget)
}
