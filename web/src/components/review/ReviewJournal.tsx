import { Camera, FileText, Plus, X } from 'lucide-react'
import { useRef, useState, type ReactElement } from 'react'
import { formatChartTime, type ChartTimezone } from '../../replay/chart-timezone'
import { captureActiveChart } from '../../review/capture-chart'
import { reviewDocumentKey, reviewTradeSnapshot, type ReviewTrade } from '../../review/types'
import { useReviewStore, type ReviewScreenshot } from '../../store/review-store'
import { useUiStore } from '../../store/ui-store'
import { useWorkspaceSettingsStore } from '../../store/workspace-settings-store'
import { InlineMarkdownEditor } from './InlineMarkdownEditor'
import { captureInspection } from './InspectionChart'
import { MarkdownPreview } from './MarkdownPreview'
import { ReviewDialog } from './ReviewLayout'

interface ImagePreview { src: string; alt: string }

interface TimelineProps {
  images: ReviewScreenshot[]
  timezone: ChartTimezone
  onOpen: (image: ImagePreview) => void
  onRemove: (id: string) => void
}

function ScreenshotTimeline({ images, timezone, onOpen, onRemove }: TimelineProps): ReactElement {
  const blind = useUiStore(s => s.blindReplay)
  return <ol aria-label="Screenshot timeline" className="flex shrink-0 gap-3 overflow-x-auto border-b border-line px-4 py-2">
    {images.map((item, index) => {
      const stamp = formatChartTime(item.capturedAt / 1000, timezone, !blind, true)
      const alt = 'Chart captured ' + stamp
      return <li key={item.id} className="relative w-40 shrink-0">
        <button type="button" className="block w-full cursor-zoom-in rounded-control text-muted hover:text-ink"
          onClick={() => onOpen({ src: item.dataUrl, alt })} aria-label={'View ' + alt}>
          <img src={item.dataUrl} alt={alt} className="h-16 w-full rounded-control border border-line-strong bg-chart object-contain" />
          <span className="mt-1 flex justify-between font-mono text-ui-meta"><span>#{index + 1}</span>{formatChartTime(item.capturedAt / 1000, timezone, false, true)}</span>
        </button>
        <button type="button" onClick={() => onRemove(item.id)} aria-label="Remove chart screenshot" title={'Remove screenshot ' + (index + 1)}
          className="absolute right-1 top-1 grid size-7 place-items-center rounded-control bg-surface-0 text-muted hover:text-loss-bright"><X size={15} /></button>
      </li>
    })}
  </ol>
}

interface CaptureProps { trade: ReviewTrade; inspect: boolean }

function CaptureButton({ trade, inspect }: CaptureProps): ReactElement {
  const [state, setState] = useState<'idle' | 'capturing' | 'error'>('idle')
  const addScreenshot = useReviewStore(s => s.addScreenshot)
  const unavailable = !inspect && (trade.sourceType === 'live' || location.pathname.startsWith('/research'))
  const screenshot = async (): Promise<void> => {
    setState('capturing')
    try {
      const key = reviewDocumentKey(trade.sourceType, trade.sourceId, trade.id)
      const dataUrl = inspect ? await captureInspection() : await captureActiveChart()
      addScreenshot(key, reviewTradeSnapshot(trade), { id: crypto.randomUUID(), dataUrl, capturedAt: Date.now() })
      setState('idle')
    } catch {
      setState('error')
    }
  }
  return <>
    <button type="button" disabled={state === 'capturing' || unavailable} onClick={() => void screenshot()}
      title={unavailable ? 'Open Inspect chart first' : inspect ? 'Save this inspection window' : 'Save the active replay chart'}
      className="secondary-button"><Camera size={16} />{state === 'capturing' ? 'Capturing…' : 'Screenshot chart'}</button>
    {state === 'error' && <span role="alert" className="text-ui-meta text-loss-bright">Chart capture failed. Make sure the chart is visible.</span>}
  </>
}

function standardTemplate(): string {
  return [
    '## Trade thesis', '',
    '- Setup:', '- Entry trigger:', '- Invalidation:', '',
    '## Execution review', '',
    '- What went well:', '- What to improve:', '',
  ].join('\n')
}

interface NoteProps extends CaptureProps { timezone: ChartTimezone }

