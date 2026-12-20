import { Check, MoreHorizontal, Palette, Pencil, Plus, Trash2, X } from 'lucide-react'
import { useRef, useState } from 'react'
import { useDismissableLayer } from '../../hooks/use-dismissable-layer'
import { useReviewStore, type ReviewTagColor, type ReviewTagGroup, type ReviewTag } from '../../store/review-store'
import { SaveStatus } from '../review/SaveStatus'

import { reviewTagColors } from '../review/tag-colors'

function TagColorPicker({ tag, change }: { tag: ReviewTag; change: (color: ReviewTagColor) => void }) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  useDismissableLayer({ open, layerRef: ref, onDismiss: reason => {
    setOpen(false)
    if (reason === 'escape') trigger.current?.focus()
  } })
  return <div ref={ref} className="relative">
    <button type="button" ref={trigger} onClick={() => setOpen(!open)} className="tool-button" aria-label={'Choose ' + tag.name + ' color'} aria-haspopup="dialog" aria-expanded={open} title="Choose color"><Palette size={15} /></button>
    {open && <div role="dialog" aria-label={'Color for ' + tag.name} className="absolute right-0 top-full z-40 w-56 rounded-panel border border-line-strong bg-surface-1 p-2 shadow-overlay">
      <div role="radiogroup" aria-label={'Available colors for ' + tag.name} className="grid grid-cols-2 gap-1">
        {reviewTagColors.map(({ id: color, className, label }) => <button key={color} type="button" role="radio" aria-checked={tag.color === color}
          onClick={() => { change(color); setOpen(false); trigger.current?.focus() }}
          className="flex min-h-(--ui-button) items-center gap-2 rounded-control px-2 text-left text-ui-table text-muted hover:bg-surface-3 aria-checked:bg-surface-3 aria-checked:text-ink">
          <span className={'size-3 shrink-0 rounded-full ' + className} />{label}
          {tag.color === color && <Check size={14} className="ml-auto shrink-0 text-active-bright" />}
        </button>)}
      </div>
    </div>}
  </div>
}

function TagRow({ group, tag }: { group: string; tag: ReviewTag }) {
  const update = useReviewStore(s => s.updateTag)
  const remove = useReviewStore(s => s.deleteTag)
  const [editing, edit] = useState(false)
  const color = reviewTagColors.find(item => item.id === tag.color)
  return <li className="flex min-h-(--ui-row) items-center gap-2 border-b border-line py-1 last:border-none">
    {color && <span role="img" aria-label={color.label} className={'size-2.5 shrink-0 rounded-full ' + color.className} />}
    {editing ? <input autoFocus defaultValue={tag.name} onBlur={event => { update(group, tag.id, { name: event.target.value }); edit(false) }}
      onKeyDown={event => {
        if (event.key === 'Enter') event.currentTarget.blur()
        if (event.key === 'Escape') { event.stopPropagation(); event.currentTarget.value = tag.name; edit(false) }
      }} aria-label={'Rename ' + tag.name} className="field-input min-w-0 flex-1" />
      : <span className="flex-1 truncate text-ui-body" title={tag.name}>{tag.name}</span>}
    <div className="flex shrink-0 items-center">
      <TagColorPicker tag={tag} change={color => update(group, tag.id, { color })} />
      <button type="button" onClick={() => edit(true)} className="tool-button" aria-label={'Rename ' + tag.name}><Pencil size={14} /></button>
      <button type="button" onClick={() => { if (window.confirm('Delete ' + tag.name + ' from all reviews?')) remove(group, tag.id) }}
        className="tool-button hover:text-loss-bright" aria-label={'Delete ' + tag.name}><Trash2 size={14} /></button>
    </div>
  </li>
}

