/** Offline operator CLI (Bun). Only our code is executed; inputs are regular JSON files. */
import {createHash} from 'node:crypto'
import {constants} from 'node:fs'
import {open, lstat, mkdir, mkdtemp, readdir, rename, rm, writeFile} from 'node:fs/promises'
import {dirname, join, resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {maxBytes, validate, type Input} from './validate'
import {maxPacks, studies, validHeader, type Header} from './manifest'

async function readJSON(file: string, limit: number) {
  const fd = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const st = await fd.stat()
    if (!st.isFile() || st.size < 2 || st.size > limit) throw Error('Input must be a bounded, regular non-symlink JSON file')
    const buffer = Buffer.alloc(st.size + 1)
    let n = 0
    while (n < buffer.length) { const {bytesRead} = await fd.read(buffer,n,buffer.length-n); if (!bytesRead) break; n += bytesRead }
    if (n !== st.size) throw Error('Input changed during read')
    return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(buffer.subarray(0,n))) as unknown
  } finally { await fd.close() }
}
async function verifySource(file: string, expected: string) {
  const fd = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const stat = await fd.stat(), size = stat.size
    if (!stat.isFile() || size < 1 || size > 64 * 1024 * 1024) throw Error('Original source must be a regular file of at most 64 MiB')
    const hash = createHash('sha256'), buffer = Buffer.alloc(Math.min(65536,size + 1))
    let n = 0
    while (n <= size) {
      const {bytesRead} = await fd.read(buffer,0,Math.min(buffer.length,size+1-n))
      if (!bytesRead) break
      hash.update(buffer.subarray(0,bytesRead)); n += bytesRead
    }
    if (n !== size || hash.digest('hex') !== expected) throw Error('Original source SHA-256 mismatch')
  } finally { await fd.close() }
}
export async function compile(file: string, sourceFile: string) {
  const raw = await readJSON(file,maxBytes), data = validate(raw), p = raw as Input
  await verifySource(sourceFile,p.sourceSha256)
  // Rebuild the object from approved fields; do not embed private provenance paths or unrecognized snapshot properties.
  const text = JSON.stringify({version:1,kind:p.kind,symbol:p.symbol,dataSymbol:p.dataSymbol,sourceSha256:p.sourceSha256,
    from:p.from,until:p.until,availableAt:p.availableAt,rows:data.smile ? [data.smile] : data.rows,bigMin:p.bigMin})
  if (Buffer.byteLength(text) > maxBytes) throw Error('Compiled pack exceeds byte limit')
  const digest = createHash('sha256').update(text).digest('hex')
  return {text, digest, header:data.header, report:{version:1,kind:p.kind,symbol:p.symbol,sourceSha256:p.sourceSha256,
    digest, bytes:Buffer.byteLength(text),observations:p.rows.length,from:p.from,untilExclusive:p.until,eligibleWindows:data.header.windows,
    status:'partial',studies:studies[p.kind]}}
}
async function install(root: string, text: string, digest: string, header: Header) {
  const dir = join(root,'installed')
  await mkdir(dir,{recursive:true,mode:0o700})
  if (!(await lstat(dir)).isDirectory()) throw Error('Installed packs root must not be a symlink')
  const existing = await readdir(dir,{withFileTypes:true})
  if (existing.length >= maxPacks) throw Error('Local pack count limit exceeded')
  for (const e of existing) {
    if (!e.isDirectory() || !/^[a-f0-9]{64}$/.test(e.name)) throw Error('Unexpected local pack directory entry')
    const h = await readJSON(join(dir,e.name,'meta.json'),128*1024)
    if (!validHeader(h)) throw Error('Invalid installed pack manifest')
    const ids: readonly string[] = studies[header.kind]
    if (h.symbol === header.symbol && h.until > header.from && header.until > h.from && studies[h.kind].some(id=>ids.includes(id))) {
      throw Error('Overlapping local pack; remove the old installation explicitly before replacement')
    }
  }
  const staging = await mkdtemp(join(root,'.staging-'))
  try {
    await writeFile(join(staging,'pack.json'),text,{mode:0o600,flag:'wx'})
    await writeFile(join(staging,'meta.json'),JSON.stringify(header),{mode:0o600,flag:'wx'})
    await rename(staging,join(dir,digest))
  } finally { await rm(staging,{recursive:true,force:true}) }
}
const here = fileURLToPath(import.meta.url)
if (process.argv[1] && here === resolve(process.argv[1])) {
  const [mode,file,source,...extra] = process.argv.slice(2)
  if (!['check','install'].includes(mode) || !file || !source || extra.length) throw Error('Usage: bun --no-install compile.ts check|install PRIVATE-PACK.json ORIGINAL-ARCHIVE')
  const {text,digest,header,report} = await compile(file,source)
  if (mode === 'install') await install(dirname(here),text,digest,header)
  console.log(JSON.stringify({operation:mode,...report},null,2))
}
