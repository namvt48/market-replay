import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { IndicatorDescriptor } from '../../api/types'
import { IndicatorMenu } from './IndicatorMenu'

const descriptors: IndicatorDescriptor[] = [
  { id: 'IXR_GBR69', name: 'GB Range 69', version: 1, meta: { onMainPanel: true, family: 'TrueVision · The Range' }, inputs: [] },
  { id: 'IXR_CBMOR', name: 'CB MOR 2.0', version: 1, meta: { onMainPanel: true, family: 'TrueVision · The Range' }, inputs: [] },
  { id: 'RSI', name: 'Relative Strength Index', version: 1, meta: { onMainPanel: false, family: 'TrueVision · Oscillators' }, inputs: [] },
  { id: 'TV_BIG', name: 'Big Trades', version: 1, meta: { onMainPanel: true, family: 'TrueVision · Order flow', requires: 'historical trade prints' }, inputs: [] },
  { id: 'TV_ER', name: 'Expected Range', version: 1, meta: { onMainPanel: true, requiredSymbol: 'VIX', requires: 'VIX closes' }, inputs: [] },
]

const mocks = vi.hoisted(() => ({
  addIndicator: vi.fn(), removeIndicator: vi.fn(), retry: vi.fn(),
  snapshot: { cursorTs: 0, timeframe: '1m', symbol: {symbol:'NQ', ranges:{'5s':{from:1,to:2}}}, indicators: [] as {id: string; scriptId: string}[], symbols: [] as { symbol: string; ranges: { '1m': { from: number; to: number } } }[], indicatorLoading: false, indicatorError: null },
}))

vi.mock('../../replay/replay-engine', () => ({ replayEngine: { addIndicator: mocks.addIndicator, removeIndicator: mocks.removeIndicator } }))
vi.mock('../../replay/use-replay', () => ({ useReplaySelector: (select: (snapshot: typeof mocks.snapshot) => unknown) => select(mocks.snapshot) }))
vi.mock('./use-indicator-catalog', () => ({ retryIndicatorCatalog: mocks.retry, useIndicatorCatalog: () => ({ status: 'ready', descriptors, error: null }) }))

afterEach(() => { cleanup(); vi.clearAllMocks(); localStorage.clear(); mocks.snapshot.cursorTs = 0; mocks.snapshot.symbols = []; mocks.snapshot.indicators = [] })

const button = (name: string) => screen.getByRole('button', { name })
async function open() {
  const user = userEvent.setup()
  await user.click(button('Indicators'))
  return { user, search: screen.getByRole('searchbox', { name: 'Search indicators' }) }
}

