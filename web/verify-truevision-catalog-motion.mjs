// Usage: CHROME_BIN=/usr/bin/brave-browser node web/verify-truevision-catalog-motion.mjs http://127.0.0.1:PORT NEW_DIR
// Supply a dedicated binary/process with a new DB_PATH. --all-clocks repeats every available study at every clock.
// --ids=EMA,RSI selects a development subset; never labeled full coverage.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { chromium } from 'playwright'
import { installMotionObserver } from './truevision-motion-observer.mjs'
import { button, clock, inventory, openSession, studyMotion, waitClock } from './truevision-motion-actions.mjs'

const [origin, dir, ...flags] = process.argv.slice(2)
assert.ok(/^http:\/\/127\.0\.0\.1:\d+$/.test(origin) && dir, 'Supply an isolated loopback origin and a new output directory')
assert.ok(flags.every(f=>f==='--all-clocks'||/^--ids=[\w,]+$/.test(f)), 'Unknown CLI flag')
const all = flags.includes('--all-clocks'), selected = flags.find(f=>f.startsWith('--ids='))?.slice(6).split(',')
const json = async url => JSON.parse(await readFile(new URL(url, import.meta.url)))
const catalog = await json('./src/replay/truevision/catalog.json'), layouts=await json('./src/replay/truevision/technical/layout.json')
const known = (await json('../reports/truevision-nq/catalog-final/catalog-browser.json')).menus
const native=await json('../reports/truevision-nq/technical-chromium-points.json')
const sourceStamp=Object.keys(known).find(s=>Date.parse(s+':00-05:00')/1000===native.at)
assert.ok(sourceStamp,'Missing digest-locked NQTV source clock')
const frozen = await readFile(new URL('../reports/truevision-nq/nqtv-minute.json.gz',import.meta.url))
const bars = new Map(JSON.parse(gunzipSync(frozen)).bars.map(b => [b[0],b]))
const ids=Object.keys(catalog).sort(), stamps=Object.keys(known), missing=['TV_DARKPOOL','TV_HEATMAP','TV_UWDRIFT','TV_UWFLOW']
assert.equal(ids.length,131); assert.equal(stamps.length,4); if(selected)assert.ok(selected.every(id=>ids.includes(id)))
const plans = Object.fromEntries(stamps.map(s=>[s,[]]))
for(const id of ids.filter(i=>!selected||selected.includes(i))) {
  const eligible=stamps.filter(s=>known[s].some(r=>r.id===id&&!r.disabled))
  assert.equal(!eligible.length,missing.includes(id),id)
  if(!eligible.length)continue
  const pinned=native.studies[id]?.points.count>0 && eligible.includes(sourceStamp)
  const clocks=all?eligible:[pinned?sourceStamp:eligible.reduce((a,b)=>plans[a].length<=plans[b].length?a:b)]
  for(const s of clocks)plans[s].push(id)
}
const endpoint=await fetch(origin+'/api/v1/sessions');assert.equal(endpoint.status,200)
assert.deepEqual(await endpoint.json(),[],'Refusing to mutate a server with pre-existing sessions. Start with a fresh DB_PATH.')
await mkdir(dir)
const output=join(dir,'catalog-motion.json'), records=[], menus={}, errors=[], fatal=[]
const report = async () => {
  const complete=new Set(records.filter(r=>r.status==='exercised').map(r=>r.id)), failed=records.filter(r=>r.status==='failed').length
  const disabled=missing.filter(id=>stamps.every(s=>menus[s]?.find(r=>r.id===id)?.disabled))
  const planned=Object.values(plans).reduce((n,p)=>n+p.length,0)
  const evidence={mode:selected?'subset':all?'all-enabled-clock-pairs':'one-enabled-clock-per-study',sourceOHLCVSHA256:createHash('sha256').update(frozen).digest('hex'),
    sourcePointEngine:native.engine,sourcePointOracle:'reports/truevision-nq/technical-chromium-points.json',
    scope:'Real isolated embedded NQTV 1m; each active study tested alone. Frozen genuine OHLCV, exact worker reply digest, historical legend where numeric plot mapping exists, per-pane canvas bitmap changes. Not pixel equivalence to the remote website. Disabled studies are never counted as exercised.',
    planned, recorded:records.length, exercisedIDs:complete.size, failures:failed, disabledOnly:disabled, unexercised:ids.filter(id=>!complete.has(id)&&!disabled.includes(id)),plans,menus,records,errors,fatal}
  await writeFile(output+'.tmp', JSON.stringify(evidence,null,2));await rename(output+'.tmp',output)
}
async function recover(p,t) {
  if(await button(p,'Pause replay (Space)').isVisible())await button(p,'Pause replay (Space)').click()
  const close=button(p,'Close indicator library');if(await close.isVisible())await close.click()
  const remove=p.locator('[aria-label="Active indicators"]').getByRole('button',{name:/^Remove /})
  while(await remove.count()) { await p.locator('.tv-study-row').first().hover(); await remove.first().click() }
  const now=await clock(p);assert.ok(Math.abs(t-now)<=20*60 && (t-now)%60===0,'Cannot recover cursor')
  for(let at=now;at!==t;){const dir=Math.sign(t-at);await p.getByRole('button',{name:dir<0?/^Previous replay interval/:/^Next replay interval/}).click();at+=dir*60;await waitClock(p,at)}
}
const browser=await chromium.launch({executablePath:process.env.CHROME_BIN,headless:true})
try {
  const cdp=await browser.newBrowserCDPSession(),{product,jsVersion}=await cdp.send('Browser.getVersion');await cdp.detach()
  assert.deepEqual({product,jsVersion},native.engine,'Regenerate the original-source oracle using web/verify-truevision-chromium-oracle.mjs with this browser')
  const p=await browser.newPage({viewport:{width:1500,height:900},timezoneId:'America/New_York',deviceScaleFactor:1,reducedMotion:'reduce'})
  p.setDefaultTimeout(12000);p.on('pageerror',e=>errors.push(String(e)));await p.addInitScript(installMotionObserver)
  for(const stamp of stamps) {
    await openSession(p,origin,stamp)
    const at=Date.parse(stamp+':00-05:00')/1000
    await button(p,'Chart settings for 1m').click();await button(p,'Use TrueVision dark colors').click();await button(p,'Apply').click()
    const actual=await inventory(p);menus[stamp]=actual;await report()
    assert.deepEqual(actual.map(r=>r.id).sort(),ids)
    for(const row of actual){assert.equal(row.disabled,known[stamp].find(r=>r.id===row.id)?.disabled,`${row.id} availability at ${stamp}`);if(row.disabled)assert.match(row.detail,/No feed/i)}
    for(const id of plans[stamp]) {
      const record={id,stamp,at,status:'started',screenshot:`${id}-${at}.png`,feedSensitive:/Recorded feed/i.test(actual.find(r=>r.id===id).detail)};records.push(record)
      const nativePoints=stamp===sourceStamp?native.studies[id]?.points:undefined
      try{await studyMotion(p,record,bars,layouts[id],nativePoints?.count>0?nativePoints:undefined,join(dir,record.screenshot));record.status='exercised'}
      catch(e){record.status='failed';record.error=String(e.stack??e);console.error(stamp,id,record.error.split('\n')[0]);await p.screenshot({path:join(dir,id+'-'+at+'-failed.png')});await report();await recover(p,at)}
      await report()
    }
    const exit=button(p,'Exit replay session');await exit.click();await exit.waitFor({state:'hidden'});console.log(stamp,plans[stamp].length,'cases')
  }
  assert.deepEqual(errors,[]);assert.equal(records.filter(r=>r.status==='failed').length,0,'Catalog gesture failures; inspect '+output)
  assert.equal(records.length,Object.values(plans).flat().length)
  if(!selected)assert.equal(new Set(records.map(r=>r.id)).size,127)
} catch(e) { fatal.push(String(e.stack??e));process.exitCode=1;console.error(e) }
finally{await report();await browser.close()}
console.log(output)