function Group({ group }: { group: ReviewTagGroup }) {
  const add = useReviewStore(s => s.addTag)
  const rename = useReviewStore(s => s.renameTagGroup)
  const remove = useReviewStore(s => s.deleteTagGroup)
  const [adding, setAdding] = useState(false)
  const [menu, setMenu] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useDismissableLayer({ open: menu, layerRef: ref, onDismiss: () => setMenu(false) })
  return <article className="min-w-0 border-t border-line-strong">
    <header className="flex items-center gap-2 border-b border-line py-2">
      <input key={group.name} aria-label={'Rename ' + group.name + ' tag group'} defaultValue={group.name}
        onBlur={event => {
          const name = event.currentTarget.value.trim() || group.name
          event.currentTarget.value = name
          if (name !== group.name) rename(group.id, name)
        }} onKeyDown={event => {
          if (event.key === 'Enter') event.currentTarget.blur()
          if (event.key === 'Escape') { event.stopPropagation(); event.currentTarget.value = group.name; event.currentTarget.blur() }
        }} className="min-h-(--ui-button) min-w-0 flex-1 rounded-control bg-transparent text-ui-title font-semibold hover:bg-surface-2" />
      <button type="button" className="secondary-button" onClick={() => setAdding(true)}><Plus size={14} />Tag</button>
      <div className="relative" ref={ref}>
        <button type="button" onClick={() => setMenu(!menu)} aria-label={'More options for ' + group.name} aria-expanded={menu} className="tool-button"><MoreHorizontal size={16} /></button>
        {menu && <div role="menu" className="absolute right-0 top-full z-20 w-40 rounded-control border border-line-strong bg-surface-2 p-1 shadow-overlay">
          <button type="button" role="menuitem" onClick={() => { if (window.confirm('Delete the group and its tags from all reviews?')) remove(group.id); setMenu(false) }}
            className="flex min-h-(--ui-button) w-full items-center gap-2 rounded-control px-2 text-ui-body text-loss-bright hover:bg-loss/10"><Trash2 size={14} />Delete group</button>
        </div>}
      </div>
    </header>
    {adding && <form className="flex gap-1 py-2" onSubmit={event => {
      event.preventDefault()
      const name = String(new FormData(event.currentTarget).get('name')).trim()
      if (name) { add(group.id, name, 'blue'); setAdding(false) }
    }}>
      <input autoFocus name="name" required pattern=".*\S.*" placeholder="Tag name" aria-label={'New tag in ' + group.name} className="field-input min-w-0 flex-1" />
      <button type="submit" className="tool-button" aria-label="Add tag"><Check size={16} /></button>
      <button type="button" onClick={() => setAdding(false)} className="tool-button" aria-label="Cancel"><X size={16} /></button>
    </form>}
    <ul>{group.tags.map(tag => <TagRow key={tag.id} tag={tag} group={group.id} />)}</ul>
    {!group.tags.length && !adding && <button type="button" onClick={() => setAdding(true)} className="flex items-center gap-2 py-4 text-ui-body text-active-bright"><Plus size={15} />Add the first tag</button>}
  </article>
}

export function TagsSettings() {
  const groups = useReviewStore(s => s.tagGroups)
  const add = useReviewStore(s => s.addTagGroup)
  const [query, setQuery] = useState('')
  const search = query.trim().toLowerCase()
  const filtered = !search ? groups : groups.filter(group => group.name.toLowerCase().includes(search) || group.tags.some(tag => tag.name.toLowerCase().includes(search)))
  return <section className="p-4 sm:p-6">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="text-ui-section font-semibold">Tag groups</h2>
      <SaveStatus />
    </div>
    <p className="mt-1 text-ui-body text-muted">Select a group name to rename it. A trade can use several tags from each group.</p>
    <div className="my-4 flex flex-wrap items-center justify-between gap-3">
      <input type="search" aria-label="Search tag groups" value={query} onChange={event => setQuery(event.target.value)} className="field-input w-72 max-w-full" placeholder="Search groups or tags" />
      <button type="button" onClick={() => { setQuery(''); add('New tag group') }} className="primary-button"><Plus size={15} />New group</button>
    </div>
    <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,19rem),1fr))] gap-6">{filtered.map(group => <Group key={group.id} group={group} />)}</div>
    {!filtered.length && <p className="border-t border-line py-8 text-center text-ui-body text-muted" role="status">{groups.length ? 'No matching tags. Try a different search.' : 'No tag groups yet. Create a group to label your trades.'}</p>}
  </section>
}