describe('IndicatorMenu', () => {
  it('shows why searched studies are unavailable without enabling an empty chart', async () => {
    render(<IndicatorMenu />)
    const { user, search } = await open()
    await user.type(search, 'TV_BIG')
    expect(screen.getByRole('heading', { name: 'Order flow' })).toBeVisible()
    const unavailable = button('Add Big Trades')
    expect(unavailable).toBeDisabled()
    expect(unavailable).toHaveTextContent('Requires historical trade prints')
    expect(unavailable).toHaveTextContent('Partial match · replay-day and clock-day counts differ')
    await user.keyboard('{Enter}')
    expect(mocks.addIndicator).not.toHaveBeenCalled()
  })

  it('allows grouped trades only at a recorded cursor, but can still remove an active study after rewind', async () => {
    mocks.snapshot.cursorTs = Date.parse('2026-12-02T10:10:55-05:00') / 1000
    const { rerender } = render(<IndicatorMenu />)
    const { user, search } = await open()
    await user.type(search, 'TV_BIG')
    expect(button('Add Big Trades')).toBeEnabled()
    mocks.snapshot.cursorTs = 1
    rerender(<IndicatorMenu />)
    expect(button('Add Big Trades')).toBeDisabled()
    mocks.snapshot.indicators = [{id:'instance-1', scriptId:'TV_BIG'}]
    rerender(<IndicatorMenu />)
    await user.click(button('Remove Big Trades'))
    expect(mocks.removeIndicator).toHaveBeenCalledWith('instance-1')
    expect(search).toHaveValue('TV_BIG')
  })

  it('enables Expected Range only with a local VIX minute inventory', async () => {
    const { rerender } = render(<IndicatorMenu />)
    const { user } = await open()
    expect(button('Add Expected Range')).toBeDisabled()
    mocks.snapshot.symbols = [{ symbol: 'VIX', ranges: { '1m': { from: 1000, to: 2000 } } }]
    rerender(<IndicatorMenu />)
    await user.click(button('Add Expected Range'))
    expect(mocks.addIndicator).toHaveBeenCalledWith(descriptors.find(study => study.id === 'TV_ER'))
  })

  it('folds browsing families independently and reveals global search matches without losing folds', async () => {
    render(<IndicatorMenu />)
    const { user, search } = await open()
    const family = () => within(screen.getByRole('heading', {name: 'Oscillators'})).getByRole('button')
    await user.click(family())
    expect(family()).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByRole('button', {name: 'Add Relative Strength Index'})).not.toBeInTheDocument()
    expect(button('Add GB Range 69')).toBeVisible()
    await user.type(search, 'RSI')
    expect(button('Add Relative Strength Index')).toBeVisible()
    await user.clear(search)
    expect(family()).toHaveAttribute('aria-expanded', 'false')
    family().focus()
    await user.keyboard('{Enter}')
    expect(button('Add Relative Strength Index')).toBeVisible()
  })

  it('searches across selected categories, keyboard-adds multiple studies, and restores focus on Escape', async () => {
    render(<IndicatorMenu />)
    const { user, search } = await open()
    expect(search).toHaveFocus()
    const sidebar = within(screen.getByRole('navigation', {name: 'Indicator categories'}))
    await user.click(sidebar.getByRole('button', {name: 'Oscillators'}))
    expect(screen.queryByRole('button', {name: 'Add GB Range 69'})).not.toBeInTheDocument()
    await user.type(search, 'The Range')
    expect(button('Add GB Range 69')).toBeVisible()
    await user.keyboard('{Enter}{ArrowDown}{Enter}')
    expect(search).toHaveValue('The Range')
    expect(mocks.addIndicator.mock.calls.map(([study]) => study.id)).toEqual(['IXR_GBR69', 'IXR_CBMOR'])
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(button('Indicators')).toHaveFocus()
  })

  it('opens on a new shortcut request and refocuses an already open search without closing it', async () => {
    const { rerender } = render(<IndicatorMenu openRequest={0} />)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    rerender(<IndicatorMenu openRequest={1} />)
    const search = screen.getByRole('searchbox')
    expect(search).toHaveFocus()
    const user = userEvent.setup()
    await user.type(search, 'RSI')
    await user.click(button('Favorite Relative Strength Index'))
    rerender(<IndicatorMenu openRequest={2} />)
    expect(search).toHaveFocus()
    expect(search).toHaveValue('RSI')
  })

  it('keeps favorites independent from chart membership and available after remount', async () => {
    const first = render(<IndicatorMenu />)
    const { user } = await open()
    await user.click(button('Favorite Relative Strength Index'))
    expect(mocks.addIndicator).not.toHaveBeenCalled()
    first.unmount()
    render(<IndicatorMenu />)
    const { search } = await open()
    await user.type(search, 'The Range')
    await user.click(button('Favorites'))
    expect(search).toHaveValue('')
    expect(button('Add Relative Strength Index')).toBeVisible()
    expect(screen.queryByRole('button', {name: 'Add GB Range 69'})).not.toBeInTheDocument()
    await user.click(button('Unfavorite Relative Strength Index'))
    expect(screen.getByText(/No favourites yet/)).toBeVisible()
  })
})
