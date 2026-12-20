import { z } from 'zod'
import { fetchApi, sessionSchema } from '../api/client'
import type { SessionWorkspaceSnapshot } from './session-workspace-snapshot'

const branch = sessionSchema.extend({ parentId: z.string(), forkTs: z.number().int(),
  baselineCount: z.number().int().nonnegative(), baselineEquity: z.number().int() })
export type Branch = z.infer<typeof branch>

export async function fetchBranches(signal?: AbortSignal): Promise<Branch[]> {
  const response = await fetchApi('/api/v1/branches', {signal})
  return z.array(branch).parse(await response.json())
}

export async function fork(name:string,snapshot:SessionWorkspaceSnapshot):Promise<string> {
  const path = '/api/v1/sessions/' + encodeURIComponent(snapshot.owner.id) + '/branches'
  const response = await fetchApi(path, {method:'POST', headers:{'Content-Type':'application/json'},
    body:JSON.stringify({name,snapshot}), signal:AbortSignal.timeout(15000)})
  return z.object({id:z.string()}).parse(await response.json()).id
}
