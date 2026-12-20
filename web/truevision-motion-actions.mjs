import assert from 'node:assert/strict'

const sleepFrames = p => p.evaluate(() => window.motionProbe.frames())
const leave = async p => { await p.mouse.move(2, 2); await sleepFrames(p) }
const snap = (p, pixels = false) => p.evaluate(arg => window.motionProbe.snapshot(arg), pixels)
export const button = (p, name) => p.getByRole('button', { name, exact: true })
const menu = p => p.getByRole('dialog', { name: 'Indicator library' })
const rows = p => menu(p).locator('button[data-study-id]')
export const clock = p => p.evaluate(() => Date.parse(document.querySelector('#replay-controls time[datetime]')?.dateTime)/1000)
export const waitClock = (p, t) => p.waitForFunction(t => Date.parse(document.querySelector('#replay-controls time[datetime]')?.dateTime)/1000 === t, t)
const heights = s => s.boxes.map(b => [b[1], b[3]])
const minute = s => Number(s.slice(0, 2)) * 60 + Number(s.slice(3))
function slope(rows, axis) {
  const slopes = [], points = rows.map(([label, x, y]) => axis === 'x' ? [minute(label), x] : [Number(label.replaceAll(',', '')), y]).sort((a,b) => a[0]-b[0])
  for (let i = 1; i < points.length; i++) {
    const [a, x] = points[i-1], [b, y] = points[i]
    if (b > a && (axis !== 'x' || y > x)) slopes.push((y-x)/(b-a))
  }
  assert.ok(slopes.length, `Too few ${axis} axis ticks: ${JSON.stringify(rows)}`)
  return slopes.sort((a,b) => a-b)[slopes.length >> 1]
}
function compact(s) {
  return { cursor: s.cursor, panes: heights(s), xScale: slope(s.x, 'x'), yScale: slope(s.y, 'y'),
    xTick: s.x[0], yTick: s.y[0], pixels: s.hashes, projection: s.projection, legend: s.legend }
}
export async function openSession(p, origin, stamp) {
  await p.goto(origin)
  const symbol = p.getByRole('button', { name: /^Change symbol, current / }); await symbol.waitFor()
  if (!(await button(p,'Change symbol, current NQTV').isVisible())) {
    await symbol.click(); await p.getByRole('textbox', { name: 'Search symbols' }).fill('NQTV')
    await p.getByRole('button', { name: /^Select NQTV,/ }).click()
  }
  await button(p,'Change symbol, current NQTV').waitFor()
  if (await button(p,'Show operations panel').isVisible()) await button(p,'Show operations panel').click()
  await p.getByRole('tab', { name: 'Sessions' }).click(); await button(p,'New session').click()
  await p.getByLabel('Session name').fill('Motion '+stamp); await p.getByLabel('Replay start').fill(stamp); await button(p,'Start replay').click()
  await button(p,'NQTV 1m chart symbol and timeframe').waitFor(); await waitClock(p, Date.parse(stamp+':00-05:00')/1000)
  await p.getByRole('slider', { name: 'Replay speed' }).press('Home')
  assert.equal(await p.getByRole('slider', { name: 'Replay speed' }).inputValue(), '1')
}
export async function inventory(p) {
  await button(p,'Indicators').click(); await rows(p).first().waitFor()
  const list = await rows(p).evaluateAll(bs => bs.map(b => ({ id: b.dataset.studyId, disabled: b.disabled, missingFeed: b.dataset.missingFeed === 'true', detail: b.innerText })))
  await button(p,'Close indicator library').click(); return list
}
async function select(p, id) {
  await button(p,'Indicators').click(); await menu(p).getByRole('searchbox').fill(id)
  await menu(p).locator(`button[data-study-id="${id}"]`).click()
  await button(p,'Close indicator library').click()
  assert.equal(await p.locator('[aria-label="Active indicators"]').getByRole('button',{name:/^Remove /}).count(), 1)
}
const prev = p => p.getByRole('button', { name: /^Previous replay interval/ }).click()
const next = p => p.getByRole('button', { name: /^Next replay interval/ }).click()
async function worker(p, id, t, previous, bars, feedSensitive = false) {
  await p.waitForFunction(({ id, t, previous }) => { const q = window.motionProbe.latest.get(id); return q?.serial > previous && q.cutoff === t+59 }, { id, t, previous })
  const run = await p.evaluate(id => window.motionProbe.runSummary(id), id)
  assert.equal(run.timeframe,'1m'); assert.equal(run.session,'eth'); assert.equal(run.cutoff, t+59)
  const [time, o, h, l, c, volume] = bars.get(t) ?? []
  assert.deepEqual(run.tail, { time, openTicks: o*4, highTicks: h*4, lowTicks: l*4, closeTicks: c*4, volume }, id+' worker tail vs frozen NQTV')
  const noFeed=Boolean(run.legend?.startsWith('No feed at this cursor'))
  if (feedSensitive || noFeed) {
    const item = (await inventory(p)).find(r => r.id === id)
    run.feedMenu = {disabled:item.disabled, missingFeed:item.missingFeed, message:item.detail}
    assert.equal(noFeed, /No feed/i.test(run.feedMenu.message), `${id}: worker and menu disagree on missing feed at ${t}`)
    if(noFeed){assert.ok(item.missingFeed);assert.equal(item.disabled,false,'active study remains removable');assert.equal(run.plots+run.draws,0);await p.getByText(run.legend,{exact:true}).first().waitFor()}
  }
  return run
}
async function drag(p, x, y, dx, dy) {
  await p.mouse.move(x,y); await p.mouse.down(); await p.mouse.move(x+dx,y+dy,{steps:8}); await p.mouse.up(); await leave(p)
}
async function resetView(p) {
  const { price: [x,y,w,h] } = await snap(p)
  await p.mouse.click(x+w*.64, y+h*.67, {button:'right'}); await p.getByRole('menuitem',{name:'Reset chart view'}).click(); await leave(p)
}
async function hover(p, base, t, id, bars, layout) {
  const [x, y, w, h] = base.price
  const date = new Date(t*1000).toLocaleTimeString('en-GB', {timeZone:'America/New_York',hour:'2-digit',minute:'2-digit'})
  const target = base.x.map(([label, px]) => ({ label, px, back:(minute(date)-minute(label)+1440)%1440 }))
    .filter(a => a.back > 0 && a.back < 360 && a.px > w*.30 && a.px < w-12).sort((a,b)=>Math.abs(a.back-10)-Math.abs(b.back-10))[0]
  assert.ok(target, `${id}: no historical labeled tick in viewport`)
  await p.mouse.move(x+target.px,y+h*.7); const s = await snap(p), at=t-target.back*60
  assert.equal(s.latest,false); assert.deepEqual(s.ohlc,bars.get(at)?.slice(1,5), `historical OHLC at ${target.label}`)
  const {series,meta}=await p.evaluate(({id,at})=>{const r=window.motionProbe.latest.get(id).result;return {series:r.plots.filter(p=>p.time===at).map(({key,value})=>({key,value})),meta:r.plotLegend}}, {id,at})
  const samples=new Map(series.map(p=>[p.key,p.value])), checks=[], tokens=s.legend.split(/[\n·]/).map(t=>t.trim()), baseTokens=base.legend.split(/[\n·]/).map(t=>t.trim())
  const fields=meta?.fields??(id==='EMA'||id==='MA'?series.map(({key},i)=>({key,title:base.legend.match(new RegExp(`${id}\\d+:`,'g'))?.[i]})):layout?.fields??[])
  for(const {key,title=key+':'} of fields){
    if(!title.trim() || key==='h' || key==='l' || checks.length===5)continue
    const field=title.trim()+' ', displayed=tokens.find(t=>t.startsWith(field))?.slice(field.length), sourceValue=samples.get(key)
    if(!meta && !baseTokens.some(t=>t.startsWith(field)))continue
    if(sourceValue===undefined){if(meta)assert.equal(displayed,undefined,`${id} showed ${title} during a historical data gap`);continue}
    assert.ok(displayed, `${id}: missing historical field ${title} in ${s.legend}`)
    const compact=meta?.compact??layout?.compact, precision=meta?.precision??displayed.split('.')[1]?.length??0
    const expected=compact ? Math.abs(sourceValue)>=1e6?(sourceValue/1e6).toFixed(2)+'M':Math.abs(sourceValue)>=1e3?(sourceValue/1e3).toFixed(1)+'K':String(Math.round(sourceValue)) : sourceValue.toFixed(precision)
    checks.push({key,title,sourceValue,displayed});assert.equal(displayed,expected,`${id} ${title} historical at ${at}: ${displayed} vs ${expected}`)
  }
  await leave(p); return { at, label:target.label, ohlc:s.ohlc, legend:s.legend, series:series.slice(0,12), checks }
}
async function gestures(p, base, rec) {
  const [x,y,w,h] = base.price
  await drag(p,x+w*.57,y+h*.7,95,0); const pan=await snap(p,rec.id)
  const old = new Map(base.x.map(([s,v])=>[s,v])), common=pan.x.filter(([s])=>old.has(s))
  const dx=common.map(([s,v])=>v-old.get(s)).sort((a,b)=>a-b)[common.length>>1]
  assert.ok(Math.abs(dx)>15,`Pan left camera unchanged (tick displacement ${dx})`); rec.pan={...compact(pan),dx}
  await p.mouse.move(x+w*.64,y+h*.7); await p.mouse.wheel(0,-220); await leave(p); const zoom=await snap(p,rec.id)
  rec.zoom=compact(zoom); assert.ok(Math.abs(rec.zoom.xScale/rec.pan.xScale-1)>.02,'Time zoom did not change X scale')
  const [zx,zy,zw,zh]=zoom.price; await drag(p,zx+zw+18,zy+zh*.45,0,Math.min(90,zh*.23)); const scale=await snap(p,rec.id)
  rec.priceScale=compact(scale); assert.ok(Math.abs(rec.priceScale.yScale/rec.zoom.yScale-1)>.02,'Price-axis drag did not change Y scale')
  for(const s of [pan,zoom,scale]) assert.equal(s.cursor,base.cursor)
  return scale
}
async function eyeRoundTrip(p, rec) {
  const {id,at}=rec, box=p.locator('[aria-label="Active indicators"]'), readout=box.locator('span[title]')
  const hide=box.getByRole('button',{name:/^Hide /}), show=box.getByRole('button',{name:/^Show /})
  await p.waitForFunction(({id,at})=>window.motionProbe.latest.get(id)?.cutoff===at+59,{id,at})
  await leave(p);const before=await snap(p,id), note=await readout.allTextContents()
  const serial=await p.evaluate(id=>window.motionProbe.latest.get(id).serial,id)
  await box.locator('.tv-study-row').hover()
  await hide.click();await show.waitFor();await leave(p)
  const hidden=await snap(p,true), hiddenNotes=await readout.allTextContents(), hiddenAlerts=await box.getByRole('status').count()
  assert.equal(await box.getByRole('button',{name:/^Remove /}).count(),1,'Eye must not remove the study')
  await box.locator('.tv-study-row').hover()
  await show.click();await hide.waitFor();await leave(p)
  await p.waitForFunction(note=>{
    const root=document.querySelector('[aria-label="Active indicators"]');if(!root||root.querySelector('[aria-label$=" loading"]'))return false
    return JSON.stringify([...root.querySelectorAll('span[title]')].map(n=>n.textContent))===JSON.stringify(note)
  },note,{timeout:3000})
  const shown=await snap(p,id), result=await p.evaluate(id=>window.motionProbe.runSummary(id),id)
  const changed=(a,b)=>a.hashes.length!==b.hashes.length||a.hashes.some((h,i)=>h!==b.hashes[i])
  rec.eye={before:note,hiddenNotes,hiddenAlerts,shown:await readout.allTextContents(),beforePixels:before.hashes,hiddenPixels:hidden.hashes,
    shownPixels:shown.hashes,hideChanged:changed(before,hidden),showChanged:changed(hidden,shown),showSerial:result.serial,
    delivery:result.serial===serial?'cached':'fresh worker',showDigest:result.digest}
  assert.deepEqual(hiddenNotes,[],'Hidden study retained a legend or viewport note');assert.equal(hiddenAlerts,0)
  assert.equal(result.cutoff,at+59);assert.equal(result.digest,rec.base.digest,'Eye changed output at same replay cursor')
  if(rec.eye.hideChanged)assert.ok(rec.eye.showChanged,'Show did not restore chart paint after Hide changed it')
}
export async function studyMotion(p, rec, bars, layout, source, screenshotFile) {
  const problems=rec.problems=[]
  async function check(label, action){try{return await action()}catch(e){problems.push(`${label}: ${e.message}`)}}
  const { id, at }=rec; await resetView(p); const empty=await snap(p,true), prior=await p.evaluate(id=>window.motionProbe.latest.get(id)?.serial??0,id)
  await select(p,id); rec.base=await worker(p,id,at,prior,bars); assert.doesNotMatch(rec.base.legend??'',/^No feed at this cursor/)
  if(source){
    rec.nativePoints={expected:source.sha256,observed:await p.evaluate(id=>window.motionProbe.pointDigest(id),id),count:source.count}
    await check('native point sequence',()=>{assert.equal(rec.base.plots,source.count);assert.equal(rec.nativePoints.observed,source.sha256)})
  }
  await leave(p); const base=await snap(p,id); rec.before=compact(base); rec.addPixelChange=JSON.stringify(empty.hashes)!==JSON.stringify(base.hashes)
  rec.visibleWitness=rec.addPixelChange?'changed-chart-bitmap':rec.base.legend?'legend-without-bitmap-change':'worker-result-only-at-this-camera'
  await p.locator('[data-chart-host]').first().locator('..').screenshot({path:screenshotFile});assert.equal(await clock(p),at)
  rec.hover=await check('historical hover',()=>hover(p,base,at,id,bars,layout));await leave(p)
  const restored=await snap(p);await check('unhover latest',()=>{assert.equal(restored.latest,true);assert.deepEqual(restored.ohlc,bars.get(at).slice(1,5));assert.equal(restored.legend,base.legend)})
  const camera=await gestures(p,base,rec)
  await next(p); await waitClock(p,at+60); rec.next=await worker(p,id,at+60,rec.base.serial,bars,rec.feedSensitive)
  await prev(p); await waitClock(p,at); rec.rewind=await worker(p,id,at,rec.next.serial,bars)
  await check('rewind output',()=>assert.equal(rec.rewind.digest,rec.base.digest))
  await leave(p); const rewind=await snap(p,id); rec.afterRewind=compact(rewind)
  await check('rewind pane position/height',()=>assert.deepEqual(heights(rewind),heights(camera)))
  // Viewport notes can legitimately change if transport re-centers X; compare the replay result at the same time.
  const expectedOHLC=bars.get(at).slice(1,5);rec.rewindReadout={initial:rewind.ohlc,expected:expectedOHLC,initiallyMatched:JSON.stringify(rewind.ohlc)===JSON.stringify(expectedOHLC)}
  await check('rewind rendered readout',async()=>{
    if(rec.base.legend)assert.ok(rewind.legend.includes(rec.base.legend))
    if(!rec.rewindReadout.initiallyMatched){const start=performance.now();await p.waitForFunction(values=>{
      const els=[...document.querySelectorAll('[aria-label="OHLC values"] b')];return els.length===values.length&&els.every((e,i)=>Number(e.textContent)===values[i])
    },expectedOHLC,{timeout:750});rec.rewindReadout.additionalSettleMs=performance.now()-start}
  })
  if(source && (id==='EMA'||id==='RSI')) await check('visible source-point pixels',()=>{
    for(const stage of [rec.before,rec.pan,rec.zoom,rec.priceScale,rec.afterRewind])assert.ok(stage.projection?.matched>=2,`${id}: fewer than two source time/value anchors had a matching rendered color`)
  })
  await button(p,'Play replay (Space)').click()
  const live=await p.waitForFunction(({id,at})=>{
    const t=window.motionProbe.clock(), q=window.motionProbe.latest.get(id)
    if(t>at && q?.cutoff===t+59 && document.querySelector('[aria-label="Pause replay (Space)"]'))
      return {clock:t,cutoff:q.cutoff,serial:q.serial,tail:q.tail,legend:q.result?.legend,error:q.error}
  },{id,at})
  rec.playing=await live.jsonValue();await live.dispose();assert.ok(!rec.playing.error)
  assert.equal(rec.playing.tail.time,rec.playing.clock)
  await button(p,'Pause replay (Space)').click(); const end=await clock(p); assert.ok(end>at)
  rec.pause=await worker(p,id,end,rec.rewind.serial,bars,rec.feedSensitive)
  await p.waitForTimeout(1100); assert.equal(await clock(p),end,`${id}: paused clock advanced`)
  assert.ok((end-at)/60<=10 && (end-at)%60===0, 'Unexpected cursor jump while playing')
  for (let t=end-60;t>=at;t-=60) {await prev(p);await waitClock(p,t)}
  await check('Hide / Show',()=>eyeRoundTrip(p,rec))
  await p.locator('.tv-study-row').hover()
  await p.locator('[aria-label="Active indicators"]').getByRole('button',{name:/^Remove /}).click()
  await p.locator('[aria-label="Active indicators"]').waitFor({state:'hidden'}); rec.removed=true
  rec.emptyBefore=heights(empty); rec.emptyAfter=heights(await snap(p))
  await check('removing study restores price and volume layout',()=>assert.deepEqual(rec.emptyAfter,rec.emptyBefore))
  assert.equal(problems.length,0,problems.join('\n'))
}
