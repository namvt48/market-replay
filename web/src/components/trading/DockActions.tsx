import { BookOpen, BrainCircuit, EyeOff } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useChartWorkspace } from '../../chart-workspace/use-chart-workspace'
import { replayEngine } from '../../replay/replay-engine'
import { useReplaySelector } from '../../replay/use-replay'
import { useUiStore } from '../../store/ui-store'
import { station, useStation } from '../../store/workstation'
import { useSealedSessions } from '../sessions/session-library'
import { ReplaySessionDialog } from '../sessions/ReplaySessionDialog'
import { DetailDialog } from '../ui/DetailDialog'
import { useDisclosure } from './disclosure'

const modes = [
  ['full', 'Full P&L'], ['r', 'R-multiple'], ['ticks', 'Ticks'], ['points', 'Points'], ['hidden', 'Hide until session end'],
] as const
const options = [
  ['hideBalance', 'Hide balance and equity'], ['hideResults', 'Hide previous trade results'], ['hideWinRate', 'Hide win rate'],
] as const

export function Psychology() {
  const [open, setOpen] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const settings = useStation()
  const { privacy, update } = settings
  const masked = privacy !== 'full' || settings.hideBalance || settings.hideResults || settings.hideWinRate
  const Icon = masked ? EyeOff : BrainCircuit
  return <>
    <button type="button" ref={trigger} className="dock-action" aria-label="Psychology" title="Psychology · P&L visibility"
      aria-expanded={open} aria-haspopup="dialog" data-masked={masked} onClick={() => setOpen(true)}>
      <Icon size={16} /><span className="dock-caption">Psychology</span>
    </button>
    {open && <DetailDialog titleId="psychology-title" returnFocusRef={trigger} onClose={() => setOpen(false)}
      title={<h2 id="psychology-title" className="text-ui-section font-semibold">Psychology</h2>} status={null}>
      <div className="grid gap-4 p-4 text-ui-body">
        <fieldset>
          <legend className="mb-2 font-semibold">Replay and evaluation P&amp;L</legend>
          <div className="flex flex-wrap gap-1">
            {modes.map(([mode, label]) => <label key={mode} className="flex min-h-(--ui-button) cursor-pointer items-center gap-2 rounded-control border border-line px-2 has-checked:border-active has-checked:bg-active/10 has-checked:text-active-bright">
              <input type="radio" name="display-result" value={mode} checked={privacy === mode} onChange={() => update({ privacy: mode })} />{label}
            </label>)}
          </div>
          <p className="mt-2 text-ui-table text-muted">R uses initial risk. Ticks and points show net P&amp;L per contract. A dash means the basis is unavailable.</p>
        </fieldset>
        <div className="grid border-y border-line py-2">
          {options.map(([key, label]) => <label className="flex min-h-(--ui-button) cursor-pointer items-center gap-2" key={key}>
            <input type="checkbox" checked={settings[key]} onChange={event => update({ [key]: event.currentTarget.checked })} />{label}
          </label>)}
        </div>
        <p className="text-ui-table text-muted">Hiding previous results also hides equity and win rate. Risk limits, stops and warnings stay visible. Blind Replay and sealed results take priority.</p>
        <button type="button" className="primary-button justify-self-end" onClick={() => setOpen(false)}>Done</button>
      </div>
    </DetailDialog>}
  </>
}

function SaveForJournal({ close }: { close: () => void }) {
  const { state } = useChartWorkspace()
  const save = async (name: string) => {
    await replayEngine.saveTemporaryReplayAsSession(name)
    const { sessionId } = replayEngine.getSnapshot()
    if (!sessionId) throw new Error('Session unavailable')
    const { privacy, hideResults, hideBalance, hideWinRate } = station()
    const ui = useUiStore.getState()
    if (ui.blindReplay || useSealedSessions.getState().has(sessionId) || privacy !== 'full' || hideResults || hideBalance || hideWinRate) return
    ui.openReview({ type: 'session', id: sessionId, title: name })
  }
  return <ReplaySessionDialog mode="save" timezone={state.timezone} onClose={close} onSubmit={save} />
}

export function JournalButton() {
  const { id, allowJournal, evaluation } = useDisclosure()
  const [saving, setSaving] = useState(false)
  const { active, symbol } = useReplaySelector(s => ({ active: s.replayMode === 'active', symbol: (s.activeSymbol ?? s.symbol)?.symbol }))
  const owner = evaluation ?? id
  useEffect(() => {
    if (!active || !allowJournal) return
    const show = () => {
      replayEngine.pause()
      if (owner) useUiStore.getState().openReview({ type: evaluation ? 'evaluation' : 'session', id: owner, title: symbol ?? 'Replay' })
      else setSaving(true)
    }
    window.addEventListener('mr:journal', show)
    return () => window.removeEventListener('mr:journal', show)
  }, [active, allowJournal, evaluation, owner, symbol])
  const title = !allowJournal ? 'Journal unavailable while results are masked' : !active ? 'Start replay to journal trades'
    : owner ? 'Open journal' : 'Save session to open journal'
  const open = () => {
    replayEngine.pause()
    if (owner) useUiStore.getState().openReview({ type: evaluation ? 'evaluation' : 'session', id: owner, title: symbol ?? 'Replay' })
    else setSaving(true)
  }
  return <>
    <button type="button" className="dock-action" aria-label="Journal" title={title} disabled={!allowJournal || !active} onClick={open}>
      <BookOpen size={15} /><span className="dock-journal">Journal</span>
    </button>
    {saving && active && allowJournal && <SaveForJournal close={() => setSaving(false)} />}
  </>
}
