import { type ReactElement } from 'react'
import { Check } from 'lucide-react'
import { reviewDocumentKey, reviewTradeSnapshot, type ReviewTrade, type ReviewTradeSnapshot } from '../../review/types'
import { useReviewStore, type ReviewTagColor, type TradeGrade } from '../../store/review-store'

interface GradeProps {
  trade: ReviewTradeSnapshot
  compact?: boolean
}

const grades: TradeGrade[] = ['A', 'B', 'C', 'F']

export function ExecutionGrade({ trade, compact }: GradeProps): ReactElement {
  const key = reviewDocumentKey(trade.sourceType, trade.sourceId, trade.id)
  const selected = useReviewStore(s => s.documents[key]?.grade)
  const setGrade = useReviewStore(s => s.setGrade)
  return <div role="group" aria-label="Trade execution grade" className={compact ? 'flex items-center gap-2' : 'space-y-2'}>
    <span className="text-ui-body font-medium">{compact ? 'Grade' : 'Execution grade'}</span>
    <div className="grid flex-1 grid-cols-4 gap-2">
      {grades.map(grade => <button key={grade} type="button" aria-pressed={selected === grade}
        onClick={() => setGrade(key, trade, selected === grade ? undefined : grade)}
        className="min-h-(--ui-button) rounded-control border border-line-strong bg-surface-0 text-ui-control font-semibold text-muted hover:bg-surface-2 hover:text-ink aria-pressed:border-active-bright aria-pressed:bg-active/15 aria-pressed:text-active-bright">
        {grade}
      </button>)}
    </div>
  </div>
}

const checks = ['Entry matched setup', 'Risk stayed within plan', 'Exit followed plan']
const moods = ['Calm', 'Focused', 'Anxious', 'Frustrated', 'FOMO', 'Fatigued']

interface ChoiceProps {
  trade: ReviewTrade
  title: string
  choices: string[]
  color: ReviewTagColor
  checklist?: boolean
}

// Post-trade observations are ordinary review tags, not edits to the entry plan.
function ReviewChoices({ trade, title, choices, color, checklist }: ChoiceProps): ReactElement {
  const key = reviewDocumentKey(trade.sourceType, trade.sourceId, trade.id)
  const group = useReviewStore(s => s.tagGroups.find(item => item.name.toLowerCase() === title.toLowerCase()))
  const assignment = useReviewStore(s => group && s.documents[key]?.tagAssignments[group.id])
  const selected = Array.isArray(assignment) ? assignment : assignment ? [assignment] : []
  const toggle = (name: string, id?: string): void => {
    const store = useReviewStore.getState()
    const groupId = group?.id ?? store.addTagGroup(title)
    const tagId = id ?? store.addTag(groupId, name, color)
    store.assignTag(key, reviewTradeSnapshot(trade), groupId, tagId)
  }
  return <fieldset className="min-w-0 px-4 pb-3">
    <legend className="mb-2 text-ui-body font-medium">{title}</legend>
    <div className={checklist ? 'grid' : 'flex flex-wrap gap-1'}>
      {choices.map(name => {
        const tag = group?.tags.find(item => item.name.toLowerCase() === name.toLowerCase())
        const checked = !!tag && selected.includes(tag.id)
        return checklist ? <label key={name} className="flex min-h-(--ui-icon) cursor-pointer items-center gap-2 text-ui-table text-muted hover:text-ink">
          <input type="checkbox" checked={checked} onChange={() => toggle(name, tag?.id)} className="size-4 shrink-0 accent-active" />{name}
        </label> : <button key={name} type="button" aria-pressed={checked} onClick={() => toggle(name, tag?.id)}
          className="flex min-h-(--ui-icon) items-center gap-1 rounded-control border border-line-strong px-2 text-ui-table text-muted hover:text-ink aria-pressed:border-active-bright aria-pressed:bg-active/15 aria-pressed:text-active-bright">
          {checked && <Check size={13} />}{name}
        </button>
      })}
    </div>
  </fieldset>
}

export function ReviewAssessment({ trade }: { trade: ReviewTrade }): ReactElement {
  return <div className="border-y border-line pt-3">
    <ReviewChoices trade={trade} title="Review checklist" choices={checks} color="blue" checklist />
    <ReviewChoices trade={trade} title="Psychology" choices={moods} color="purple" />
    <p className="px-4 pb-3 text-ui-meta text-muted">Selections are saved as review tags.</p>
  </div>
}
