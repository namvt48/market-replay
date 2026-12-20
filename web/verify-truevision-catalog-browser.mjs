// Exercise the embedded browser worker via the real menu, a fresh browser and loopback test DB.
import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { chromium } from 'playwright'
const [origin,dir]=process.argv.slice(2)
assert.ok(/^http:\/\/127\.0\.0\.1:\d+$/.test(origin) && dir, 'Supply isolated loopback origin and fresh output directory')
const catalog=JSON.parse(await readFile(new URL('./src/replay/truevision/catalog.json',import.meta.url),'utf8'))
const reference=JSON.parse(gunzipSync(await readFile(new URL('../reports/truevision-nq/nqtv-minute.json.gz',import.meta.url))))
const browser=await chromium.launch({executablePath:process.env.CHROME_BIN,headless:true})
const page=await browser.newPage({viewport:{width:1500,height:900},timezoneId:'America/New_York',reducedMotion:'reduce'})
const errors=[], results={}, menus={}
page.setDefaultTimeout(12000)
page.on('pageerror',e=>errors.push(String(e)))
await page.addInitScript(()=>{
 const post=Worker.prototype.postMessage, queues=new WeakMap(); window.completedStudies={}
 Worker.prototype.postMessage=function(msg,...args){
  if(msg?.type==='run' && msg.payload.context.symbol==='NQTV'){
   if(!queues.has(this)){const pending=new Map();queues.set(this,pending);this.addEventListener('message',({data})=>{
    const q=pending.get(data.id);if(!q)return;pending.delete(data.id);const v=data.value||{}
    window.completedStudies[q.key]={error:data.error,at:q.at,tail:q.tail,n:q.n,plots:v.plots?.length,draws:v.draws?.length,legend:v.legend,
     ms:performance.now()-q.start,shape:v.draws?.[0]?.style?.tvRange?.state}
   })}
   const {script:id,context:{bars,supplemental}}=msg.payload,at=supplemental?.cursorTs
   queues.get(this).set(msg.id,{key:id+'@'+at,at,tail:bars.at(-1),n:bars.length,start:performance.now()})
  }return post.call(this,msg,...args)
 }
})
const button=name=>page.getByRole('button',{name,exact:true}); const menu=page.getByRole('dialog',{name:'Indicator library'})
const rows=()=>menu.locator('button[data-study-id]'),chart=page.locator('[data-chart-host]').first()
const save=()=>writeFile(join(dir,'catalog-browser.json'),JSON.stringify({menus,results,errors,unexercised:Object.keys(catalog).filter(id=>!results[id])},null,2))
try {
 await mkdir(dir,{recursive:true});await page.goto(origin)
 const symbol=page.getByRole('button',{name:/^Change symbol, current /});await symbol.click();await page.getByRole('textbox',{name:'Search symbols'}).fill('NQTV');await page.getByRole('button',{name:/^Select NQTV,/}).click();await button('Change symbol, current NQTV').waitFor()
 await button('Chart settings for 1m').click();await button('Use TrueVision dark colors').click();await button('Apply').click()
 const operations=button('Show operations panel')
 for(const stamp of ['2026-12-02T10:10','2026-12-04T09:40','2026-12-04T16:00','2026-12-03T10:00']){
  const exit=button('Exit replay session')
  if(await exit.isVisible()){await exit.click();await exit.waitFor({state:'hidden'})}
  const sessions=page.getByRole('tab',{name:'Sessions'});await operations.or(sessions).first().waitFor()
  if(!await button('Change symbol, current NQTV').isVisible()){
   await symbol.click();await page.getByRole('textbox',{name:'Search symbols'}).fill('NQTV');await page.getByRole('button',{name:/^Select NQTV,/}).click();await button('Change symbol, current NQTV').waitFor()
  }
  if(await operations.isVisible())await operations.click()
  await page.getByRole('tab',{name:'Sessions'}).click();await button('New session').click();await page.getByLabel('Session name').fill('Reference '+stamp);await page.getByLabel('Replay start').fill(stamp);await button('Start replay').click()
  const at=Date.parse(stamp+':00-05:00')/1000;await page.waitForFunction(t=>Date.parse(document.querySelector('#replay-controls time[datetime]')?.getAttribute('datetime'))/1000===t,at)
  const [time,o,h,l,c,volume]=reference.bars.find(r=>r[0]===at)
  const expected={time,openTicks:o*4,highTicks:h*4,lowTicks:l*4,closeTicks:c*4,volume}
  await button('NQTV 1m chart symbol and timeframe').waitFor();await button('Indicators').click();await menu.getByRole('searchbox').waitFor();await rows().first().waitFor()
  const list=await rows().evaluateAll(bs=>bs.map(b=>({id:b.dataset.studyId,disabled:b.disabled,detail:b.innerText})))
  assert.deepEqual(list.map(r=>r.id).sort(),Object.keys(catalog).sort());menus[stamp]=list
  const enabled=menus[stamp].filter(r=>!r.disabled && !results[r.id]);await button('Close indicator library').click()
  for(const {id} of enabled){
   await button('Indicators').click();await menu.getByRole('searchbox').fill(id);await menu.locator(`button[data-study-id="${id}"]`).click()
   await button('Close indicator library').click()
   const key=id+'@'+(at+59);await page.waitForFunction(k=>!!window.completedStudies[k],key);const run=await page.evaluate(k=>window.completedStudies[k],key)
   assert.ok(!run.error,id+': '+run.error);assert.deepEqual(run.tail,expected,id);assert.doesNotMatch(run.legend??'',/^No feed at this cursor/,id)
   const {shape,...counts}=run;results[id]={stamp,...counts};if(id==='IXR_GBR69')results[id].range=shape
   if(['IXR_GBR69','TV_DELTA','TV_QT','DC_CDCANDLE','TV_CLUSTER','TV_ER','TV_SMILE','TV_TAPE','TV_HAU'].includes(id)){
    await page.mouse.move(2,2);await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));await chart.screenshot({path:join(dir,id+'.png')})
   }
   const legend=page.locator('[aria-label="Active indicators"]');await legend.locator('.tv-study-row').hover();await legend.getByRole('button',{name:/^Remove /}).click();await legend.waitFor({state:'hidden'})
  }
  console.log(stamp,enabled.length,'new studies; cumulative',Object.keys(results).length);await save()
 }
 assert.deepEqual(Object.keys(catalog).filter(id=>!results[id]).sort(), ['TV_DARKPOOL','TV_HEATMAP','TV_UWDRIFT','TV_UWFLOW'])
 assert.deepEqual(errors,[])
} catch(e){await save();console.error((await page.locator('body').innerText()).slice(-3000));throw e} finally{await browser.close()}
