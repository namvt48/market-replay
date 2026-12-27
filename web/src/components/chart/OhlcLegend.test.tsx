import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { HoverBarStore } from '../../replay/hover-bar-store'
import { OhlcLegend } from './OhlcLegend'

afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals() })

describe('OhlcLegend', () => {
  it('shows the exact hovered candle with precision and signed non-color cues', () => {
    let frame: FrameRequestCallback | null = null
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => { frame = callback; return 1 })
    const store = new HoverBarStore()
    render(<OhlcLegend store={store} precision={2} textColor="#a3a6af" />)
    act(() => {
      store.emit({ time: 1_700_000_000, open: 100, high: 103, low: 99, close: 102, hovered: true })
      if (frame) (frame as FrameRequestCallback)(0)
    })
    expect(screen.getByText('100.00')).toBeInTheDocument()
    expect(screen.getByText('103.00')).toBeInTheDocument()
    expect(screen.getByText('+2.00')).toBeInTheDocument()
    expect(screen.getByText('(+2.00%)')).toBeInTheDocument()
    expect(screen.getByRole('time')).toHaveTextContent('Nov 14, 2023, 17:13')
    expect(screen.getByLabelText('OHLC values')).toBeInTheDocument()
    expect(screen.queryByText('latest')).not.toBeInTheDocument()
  })

  it('keeps one-tick moves distinguishable from a flat candle', () => {
    const store = new HoverBarStore()
    render(<OhlcLegend store={store} precision={2} textColor="#a3a6af" />)
    const candle = { time: 1_700_000_000, open: 25000, high: 25000.25, low: 24999.75, hovered: true }
    const showClose = (close: number) => act(() => {
      store.emit({ ...candle, close })
      store.flush()
    })
    showClose(24999.75)
    expect(screen.getByText('(-0.0010%)')).toBeInTheDocument()
    showClose(25000.25)
    expect(screen.getByText('(+0.0010%)')).toBeInTheDocument()
    showClose(25000)
    expect(screen.getByText('(+0.00%)')).toBeInTheDocument()
  })

  it('renders the O/H/L/C readout in the configured price & time text color', () => {
    let frame: FrameRequestCallback | null = null
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => { frame = callback; return 1 })
    const store = new HoverBarStore()
    render(<OhlcLegend store={store} precision={2} textColor="#ff8800" />)
    act(() => {
      store.emit({ time: 1_700_000_000, open: 100, high: 103, low: 99, close: 102, hovered: true })
      if (frame) (frame as FrameRequestCallback)(0)
    })
    expect(screen.getByLabelText('OHLC values')).toHaveStyle({ color: '#ff8800' })
  })

  it('marks the latest-bar fallback as muted', () => {
    let frame: FrameRequestCallback | null = null
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => { frame = callback; return 1 })
    const store = new HoverBarStore()
    render(<OhlcLegend store={store} precision={1} textColor="#a3a6af" />)
    act(() => {
      store.emit({ time: 1_700_000_000, open: 102, high: 103, low: 99, close: 100, hovered: false })
      if (frame) (frame as FrameRequestCallback)(0)
    })
    expect(screen.getByText('-2.0')).toBeInTheDocument()
    expect(screen.getByText('(-1.96%)')).toBeInTheDocument()
    expect(screen.getByText('latest')).toBeInTheDocument()
  })

})
