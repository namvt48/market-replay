import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DrawdownChart, HistogramChart } from './AdvancedAnalyticsCharts'
import { FrequencyChart, LineChart, SplitBars, VerticalBars } from './InteractiveAnalyticsCharts'

beforeEach(() => {
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({ x: 0, y: 0, left: 0, top: 0, right: 1000, bottom: 400, width: 1000, height: 400, toJSON: () => ({}) })
})
afterEach(() => { cleanup(); vi.restoreAllMocks() })

describe('analytics chart tooltips', () => {
  it('portals performance tooltips above chart clipping and removes the native SVG tooltip', () => {
    const { container } = render(<LineChart values={[0, 100, -50]} ariaLabel="P&L curve" valueLabel="P&L" />)
    fireEvent.pointerMove(screen.getByRole('img', { name: /P&L curve/ }), { clientX: 240, clientY: 220 })

    const tooltip = screen.getByRole('tooltip')
    expect(tooltip.parentElement).toBe(document.body)
    expect(tooltip).toHaveClass('fixed', 'z-[140]')
    expect(container.querySelector('svg title')).not.toBeInTheDocument()
  })

  it('portals drawdown tooltips above the bordered report panel', () => {
    const { container } = render(<DrawdownChart points={[
      { date: 'Trade 1', equity: 100_000, peak: 100_000, dollars: 0, percent: 0 },
      { date: 'Trade 2', equity: 98_000, peak: 100_000, dollars: -2_000, percent: -2 },
    ]} mode="dollar" />)
    fireEvent.pointerMove(screen.getByRole('img', { name: /Drawdown on equity in dollars/ }), { clientX: 320, clientY: 260 })

    const tooltip = screen.getByRole('tooltip')
    expect(tooltip.parentElement).toBe(document.body)
    expect(tooltip).toHaveClass('fixed', 'z-[140]')
    expect(container.querySelector('svg title')).not.toBeInTheDocument()
  })

  it('uses a bounded set of clean quarter-step ticks for small positive ranges', () => {
    render(<VerticalBars data={[{ label: '09:00', value: 0.9 }]} ariaLabel="Risk reward by entry hour" valueSuffix="R" />)

    const chart = screen.getByRole('img', { name: 'Risk reward by entry hour' })
    const labels = [...chart.querySelectorAll('text')].map((item) => item.textContent)
    expect(labels.slice(0, 5)).toEqual(['0R', '0.25R', '0.5R', '0.75R', '1R'])
  })

  it('limits split performance axes to five symmetric gridline values', () => {
    render(<SplitBars data={[{ label: '09:00', profit: 5, loss: -3 }]} ariaLabel="Profit by entry hour" valueFormatter={(value) => `${value}R`} />)

    const chart = screen.getByRole('img', { name: 'Profit by entry hour' })
    const labels = [...chart.querySelectorAll('text')].map((item) => item.textContent)
    expect(labels.slice(0, 5)).toEqual(['-5R', '-2.5R', '0R', '2.5R', '5R'])
  })

  it('uses bounded clean ticks and reserves a readable left gutter on line charts', () => {
    render(<LineChart values={[-10_550, -8_000, 2_500]} ariaLabel="Evaluation P&L" valueFormatter={(value) => `$${value}`} />)

    const chart = screen.getByRole('img', { name: /Evaluation P&L/ })
    const labels = [...chart.querySelectorAll('text')].slice(0, 4)
    expect(labels.map((item) => item.textContent)).toEqual(['$-15000', '$-10000', '$-5000', '$0'])
    expect(labels.every((item) => Number(item.getAttribute('x')) >= 70)).toBe(true)
  })

  it('ignores the pointer outside the plot area of the drawdown chart', () => {
    render(<DrawdownChart points={[
      { date: 'a', time: 1_700_000_000_000, equity: 100, peak: 100, dollars: 0, percent: 0 },
      { date: 'b', time: 1_700_086_400_000, equity: 90, peak: 100, dollars: -10, percent: -10 },
    ]} mode="dollar" />)
    fireEvent.pointerMove(screen.getByRole('img', { name: /Drawdown on equity/ }), { clientX: 10, clientY: 200 })
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument()
    fireEvent.pointerMove(screen.getByRole('img', { name: /Drawdown on equity/ }), { clientX: 800, clientY: 150 })
    expect(screen.getByRole('tooltip')).toBeInTheDocument()
  })

  it('uses integer gridline labels for trades-per-day frequency charts', () => {
    render(<FrequencyChart labels={['Mon']} values={[4]} ariaLabel="Trades per day" />)

    const chart = screen.getByRole('img', { name: 'Trades per day' })
    const labels = [...chart.querySelectorAll('text')].map((item) => item.textContent)
    expect(labels.slice(0, 5)).toEqual(['0', '1', '2', '3', '4'])
  })

  it('keeps singleton drawdown and MAE samples from filling the chart and uses distinct integer count ticks', () => {
    const { rerender } = render(<DrawdownChart points={[
      { date: 'Trade 1', equity: 98_000, peak: 100_000, dollars: -2_000, percent: -2 },
    ]} mode="dollar" />)
    const drawdown = screen.getByRole('img', { name: /Drawdown on equity/ })
    const area = drawdown.querySelector('polygon')?.getAttribute('points') ?? ''
    expect(area).not.toContain('NaN')
    expect(Number(area.split(' ')[0]?.split(',')[0])).toBeGreaterThanOrEqual(96)

    rerender(<HistogramChart bins={[{ label: '0–0.5', value: 1 }]} />)
    const histogram = screen.getByRole('img', { name: /Maximum adverse excursion/ })
    const histogramBar = histogram.querySelector('rect')
    expect(Number(histogramBar?.getAttribute('width'))).toBeLessThanOrEqual(110)
    const countTicks = [...histogram.querySelectorAll('text')].slice(0, 2).map((item) => item.textContent)
    expect(countTicks).toEqual(['1', '0'])
  })
})
