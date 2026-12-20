import { portfolio } from './portfolio-core'
import { readPortfolio, type PortfolioJob } from './portfolio-source'

self.onmessage = async ({ data }: MessageEvent<PortfolioJob>) => {
  try {
    const history = await readPortfolio(data,AbortSignal.timeout(60000))
    self.postMessage({ value:{ data:history, report:portfolio(history.input) } })
  }
  catch (error) { self.postMessage({ error:String(error) }) }
}
