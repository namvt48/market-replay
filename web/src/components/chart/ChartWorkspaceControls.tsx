import type { ReactElement } from 'react'
import { useChartWorkspace } from '../../chart-workspace/use-chart-workspace'

const sessions = [
  { id: 'eth', label: 'ETH', title: 'Electronic trading hours (ETH)' },
  { id: 'rth', label: 'RTH', title: 'Regular trading hours (RTH)' },
] as const

export function ChartWorkspaceControls(): ReactElement {
  const { state, dispatch } = useChartWorkspace()
  return (
    <div role="group" aria-label="Market session" className="session-switch">
      {sessions.map(({ id, label, title }) => (
        <button key={id} type="button" title={title} aria-label={title} aria-pressed={state.marketSession === id}
          onClick={() => { if (state.marketSession !== id) dispatch({ type: 'set-market-session', marketSession: id }) }}
          className="focus-visible:outline-active">
          {label}
        </button>
      ))}
    </div>
  )
}
