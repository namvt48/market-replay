import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useUiStore } from '../store/ui-store'
import { KeyboardCommandDialogs } from './KeyboardCommandDialogs'

afterEach(cleanup)

describe('KeyboardCommandDialogs', () => {
  it('shows supported, adapted and unavailable TradingView shortcuts in one searchable dialog', async () => {
    const user = userEvent.setup()
    const onClose = vi.fn()
    render(<KeyboardCommandDialogs state={{ type: 'shortcuts' }} onClose={onClose} />)

    expect(screen.getByRole('dialog', { name: 'Keyboard shortcuts' })).toBeInTheDocument()
    expect(screen.getByText('Quick symbol search')).toBeInTheDocument()
    expect(screen.getByText('Open indicators')).toBeInTheDocument()
    expect(screen.getAllByText('ADAPTED').length).toBeGreaterThan(0)

    await user.type(screen.getByRole('textbox', { name: 'Search shortcuts' }), 'market')
    expect(screen.getByText('Buy market')).toBeInTheDocument()
    expect(screen.queryByText('Quick symbol search')).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Close Keyboard shortcuts' }))
    expect(onClose).toHaveBeenCalledOnce()
  })

  it('focuses interval entry and applies a typed-minute shortcut with Enter', async () => {
    const user = userEvent.setup()
    const onClose = vi.fn()
    useUiStore.setState({ activeTf: '1m' })
    render(<KeyboardCommandDialogs state={{ type: 'interval', query: '5' }} onClose={onClose} />)

    expect(screen.getByRole('textbox', { name: 'Interval' })).toHaveFocus()
    await user.keyboard('{Enter}')

    expect(useUiStore.getState().activeTf).toBe('5m')
    expect(onClose).toHaveBeenCalledOnce()
  })

  it.each(['10s', '7s', '2w', '3M', '366d', '1441'])('keeps the chart unchanged for unavailable keyboard interval %s', async query => {
    const user = userEvent.setup()
    const onClose = vi.fn()
    useUiStore.setState({ activeTf: '3m' })
    render(<KeyboardCommandDialogs state={{ type: 'interval', query }} onClose={onClose} />)
    expect(screen.getByRole('button', { name: 'Apply' })).toBeDisabled()
    await user.keyboard('{Enter}')
    expect(useUiStore.getState().activeTf).toBe('3m')
    expect(onClose).not.toHaveBeenCalled()
  })
})
