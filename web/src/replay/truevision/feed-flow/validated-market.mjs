import assert from 'node:assert/strict'

// No calculated study outputs enter the pack. Each minute must match the previously
// captured OHLCV+delta, both sides of the ladder and every older available price row.
export function readMarket(read, readHash, bars, previous, orderedTimes, earlierOrders, session) {
  const inventory=read('inventory.json')
  assert.equal(inventory.feed,'cme|NQ'); assert.equal(inventory.tick,0.25)
  assert.deepEqual(inventory.discrepancies,[]); assert.equal(inventory.count,bars.length)
  assert.equal(inventory.first,bars[0][0]); assert.equal(inventory.last,bars.at(-1)[0])
  const ladder=[], byPrice=(a,b)=>a[0]-b[0]
  for(const part of inventory.chunks){
    const rows=readHash(part)
    assert.equal(rows.length,part.count); assert.equal(rows[0][0][0],part.start); assert.equal(rows.at(-1)[0][0],part.end)
    for(const [bar,levels] of rows){
      const [t,,h,l,,qty,delta]=bar
      assert.deepEqual(bar,bars[ladder.length]); assert(t%60===0 && (!ladder.length || t>ladder.at(-1)[0]))
      const prices=new Set();let total=0,net=0
      for(const row of levels){
        const [price,bid,ask]=row
        assert(row.length===3 && Number.isSafeInteger(price/inventory.tick) && price>=l && price<=h && !prices.has(price))
        assert(Number.isSafeInteger(bid) && bid>=0 && Number.isSafeInteger(ask) && ask>=0)
        prices.add(price);total+=bid+ask;net+=ask-bid
      }
      assert.equal(total,qty,`volume at ${t}`);assert.equal(net,delta,`delta at ${t}`)
      const old=previous.get(t)
      if(old)assert.deepEqual(orderedTimes.has(t)?levels:[...levels].sort(byPrice),orderedTimes.has(t)?old:[...old].sort(byPrice))
      ladder.push([t,levels])
    }
  }
  assert.equal(ladder.length,bars.length)
  const aux=readHash(inventory.aux)
  for(const kind of ['days','weeks']){
    const rows=aux[kind];assert(rows.every((r,i)=>Number.isSafeInteger(r.t) && (!i || r.t>rows[i-1].t)))
    for(const old of session[kind])assert.deepEqual(rows.find(r=>r.t===old.t),old)
  }
  // A newer buffer is not by itself proof of greater coverage. Require every prior
  // occurrence (including duplicates), and retain the new captured sequence, not a sort.
  const counts=new Map()
  for(const [i,row] of aux.big.entries()){
    assert(row.length===8 && row.every(Number.isFinite) && (!i || row[0]>=aux.big[i-1][0]))
    const k=JSON.stringify(row);counts.set(k,(counts.get(k)??0)+1)
  }
  for(const batch of earlierOrders){
    const left=new Map(counts)
    for(const r of batch){const k=JSON.stringify(r),n=left.get(k);assert(n>0,`missing grouped order ${k}`);left.set(k,n-1)}
  }
  return {ladder,aux,inventory}
}
