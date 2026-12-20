import { expect, it } from 'vitest'
import type { IndicatorRenderResult } from './chart-adapter'
import { HoverBarStore } from './hover-bar-store'
import { ViewportNotes, viewportNotesFor } from './viewport-notes'

it('isolates viewport counts across charts, duplicate studies and late repaints after rewind', () => {
  const payload = {}, draw = { id: 1, kind:'screenText' as const, t0:0, y0:0, style:{ tvOptions:payload, tvViewportNote:true } }
  const r: IndicatorRenderResult = { indicatorId:'a', plots:[], draws:[draw] }
  const left = new HoverBarStore(), right = new HoverBarStore()
  const a = new ViewportNotes(left), b = new ViewportNotes(right)
  a.bind([r,{ ...r, indicatorId:'copy' }]); b.bind([r])
  a.publish(payload,'3 on screen'); b.publish(payload,'0 on screen')
  expect([...viewportNotesFor(left).getState().values()]).toEqual(['3 on screen','3 on screen'])
  expect(viewportNotesFor(right).getState().get('a')).toBe('0 on screen')
  a.bind([{ ...r, indicatorId:'copy' }]); expect([...viewportNotesFor(left).getState().keys()]).toEqual(['copy'])
  a.bind([]); a.publish(payload,'3 on screen'); expect(viewportNotesFor(left).getState().size).toBe(0)
  expect(viewportNotesFor(right).getState().get('a')).toBe('0 on screen')
})
