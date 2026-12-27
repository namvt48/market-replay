import { lazy, Suspense, useState } from 'react'
import { DetailDialog } from '../ui/DetailDialog'
import { useDisclosure } from '../trading/disclosure'
import './toolbox.css'

const panels = {
  Camera: lazy(() => import('../chart/CameraControls').then(m => ({default:m.CameraControls}))),
  Objects: lazy(() => import('../chart/ObjectTools').then(m => ({default:m.ObjectTools}))),
  Timeline: lazy(() => import('../replay-bar/ReplayTimeline').then(m => ({default:m.ReplayTimeline}))),
  'Pause rules': lazy(() => import('../replay-bar/PauseRules').then(m => ({default:m.PauseRules}))),
  Branches: lazy(() => import('./BranchDesk')),
  Performance: lazy(() => import('../chart/PerformanceInspector').then(m => ({default:m.PerformanceInspector}))),
}
type Tab = keyof typeof panels
const keys = Object.keys(panels) as Tab[]

export default function ReplayTools({ close }: { close: () => void }) {
  const { blind, sealed, evaluation, allowJournal } = useDisclosure()
  const [selected, setSelected] = useState<Tab>('Camera')
  const tabs = keys.filter(k => {
    if (k === 'Branches') return allowJournal && !evaluation
    return !(blind || sealed || evaluation) || k === 'Camera' || k === 'Performance'
  })
  const current = tabs.includes(selected) ? selected : 'Camera'
  const Panel = panels[current]
  return <DetailDialog titleId="replay-tools-title" title={<h2 id="replay-tools-title" className="font-semibold">Replay tools</h2>}
      contentClassName="replay-tools-window" status={null} onClose={close}>
    <div className="replay-tools">
      <nav aria-label="Replay tools">
        <select className="field-input" aria-label="Replay tools" value={current} onChange={event => setSelected(event.target.value as Tab)}>
          {tabs.map(key => <option key={key} value={key}>{key}</option>)}
        </select>
        {tabs.map(key => <button type="button" key={key} aria-pressed={current === key} onClick={() => setSelected(key)}>{key}</button>)}
      </nav>
      <section key={current} aria-label={current}>
        <Suspense fallback={<p role="status">Opening tool…</p>}><Panel /></Suspense>
      </section>
    </div>
  </DetailDialog>
}
