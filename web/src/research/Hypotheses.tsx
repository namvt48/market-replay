import { Pin } from 'lucide-react'
import type { ReactElement } from 'react'
import { pinLimit, type Pins } from './use-hypotheses'
import { cash } from './ResearchTables'
import { conditionLabel, tone } from './research-format'
import type { Finding } from './discovery-core'
import { IntervalMark } from './IntervalMark'


interface PinProps { pins: Pins; finding: Finding }
export function PinHypothesis({ pins, finding }: PinProps): ReactElement {
  const pinned = pins.matches.includes(finding)
  const full = !pinned && pins.rules.length >= pinLimit
  const label = (pinned ? 'Unpin' : 'Pin') + ' hypothesis: ' + conditionLabel(finding.condition) + ' vs ' + conditionLabel(finding.reference)
  return <button type="button" className="lab-pin" aria-pressed={pinned} aria-label={label} disabled={full}
    title={full ? 'Unpin a hypothesis to add another' : label} onClick={e => { e.stopPropagation(); pins.toggle(finding) }}>
    <Pin size={15} fill={pinned ? 'currentColor' : 'none'} aria-hidden />
  </button>
}

interface PinnedRulesProps { pins: Pins }
export function PinnedRules({ pins }: PinnedRulesProps): ReactElement | null {
  if (!pins.rules.length) return null
  return <details className="lab-saved-rules">
    <summary>Pinned hypotheses · {pins.rules.length}</summary>
    <p>Saved on this device. Run the analysis again for current evidence.</p>
    {pins.rules.map(rule => <div key={JSON.stringify(rule)} className="lab-row">
      <span>{conditionLabel(rule.condition)} vs {conditionLabel(rule.reference)}</span>
      <button type="button" onClick={() => pins.toggle(rule)}>Unpin</button>
    </div>)}
  </details>
}

interface CompareProps {
  pins: Pins
  select: (finding: Finding, button: HTMLButtonElement) => void
  format: (value: number | null) => string
}
export function HypothesisComparison({ pins, select, format }: CompareProps): ReactElement | null {
  const { matches, rules, toggle } = pins
  const extent = matches.reduce((max, f) => f?.interval ? Math.max(max, Math.abs(f.interval[0]), Math.abs(f.interval[1])) : max, 0)
  if (!rules.length) return null
  return <div className="lab-compare" role="region" aria-label="Pinned hypotheses">
    <div className="lab-row"><h3>Pinned hypotheses · {rules.length}/{pinLimit}</h3>
      <small>{rules.length < 2 ? 'Pin another row to compare.' : 'Side by side · same scale, current run only.'} These are not head-to-head tests.</small></div>
    <div className="lab-pins">{rules.map((rule, i) => {
      const f = matches[i]
      const title = conditionLabel(rule.condition)
      return <div key={JSON.stringify(rule)}>
        <div className="lab-row"><strong>{title}</strong><button type="button" aria-label={'Unpin ' + title + ' vs ' + conditionLabel(rule.reference)} onClick={() => toggle(rule)}>Unpin</button></div>
        <small>vs {conditionLabel(rule.reference)}</small>
        {!f ? <p>Not in this run. No previous estimates shown.</p> : <>
          <div className="lab-row"><IntervalMark bounds={f.interval} value={f.lift} extent={extent} />
            <strong className={tone(f.lift)}>Lift {format(f.lift)}</strong></div>
          <small>Family 95%: {f.interval?.map(format).join(' … ') ?? 'Unavailable'}</small>
          <p>{f.sample.count} trades · {f.days} in / {f.otherDays} out days<br />Mean {format(f.sample.mean)} · Max DD {f.sample.count ? cash(f.sample.drawdown) : '—'}<br />
            Stressed lift {format(f.stressLift)} · {f.status}</p>
          <button type="button" onClick={e => select(f, e.currentTarget)}>Review evidence</button>
        </>}
      </div>
    })}</div>
  </div>
}