function NoteActions({ disabled, onInsert, onReflect }: { disabled: boolean; onInsert: (value: string) => void; onReflect: () => void }): ReactElement {
  const templates = useWorkspaceSettingsStore(s => s.journalTemplates)
  const [choice, setChoice] = useState('')
  const template = templates.find(item => item.id === choice)
  const body = template ? template.body : standardTemplate()
  return <div className="flex shrink-0 flex-wrap items-center gap-2 border-t border-line px-4 py-2">
    <button type="button" onClick={onReflect} className="mr-auto inline-flex min-h-(--ui-button) items-center gap-1 text-ui-control font-medium text-active-bright hover:underline"><Plus size={16} />Add reflection</button>
    {templates.length > 0 && <select aria-label="Journal template" value={choice} disabled={disabled}
      className="field-input min-w-0 max-w-52 text-ellipsis font-sans disabled:opacity-60" onChange={event => setChoice(event.target.value)}>
      <option value="">Trade thesis</option>
      {templates.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
    </select>}
    <button type="button" className="secondary-button" disabled={disabled || !body.trim()}
      title={disabled ? 'Clear the note before applying a template.' : 'Apply the review template.'}
      onClick={() => onInsert(body)}><FileText size={15} />Template</button>
  </div>
}

export function ReviewJournal({ trade, timezone, inspect }: NoteProps): ReactElement {
  const key = reviewDocumentKey(trade.sourceType, trade.sourceId, trade.id)
  const doc = useReviewStore(s => s.documents[key])
  const blind = useUiStore(s => s.blindReplay)
  const setNote = useReviewStore(s => s.setNote)
  const removeScreenshot = useReviewStore(s => s.removeScreenshot)
  const [preview, setPreview] = useState(Boolean(doc?.note))
  const [image, setImage] = useState<ImagePreview | null>(null)
  const section = useRef<HTMLElement>(null)
  const note = doc?.note ?? ''
  const change = (value: string): void => {
    if (note !== value) setNote(key, reviewTradeSnapshot(trade), value)
  }
  const insert = (value: string): void => {
    setPreview(false)
    change(value)
    requestAnimationFrame(() => {
      const editor = section.current?.querySelector<HTMLElement>('[contenteditable="true"]')
      if (!editor) return
      editor.focus()
      window.getSelection()?.collapse(editor, editor.childNodes.length)
      editor.scrollTop = editor.scrollHeight
    })
  }
  const reflect = (): void => insert(note + (note ? '\n\n' : '') + '## Reflection\n\nNext time I will ')
  const tab = 'min-h-(--ui-button) rounded-control px-3 text-ui-control font-medium text-muted hover:text-ink aria-pressed:bg-active/15 aria-pressed:text-active-bright'
  return <>
    {!!doc?.screenshots.length && <ScreenshotTimeline images={doc.screenshots} timezone={timezone} onOpen={setImage} onRemove={id => removeScreenshot(key, id)} />}
    <section ref={section} className="flex min-h-fit flex-1 flex-col" aria-label="Markdown trade note">
      <header className="flex shrink-0 flex-wrap items-center gap-2 px-4 py-2">
        <h3 className="mr-auto text-ui-title font-semibold">Trade notes</h3>
        <CaptureButton trade={trade} inspect={inspect} />
        <div role="group" aria-label="Note mode" className="flex">
          <button type="button" onClick={() => setPreview(false)} aria-pressed={!preview} className={tab}>Write</button>
          <button type="button" onClick={() => setPreview(true)} aria-pressed={preview} className={tab}>Preview</button>
        </div>
      </header>
      <div className="h-20 grow px-4 py-2">
        {preview ? <div className="h-full overflow-auto [overflow-wrap:anywhere]" tabIndex={0}>
          {note ? <MarkdownPreview markdown={note} onImageOpen={setImage} /> : <p className="text-ui-journal text-muted">Nothing to preview yet.</p>}
        </div> : <InlineMarkdownEditor value={note} onChange={change} onImageOpen={setImage} />}
      </div>
      <div className="flex shrink-0 flex-wrap justify-between gap-x-2 px-4 pb-2 text-ui-meta text-muted">
        <span>Markdown supported · Paste images at the cursor</span>
        {doc && <span>Modified {formatChartTime(doc.updatedAt / 1000, timezone, !blind)}</span>}
      </div>
      <NoteActions disabled={!!note.trim()} onInsert={insert} onReflect={reflect} />
    </section>
    {image && <ReviewDialog layer="image" label="Image preview" onClose={() => setImage(null)}>
      <button type="button" onClick={() => setImage(null)} className="tool-button absolute right-2 top-2 bg-surface-0" aria-label="Close image preview"><X size={18} /></button>
      <img src={image.src} alt={image.alt} className="max-h-[90dvh] max-w-[94vw] object-contain" />
    </ReviewDialog>}
  </>
}
