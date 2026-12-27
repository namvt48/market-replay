import { Copy, FilePlus2, Star, Trash2 } from 'lucide-react'
import { useMemo, useState } from 'react'
import { useWorkspaceSettingsStore, type JournalTemplate } from '../../store/workspace-settings-store'
import { SettingRow, SettingsPage } from './Controls'

export function JournalSettings() {
  const [editing, edit] = useState<string | null>(null)
  const templates = useWorkspaceSettingsStore(state => state.journalTemplates)
  const add = useWorkspaceSettingsStore(state => state.addTemplate)
  const update = useWorkspaceSettingsStore(state => state.updateTemplate)
  const rubric = templates.find(item => item.name === 'Execution grading')
  function openRubric() {
    if (rubric) { edit(rubric.id); return }
    const id = add()
    update(id, { name: 'Execution grading', body: '## Execution grade\n- Did the entry follow the setup?\n- Was risk within plan?\n- Did I follow the exit rules?\n\n## Reason for the grade\n\n## Next adjustment\n' })
    edit(id)
  }
  if (editing) return <TemplatesSettings initialId={editing} />
  return <SettingsPage title="Journal" description="Use tag groups to classify trades and templates to structure your notes.">
    <SettingRow label="Execution grades" detail="Assign a grade in trade review or after a close. Select it again to clear it. The scale is fixed for all reviews.">
      <span className="text-ui-control font-semibold">A · B · C · F</span>
    </SettingRow>
    <SettingRow label="Grading checklist" detail="Use a reusable template for entry, risk and exit checks. Apply it to an empty journal note before grading.">
      <button type="button" className="secondary-button" onClick={openRubric}>{rubric ? 'Edit grading template' : 'Create grading template'}</button>
    </SettingRow>
  </SettingsPage>
}

function Editor({ template, select }: { template: JournalTemplate; select: (id: string | null) => void }) {
  const duplicate = useWorkspaceSettingsStore(state => state.duplicateTemplate)
  const update = useWorkspaceSettingsStore(state => state.updateTemplate)
  const remove = useWorkspaceSettingsStore(state => state.deleteTemplate)
  const [name, setName] = useState(template.name)
  const [confirm, ask] = useState(false)
  function commitName() {
    if (name.trim() && name.trim() !== template.name) update(template.id, { name })
    setName(name.trim() || template.name)
  }
  return <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-4 p-4">
    <div className="flex flex-wrap items-center gap-2">
      <input aria-label="Template name" className="field-input min-w-0 flex-[1_1_10rem] font-semibold" value={name}
        onChange={event => setName(event.currentTarget.value)} onBlur={commitName}
        onKeyDown={event => {
          if (event.key === 'Enter') event.currentTarget.blur()
          if (event.key === 'Escape' && name !== template.name) { event.stopPropagation(); setName(template.name) }
        }} />
      <button type="button" aria-pressed={template.favorite} className="secondary-button aria-pressed:text-active-bright" onClick={() => update(template.id, { favorite: !template.favorite })}>
        <Star size={15} fill={template.favorite ? 'currentColor' : 'none'} />{template.favorite ? 'Favorited' : 'Favorite'}
      </button>
      <button type="button" onClick={() => { const id = duplicate(template.id); if (id) select(id) }} className="tool-button" aria-label="Duplicate template" title="Duplicate"><Copy size={15} /></button>
      <button type="button" onClick={() => ask(true)} className="tool-button hover:text-loss-bright" aria-label="Delete template" title="Delete"><Trash2 size={15} /></button>
    </div>
    {confirm && <div className="flex flex-wrap items-center gap-2 text-ui-table" role="group" aria-label="Confirm template deletion">
      <span className="mr-auto">Delete this template permanently?</span>
      <button type="button" className="secondary-button" onClick={() => ask(false)}>Cancel</button>
      <button type="button" className="secondary-button text-loss-bright" onClick={() => { remove(template.id); select(null) }}>Delete</button>
    </div>}
    <label className="flex min-h-56 flex-1 flex-col gap-2 text-ui-control font-medium">Template content
      <textarea value={template.body} onChange={event => update(template.id, { body: event.target.value })}
        className="field-input min-h-48 flex-1 resize-none p-4 text-ui-journal font-normal leading-relaxed" placeholder="Add prompts or a review checklist…" />
    </label>
    <p className="text-ui-table text-muted">Content saves automatically. Names save when you leave the field.</p>
  </div>
}

export function TemplatesSettings({ initialId }: { initialId?: string }) {
  const templates = useWorkspaceSettingsStore(state => state.journalTemplates)
  const add = useWorkspaceSettingsStore(state => state.addTemplate)
  const [query, setQuery] = useState('')
  const [selectedId, setSelectedId] = useState<string | null>(initialId ?? templates[0]?.id ?? null)
  const filtered = useMemo(() => {
    const search = query.trim().toLowerCase()
    return templates.filter(template => !search || (template.name + ' ' + template.body).toLowerCase().includes(search))
      .sort((a, b) => Number(b.favorite) - Number(a.favorite) || b.updatedAt - a.updatedAt)
  }, [query, templates])
  const selected = templates.find(template => template.id === selectedId) ?? filtered[0]
  const select = (id: string | null) => { setQuery(''); setSelectedId(id) }
  return <section aria-labelledby="templates-settings-title" className="flex min-h-full flex-col @min-[42rem]:h-full @min-[42rem]:min-h-[26rem] @min-[42rem]:flex-row">
    <aside className="flex w-full shrink-0 flex-col border-b border-line bg-surface-0 @min-[42rem]:w-64 @min-[42rem]:border-r @min-[42rem]:border-b-0">
      <div className="border-b border-line p-3">
        <div className="mb-3 flex items-center justify-between gap-2">
          <h2 id="templates-settings-title" className="text-ui-title font-semibold">Journal templates</h2>
          <button type="button" onClick={() => select(add())} className="tool-button" aria-label="New journal template" title="New journal template"><FilePlus2 size={16} /></button>
        </div>
        <input type="search" aria-label="Search templates" value={query} onChange={event => { setQuery(event.target.value); setSelectedId(null) }} className="field-input w-full" placeholder="Search templates" />
      </div>
      <div className="max-h-48 overflow-y-auto p-2 @min-[42rem]:min-h-0 @min-[42rem]:max-h-none @min-[42rem]:flex-1">
        {filtered.map(template => <button key={template.id} type="button" onClick={() => setSelectedId(template.id)} aria-pressed={selected?.id === template.id}
          className="mb-1 flex min-h-(--ui-row) w-full items-center gap-2 rounded-control px-3 text-left text-ui-body text-muted hover:bg-surface-2 aria-pressed:bg-[var(--ui-selection)] aria-pressed:text-active-bright">
          {template.favorite && <Star size={14} fill="currentColor" className="shrink-0" />}<span className="truncate">{template.name}</span>
        </button>)}
      </div>
    </aside>
    {selected ? <Editor key={selected.id} template={selected} select={select} /> : <div className="m-auto p-6 text-center">
      <p className="mb-4 text-ui-title font-medium">{templates.length ? 'No matching templates' : 'Create your first journal template'}</p>
      <button type="button" onClick={() => select(add())} className="primary-button"><FilePlus2 size={15} />New template</button>
    </div>}
  </section>
}
