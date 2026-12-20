import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { gunzipSync } from 'node:zlib'
import { act, cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { IndicatorLegend } from './IndicatorLegend'
import { publishIndicatorReadouts } from '../../replay/indicator-readouts'
import { HoverBarStore } from '../../replay/hover-bar-store'
import { studies } from '../../replay/truevision/technical'

const mocks = vi.hoisted(() => ({
  snapshot: {
    indicators: [{ id: 'IXR_GBR69', scriptId: 'IXR_GBR69', name: 'GB Range 69', visible: true, inputs: { show_lines: true } }],
    indicatorLoading: false,
  },
  setIndicatorVisibility: vi.fn(), removeIndicator: vi.fn(), updateIndicatorInputs: vi.fn(), refreshIndicator: vi.fn(),
}))

vi.mock('../../replay/use-replay', () => ({ useReplaySelector: (select: (snapshot: typeof mocks.snapshot) => unknown) => select(mocks.snapshot) }))
vi.mock('../../replay/replay-engine', () => ({ replayEngine: mocks }))
vi.mock('./use-indicator-catalog', () => ({
  useIndicatorCatalog: () => ({
    status: 'ready', error: null, descriptors: [{
      id: 'IXR_GBR69', name: 'GB Range 69', version: 1, meta: { onMainPanel: true },
      inputs: [{ kind: 'bool', key: 'show_lines', label: 'Show lines', default: true, group: 'Display' }],
    }],
  }),
}))

afterEach(() => { cleanup(); vi.clearAllMocks() })

describe('IndicatorLegend', () => {
  it('reads the 10:00 EMA/RSI at the frozen 10:13 NQTV cursor without changing session VWAP', () => {
    const file = fileURLToPath(import.meta.url).replace(/components\/indicators\/[^/]+$/, 'replay/truevision/technical/fixtures/dec2-1010-ny.json.gz')
    const { rows }: { rows: number[][] } = JSON.parse(gunzipSync(readFileSync(file)).toString())
    const bars = rows.concat([
      [1796224260, 27407, 27443.5, 27389.75, 27439.5, 2856],
      [1796224320, 27439.5, 27442.75, 27394.25, 27401.5, 2226],
      [1796224380, 27401.25, 27417, 27399.5, 27413, 1467],
    ]).map(([time, o, h, l, c, volume]) => ({ time, openTicks: o*4, highTicks: h*4, lowTicks: l*4, closeTicks: c*4, volume }))
    const original = mocks.snapshot.indicators
    const hoverStore = new HoverBarStore()
    vi.useFakeTimers()
    try {
      const selected = studies.filter(s => ['EMA', 'RSI', 'TV_VWAP'].includes(s.id))
      mocks.snapshot.indicators = selected.map(s => ({ ...original[0], id: s.id, scriptId: s.id, name: s.id }))
      const results = selected.map(s => ({ indicatorId: s.id, ...s.run({ bars, inputs: {}, tickSize: .25, symbol: 'NQ', timeframe: '1m', dailyBars: [] }) }))
      publishIndicatorReadouts('frozen', results)
      publishIndicatorReadouts('frozen-peer', results)
      const tile = within(render(<IndicatorLegend viewId="frozen" hoverStore={hoverStore} textColor="#fff" />).container)
      const peer = within(render(<IndicatorLegend viewId="frozen-peer" textColor="#fff" />).container)
      const move = (time: number, hovered: boolean) => act(() => {
        hoverStore.emit({ time, hovered, open: 0, high: 0, low: 0, close: 0 })
        vi.advanceTimersByTime(20)
      })
      move(1796223600, true)
      expect(tile.getByText('27455.34')).toBeInTheDocument()
      expect(tile.getByText('52.74')).toBeInTheDocument()
      expect(tile.getByText(results.find(r => r.indicatorId === 'TV_VWAP')!.legend!)).toBeInTheDocument()
      expect(peer.getByText('44.57')).toBeInTheDocument()
      move(bars[0].time, true)
      expect(tile.queryByText(/^(27455\.34|52\.74)$/)).not.toBeInTheDocument()
      move(1796224380, false)
      expect(tile.getByText('27433.64')).toBeInTheDocument()
      expect(tile.getByText('44.57')).toBeInTheDocument()
    } finally {
      cleanup()
      hoverStore.destroy()
      for (const id of ['frozen', 'frozen-peer']) publishIndicatorReadouts(id, [])
      mocks.snapshot.indicators = original
      vi.useRealTimers()
    }
  })

  it('clears a signal on rewind without showing a different chart’s readout', () => {
    render(<IndicatorLegend viewId="primary" textColor="#ff8800" />)
    const result = { indicatorId: 'IXR_GBR69', plots: [], draws: [], legend: 'Long', alert: { time: 120, message: 'Confirmed buy' } }
    act(() => publishIndicatorReadouts('secondary', [result]))
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
    act(() => publishIndicatorReadouts('primary', [result]))
    const signal = screen.getByRole('status')
    expect(signal).toHaveTextContent('Confirmed buy')
    act(() => publishIndicatorReadouts('primary', [{ ...result }]))
    expect(screen.getByRole('status')).toBe(signal)
    act(() => publishIndicatorReadouts('primary', []))
    expect(screen.queryByText('Long')).not.toBeInTheDocument()
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
    act(() => publishIndicatorReadouts('secondary', []))
  })

  it('previews visibility and restores it on Cancel without removing the study', async () => {
    const user = userEvent.setup()
    render(<IndicatorLegend viewId="primary" textColor="#a3a6af" />)

    await user.click(screen.getByRole('button', { name: 'Hide GB Range 69' }))
    expect(mocks.setIndicatorVisibility).toHaveBeenCalledWith('IXR_GBR69', false, 'primary')

    await user.click(screen.getByRole('button', { name: 'Settings for GB Range 69' }))
    expect(screen.getByRole('dialog', { name: 'GB Range 69 settings' })).toBeVisible()
    await user.click(screen.getByRole('checkbox', { name: 'Visible' }))
    expect(mocks.setIndicatorVisibility).toHaveBeenLastCalledWith('IXR_GBR69', false, 'primary')
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(mocks.setIndicatorVisibility).toHaveBeenLastCalledWith('IXR_GBR69', true, 'primary')

    await user.click(screen.getByRole('button', { name: 'Remove GB Range 69' }))
    expect(mocks.removeIndicator).toHaveBeenCalledWith('IXR_GBR69', 'primary')
  })

  it('renders a visible indicator name in the configured price & time text color', () => {
    render(<IndicatorLegend viewId="primary" textColor="#ff8800" />)
    expect(screen.getByText('GB Range 69')).toHaveStyle({ color: '#ff8800' })
  })

  it('leaves a hidden indicator name dimmed rather than tinted', () => {
    const original = mocks.snapshot.indicators
    mocks.snapshot.indicators = [{ ...original[0], id: 'hidden', name: 'Hidden Indicator', visible: false }]
    try {
      render(<IndicatorLegend viewId="primary" textColor="#ff8800" />)
      const name = screen.getByText('Hidden Indicator')
      expect(name).toHaveClass('text-dim')
      expect(name).not.toHaveStyle({ color: '#ff8800' })
    } finally {
      mocks.snapshot.indicators = original
    }
  })
})
