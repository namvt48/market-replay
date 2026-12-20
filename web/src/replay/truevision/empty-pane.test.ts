import { expect, it } from 'vitest'
import { trueVisionDescriptors } from './registry'
import { runCaptured } from './run-captured'

it.each([['TV_SMILE',320],['TV_PREMFLOW',110],['TV_DELTA',110]] as const)('keeps %s at its native height when first restored outside the dated feed', async (id,height) => {
  const descriptor = trueVisionDescriptors.find(s=>s.id===id)!
  const result = await runCaptured(descriptor,{symbol:'NQTV', timeframe:'1m', tickSize:.25, inputs:{}, dailyBars:[], bars:[], supplemental:{cursorTs:1}})
  expect(result).toMatchObject({onMainPanel:false,paneHeight:height,plots:[],draws:[],legend:expect.stringContaining('No feed at this cursor')})
})
