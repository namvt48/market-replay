// node reference.mjs ARCHIVE_DIRECTORY > draw-oracles.json
import { sourceOracle } from './source-oracle.mjs'
import { cases, market, baseRows, days, digestSeries } from './market-cases.mjs'
const source=sourceOracle(process.argv[2])
console.log(JSON.stringify(cases.map(([study,set,prefixes,opts,narrow])=>{
  const rows=set==='base'?baseRows:market.bar
  const traces=prefixes.map(n=>source.draw(study,rows.slice(0,n),days,opts,narrow))
  return {study, prefixes:prefixes.length, final:traces.at(-1), digest:digestSeries(traces)}
}),null,2))
