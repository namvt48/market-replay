import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ChartWorkspaceProvider } from '../../chart-workspace/ChartWorkspaceContext'
import { useUiStore } from '../../store/ui-store'
import { ChartWorkspaceControls } from './ChartWorkspaceControls'

const engineMocks = vi.hoisted(() => ({ activateChartView: vi.fn(), setMarketSession: vi.fn(), setSyncFlags: vi.fn(), workspaceChanged: vi.fn() }))
vi.mock('../../replay/replay-engine', () => ({ replayEngine: engineMocks }))

beforeEach(() => {
  window.localStorage.clear()
  vi.clearAllMocks()
  useUiStore.setState({ activeTf: '1m', activePaneId: 'pane-1' })
})
afterEach(cleanup)

describe('ChartWorkspaceControls', () => {
  it('switches the shared chart session directly in either direction', async () => {
    const user = userEvent.setup()
    render(<ChartWorkspaceProvider><ChartWorkspaceControls /></ChartWorkspaceProvider>)
    const eth = screen.getByRole('button', { name: 'Electronic trading hours (ETH)', pressed: true })
    const rth = screen.getByRole('button', { name: 'Regular trading hours (RTH)', pressed: false })
    await user.click(rth)
    expect(rth).toHaveAttribute('aria-pressed', 'true')
    await waitFor(() => expect(engineMocks.setMarketSession).toHaveBeenLastCalledWith('rth'))
    eth.focus()
    await user.keyboard('{Enter}')
    expect(rth).toHaveAttribute('aria-pressed', 'false')
    await waitFor(() => expect(engineMocks.setMarketSession).toHaveBeenLastCalledWith('eth'))
  })
})
