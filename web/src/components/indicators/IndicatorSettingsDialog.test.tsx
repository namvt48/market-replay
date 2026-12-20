import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ActiveIndicator, IndicatorDescriptor } from '../../api/types'
import { IndicatorSettingsDialog } from './IndicatorSettingsDialog'

const descriptor: IndicatorDescriptor = {
  id: 'session-study',
  name: 'Session Study',
  version: 1,
  meta: { onMainPanel: true },
  inputs: [
    { kind: 'session', key: 'asia', label: 'Asia Session', default: '2000-0000', group: 'Schedule' },
    { kind: 'time', key: 'open', label: 'Cash Open', default: 930, group: 'Schedule' },
    { kind: 'color', key: 'color', label: 'Session Color', default: { r: 0, g: 0, b: 0, a: 0.2 }, group: 'Schedule' },
  ],
}

const indicator: ActiveIndicator = {
  id: 'session-study',
  scriptId: 'session-study',
  name: 'Session Study',
  visible: true,
  inputs: { asia: '2000-0000', open: 930, color: { r: 0, g: 0, b: 0, a: 0.2 } },
}

afterEach(cleanup)

describe('IndicatorSettingsDialog', () => {
  it('edits session, clock and color values using purpose-built controls', async () => {
    const user = userEvent.setup()
    const onApply = vi.fn()
    render(<IndicatorSettingsDialog indicator={indicator} descriptor={descriptor} onApply={onApply} onClose={vi.fn()} />)

    fireEvent.change(screen.getByLabelText('Asia Session start'), { target: { value: '21:30' } })
    fireEvent.change(screen.getByLabelText('Cash Open'), { target: { value: '09:45' } })
    await user.click(screen.getByRole('button', { name: 'Session Color colour picker' }))
    await user.click(screen.getByRole('button', { name: 'Choose #ffd699' }))
    expect(onApply).toHaveBeenLastCalledWith(expect.objectContaining({ color: { r: 255, g: 214, b: 153, a: 0.2 } }))
    await user.click(screen.getByRole('button', { name: 'Add a colour of your own' }))
    fireEvent.change(screen.getByLabelText('Session Color hex'), { target: { value: '#112233' } })
    await user.click(screen.getByRole('button', { name: 'Add colour' }))
    expect(screen.getByRole('button', { name: 'Choose #112233' })).toBeVisible()
    fireEvent.change(screen.getByLabelText('Session Color opacity'), { target: { value: '40' } })
    await user.click(screen.getByRole('button', { name: 'Ok' }))

    expect(onApply).toHaveBeenCalledWith({
      asia: '2130-0000',
      open: 945,
      color: { r: 17, g: 34, b: 51, a: 0.4 },
    })
  })
  it('searches across folded sections and rolls back previews on Escape', async () => {
    const user = userEvent.setup()
    const onApply = vi.fn()
    const onClose = vi.fn()
    render(<IndicatorSettingsDialog indicator={indicator} descriptor={descriptor} onApply={onApply} onClose={onClose} />)
    await user.click(screen.getByRole('button', { name: 'Schedule' }))
    expect(screen.queryByLabelText('Cash Open')).not.toBeInTheDocument()
    await user.type(screen.getByRole('searchbox'), 'CASH')
    fireEvent.change(screen.getByLabelText('Cash Open'), { target: { value: '10:15' } })
    expect(onApply).toHaveBeenLastCalledWith({ ...indicator.inputs, open: 1015 })
    await user.keyboard('{Escape}')
    expect(onApply).toHaveBeenLastCalledWith(indicator.inputs)
    expect(onClose).toHaveBeenCalledOnce()
  })
  it('edits the active preset lengths without losing its other effective values', () => {
    const onApply = vi.fn()
    const d: IndicatorDescriptor = { ...descriptor, id: 'EMA', inputs: [
      { key: 'preset', label: 'Periods', kind: 'str', default: 'Chart menu', group: 'Calculation', options: ['Chart menu','Vendor defaults','Custom'] },
      { key: 'p1', label: 'Length 1', kind: 'int', default: 21, group: 'Calculation', presetValues: { 'Chart menu': 21, 'Vendor defaults': 7 } },
      { key: 'p2', label: 'Length 2', kind: 'int', default: 0, group: 'Calculation', presetValues: { 'Chart menu': 0, 'Vendor defaults': 30 } },
    ] }
    render(<IndicatorSettingsDialog indicator={{...indicator, inputs:{ preset: 'Vendor defaults', p1: 21, p2: 0 }}} descriptor={d} onApply={onApply} onClose={vi.fn()} />)
    expect(screen.getByLabelText('Length 1')).toHaveValue(7)
    fireEvent.change(screen.getByLabelText('Length 1'), { target: { value: '9' } })
    expect(onApply).toHaveBeenLastCalledWith({ preset:'Custom', p1:9, p2:30 })
  })
})
