// Build a real Vite entry against a single temporary opt-in pack; never install in the checkout.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {copyFile, mkdir, mkdtemp, readFile, rm, symlink, writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {dirname, join} from 'node:path'
import {fileURLToPath, pathToFileURL} from 'node:url'
import {gunzipSync} from 'node:zlib'
import {build} from 'vite'

const home = dirname(fileURLToPath(import.meta.url)), root = await mkdtemp(join(tmpdir(),'tv-local-vite-'))
try {
  const dir = join(root,'feed-local'); await mkdir(dir)
  for (const name of ['compile.ts','manifest.ts','validate.ts','provider.ts','model.ts','index.ts']) await copyFile(join(home,name),join(dir,name))
  for (const name of ['flow','options']) await symlink(join(home,'..',name),join(root,name),'dir')
  await symlink(join(home,'../../../../node_modules'),join(root,'node_modules'),'dir')
  const original = join(home,'../flow/nq-parity.json.gz')
  const bytes = await readFile(original), source = createHash('sha256').update(bytes).digest('hex')
  const evidence = JSON.parse(await readFile(join(home,'../flow/reference.json'),'utf8'))
  assert.equal(source,evidence.ownedFixtureSha256)
  const cutoff = 1796398980, start = cutoff-80
  const rows = JSON.parse(gunzipSync(bytes)).orders.filter(r => r[0] >= start && r[0] < cutoff)
  const input = join(root,'input.json')
  await writeFile(input,JSON.stringify({version:1,kind:'big',symbol:'NQ',dataSymbol:'NQ',sourceSha256:source,bigMin:50,from:start,until:cutoff+1,rows,availableAt:rows.map(()=>cutoff)}))
  const result = JSON.parse(execFileSync('bun',['--no-install',join(dir,'compile.ts'),'install',input,original],{encoding:'utf8',timeout:10000}))
  assert.equal(result.observations,3)
  const resultBuild = await build({root,configFile:false,logLevel:'error',build:{lib:{entry:join(dir,'index.ts'),formats:['es']},modulePreload:false,
    rolldownOptions:{output:{entryFileNames:'menu.mjs',chunkFileNames:'chunk-[hash].mjs'}}}})
  const chunks = (Array.isArray(resultBuild) ? resultBuild : [resultBuild]).flatMap(r=>r.output).filter(c=>c.type==='chunk')
  const eager = new Set()
  function visit(file) {if(eager.has(file)) return; eager.add(file); chunks.find(c=>c.fileName===file)?.imports.forEach(visit)}
  visit('menu.mjs')
  const raw = chunks.filter(c=>Object.keys(c.modules).some(m=>m.includes('/installed/') && m.includes('pack.json')))
  assert.equal(raw.length,1); assert(!eager.has(raw[0].fileName))
  assert(!chunks.some(c=>eager.has(c.fileName) && Object.keys(c.modules).some(m=>m.endsWith('/validate.ts'))))
  const api = await import(pathToFileURL(join(root,'dist/menu.mjs')).href)
  assert.equal(api.feedExample('TV_BIG2','NQ','1m'),cutoff)
  assert.equal(api.feedStatus('TV_BIG2','NQ','1m',cutoff-1),undefined)
  assert.equal(api.feedStatus('TV_BIG2','NQ','1m',cutoff),'partial')
  assert.equal(await api.loadFeed('TV_BIG2','MNQ','1m',cutoff,start),undefined)
  const loaded = await api.loadFeed('TV_BIG2','NQ','1m',cutoff,cutoff-30)
  assert.deepEqual(loaded.big,rows.slice(1)); assert.equal(loaded.bigMin,50)
  console.log(JSON.stringify({sourceSha256:source,packSha256:result.digest,installedRows:rows.length,returnedRows:loaded.big.length,eligibleAt:cutoff,staticMenuContainsData:false,staticMenuContainsValidator:false},null,2))
} finally { await rm(root,{recursive:true,force:true}) }
