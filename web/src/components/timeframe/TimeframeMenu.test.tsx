import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { timeframePreferenceStore } from '../../replay/timeframe-preferences'
import { TimeframeMenu } from './TimeframeMenu'
import { useUiStore } from '../../store/ui-store'
import { ChartWorkspaceProvider } from '../../chart-workspace/ChartWorkspaceContext'

function BoundPicker() {
  const active = useUiStore(state => state.activeTf)
  return <TimeframeMenu active={active} onSelect={useUiStore.getState().setActiveTf} hasSecondsData />
}

beforeEach(() => {
  window.localStorage.clear()
  timeframePreferenceStore.reload()
})

afterEach(cleanup)

describe('TimeframeMenu', () => {
  it('mounts the portal at the trigger position without a top-left frame', async () => {
    const user = userEvent.setup()
    render(<TimeframeMenu active="1m" onSelect={vi.fn()} />)
    const trigger = screen.getByRole('button', { name: 'Timeframe menu' })
    vi.spyOn(trigger, 'getBoundingClientRect').mockReturnValue({
      x: 120, y: 8, left: 120, right: 152, top: 8, bottom: 40, width: 32, height: 32, toJSON: () => ({}),
    })
    const nativeAppendChild = Node.prototype.appendChild
    let firstPortalLeft: string | null = null
    const appendSpy = vi.spyOn(Node.prototype, 'appendChild').mockImplementation(function appendChild<T extends Node>(this: Node, child: T): T {
      if (child instanceof HTMLElement && child.matches('[role="menu"][aria-label="Timeframes"]')) firstPortalLeft ??= child.style.left
      return nativeAppendChild.call(this, child) as T
    })

    await user.click(trigger)

    appendSpy.mockRestore()
    expect(firstPortalLeft).toBe('120px')
  })

  it('presents native compact time groups and changes the interval without exposing legacy units', async () => {
    const user = userEvent.setup()
    const onSelect = vi.fn()
    window.localStorage.setItem('market-replay:timeframe-preferences', JSON.stringify({ version: 1, customTimeframes: ['7m', '2w'], starredTimeframes: ['1M'] }))
    timeframePreferenceStore.reload()
    render(<TimeframeMenu active="1m" onSelect={onSelect} hasSecondsData />)
    await user.click(screen.getByRole('button', { name: 'Timeframe menu' }))
    expect(screen.getAllByRole('menuitem').map(item => item.textContent)).toEqual([
      '1m', '2m', '3m', '5m', '7m', '9m', '10m', '15m', '21m', '30m', '1h', '2h', '4h', '7h', 'D', '5s', '15s', '30s',
    ])
    await user.click(screen.getByRole('menuitem', { name: '21m' }))
    expect(onSelect).toHaveBeenCalledWith('21m')
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
  })

  it.each(['10s', '7m', '3h', '2d'] as const)('applies %s inline and restores it on the active chart after a reload', async value => {
    const user = userEvent.setup()
    const mount = () => render(<ChartWorkspaceProvider><BoundPicker /></ChartWorkspaceProvider>)
    const initial = mount()
    await user.click(screen.getByRole('button', { name: 'Timeframe menu' }))
    await user.type(screen.getByRole('textbox', { name: 'Custom' }), value + '{Enter}')
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
    expect(useUiStore.getState().activeTf).toBe(value)
    initial.unmount()
    useUiStore.getState().setActiveTf('1m')
    timeframePreferenceStore.reload()
    mount()
    expect(useUiStore.getState().activeTf).toBe(value)
    await user.click(screen.getByRole('button', { name: 'Timeframe menu' }))
    expect(screen.getByRole('menuitem', { name: value })).toHaveAttribute('aria-current', 'true')
  })

  it('blocks unbacked seconds, unsupported units and partial base bars without changing the active chart', async () => {
    const user = userEvent.setup()
    const onSelect = vi.fn()
    const view = render(<TimeframeMenu active="1m" onSelect={onSelect} />)
    await user.click(screen.getByRole('button', { name: 'Timeframe menu' }))
    expect(screen.getByRole('menuitem', { name: '5s' })).toBeDisabled()
    const input = screen.getByRole('textbox', { name: 'Custom' })
    await user.type(input, '10s{Enter}')
    expect(screen.getByRole('alert')).toHaveTextContent('5-second history')
    view.rerender(<TimeframeMenu active="1m" onSelect={onSelect} hasSecondsData />)
    for (const invalid of ['7s', '2w', '3M', '40R', '500T']) {
      await user.clear(input)
      await user.type(input, invalid + '{Enter}')
      expect(screen.getByRole('alert')).toHaveTextContent('multiples of 5')
    }
    expect(onSelect).not.toHaveBeenCalled()
    expect(timeframePreferenceStore.getSnapshot().customTimeframes).toEqual([])
  })

  it('toggles a favourite without closing and supports arrow keys and Escape', async () => {
    const user = userEvent.setup()
    render(<TimeframeMenu active="1m" onSelect={vi.fn()} />)
    const trigger = screen.getByRole('button', { name: 'Timeframe menu' })
    await user.click(trigger)
    expect(screen.getByRole('menuitem', { name: '1m' })).toHaveFocus()
    await user.keyboard('{ArrowRight}')
    expect(screen.getByRole('menuitem', { name: '2m' })).toHaveFocus()
    await user.click(screen.getByRole('button', { name: 'Unstar 5m' }))
    expect(screen.getByRole('button', { name: 'Star 5m' })).toHaveAttribute('aria-pressed', 'false')
    await user.keyboard('{Escape}')
    expect(trigger).toHaveFocus()
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
  })
})
