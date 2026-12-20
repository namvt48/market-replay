import { uiText } from '../locale/text'
import type { Film, FilmRequest, Scene } from './film-data'
import { useReviewWorker } from './review-worker'

const worker = () => new Worker(new URL('./film-worker.ts', import.meta.url), { type: 'module', name: 'review-film' })
export const useFilm = (input?: FilmRequest) => useReviewWorker<FilmRequest, Film>(worker, input)

export function ReviewChart({ scene, small }: { scene: Scene; small?: boolean }) {
  const { bars, stop, target, price } = scene
  const levels = [stop, target, price].filter((p): p is number => p != null)
  const low = Math.min(...levels, ...bars.map(b => b.lowTicks))
  const high = Math.max(...levels, ...bars.map(b => b.highTicks))
  const y = (p: number) => high === low ? 110 : 14 + (high-p) * 192 / (high-low)
  const dx = 514 / bars.length
  const last = bars.at(-1)!
  return <svg role="img" aria-label={uiText(scene.stage) + ' · ' + last.closeTicks} viewBox={small ? '0 0 530 220' : '0 0 618 220'}
    style={{ width: '100%', display: 'block', background: 'var(--color-surface-0)', maxHeight: small ? 96 : 360 }}>
    {[high, Math.round((high+low)/2), low].filter((p,i,all) => all.indexOf(p) === i).map(p => <g key={p}>
      <path d={'M0 '+y(p)+' H528'} stroke="var(--color-chart-grid-y)" strokeDasharray="4 3" />
      {!small && <text x="535" y={y(p)+4} fontSize="12" fill="var(--color-muted)">{p}</text>}
    </g>)}
    {bars.map((b,i) => {
      const x = 8 + (i+.5)*dx
      return <g key={b.ts} stroke="currentColor" className={b.closeTicks >= b.openTicks ? 'text-profit-bright' : 'text-loss-bright'}>
        <path d={'M'+x+' '+y(b.lowTicks)+' V'+y(b.highTicks)} />
        <path strokeLinecap="square" strokeWidth={Math.min(7,dx*.62)} d={'M'+x+' '+y(b.openTicks)+' V'+y(b.closeTicks)} />
      </g>
    })}
    {stop != null && <path d={'M0 '+y(stop)+' H528'} stroke="var(--color-loss-bright)" strokeWidth="1.5" strokeDasharray="6 3" />}
    {target != null && <path d={'M0 '+y(target)+' H528'} stroke="var(--color-profit-bright)" strokeWidth="1.5" strokeDasharray="6 3" />}
    {price != null && <circle cx={522-dx/2} cy={y(price)} r={small ? 8 : 5} fill="var(--color-caution)" stroke="var(--color-ink)" />}
  </svg>
}
