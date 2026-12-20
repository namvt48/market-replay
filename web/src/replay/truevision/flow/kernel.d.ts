import type { Bar, FlowPayload, Options } from './feed'

type ValueRow = FlowPayload['result'][number]
interface Figure {
  key:string
  title:string
  type:'line'|'bar'
  styles?: (data:{current:{indicatorData:ValueRow;kLineData:Bar}})=>{color:string}
}
export interface FlowKernel {
  zLevel?:number
  precision?:number
  shouldFormatBigNumber?:boolean
  calcParams:number[]
  figures:Figure[]
  styles?:{lines?:{size:number;color:string}[]}
  prepare?:(bars:Bar[], options:Options)=>unknown
  calc:(bars:Bar[], ind:{calcParams:Options[string][]})=>ValueRow[]
  draw?:(args:object)=>unknown
}
export function kernel(payload:FlowPayload):FlowKernel
