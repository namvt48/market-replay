import { contracts, price, priceTicks } from '../trading/ticket'

// Loading the application shell or a research report must not initialize the replay engine.
type Engine = typeof import('../../replay/replay-engine').replayEngine
let engine: Engine | undefined

// The chart owner already has the engine. Never defer a keypress: successive
// events must see the previous tick, even on first focus.
export function bindReplayInputs(replay: Engine): () => void {
  engine = replay
  return () => { if (engine === replay) engine = undefined }
}

function needsReplay(input: HTMLInputElement): boolean {
  if (input.type === 'text') return !!input.closest('.ticket-inputs') && ['numeric', 'decimal'].includes(input.inputMode)
  if (input.type !== 'number' || input.step !== 'any' || !input.closest('[data-drawing-inspector]')) return false
  // Position and Fibonacci inspectors both contain step="any" inputs. Match
  // coordinate ids or a position risk panel, never translated field names.
  return input.id.includes('-price-') || (!input.min && !input.max && !input.id &&
    !!input.closest('[role="tabpanel"]')?.querySelector('input[id$="-risk"]'))
}

function commit(input: HTMLInputElement, value: string): void {
  if (value === input.value) return
  // Bypass React's per-instance value tracker, then use the same validation path as typing.
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value)
  input.dispatchEvent(new Event('input', { bubbles: true }))
}

function stepTicket(input: HTMLInputElement, delta: number, replay: Engine): void {
  const snapshot = replay.getSnapshot()
  if (input.inputMode === 'numeric') {
    const max = input.id === 'ticket-quantity' ? snapshot.fill?.config.maxContracts : Number.MAX_SAFE_INTEGER
    if (!max) return
    const quantity = contracts(input.value, max)
    if (quantity !== null) commit(input, String(Math.min(max, Math.max(1, quantity + delta))))
    return
  }
  const symbol = snapshot.activeSymbol ?? snapshot.symbol
  if (!symbol) return
  const current = priceTicks(symbol, input.value)
  if (current === null) return
  const next = Math.max(1, current + delta)
  const text = price(symbol, next)
  if (priceTicks(symbol, text) === next) commit(input, text)
}

function stepNumber(input: HTMLInputElement, delta: number, tick?: number): void {
  if (input.validity.badInput) return
  // The browser handles exact decimal stepping, min/max and the step base. Never
  // replace step="any" on the real field: typed fractional values remain legal.
  const control = document.createElement('input')
  control.type = 'number'
  control.min = input.min
  control.max = input.max
  control.step = input.step === 'any' ? String(tick ?? 0.01) : input.step
  control.defaultValue = input.step === 'any' && !tick ? input.value : tick ? '0' : input.defaultValue
  control.value = input.value
  if (delta > 0) control.stepUp(delta)
  else control.stepDown(-delta)
  if (control.value && control.validity.valid) commit(input, control.value)
}

function stepReplay(input: HTMLInputElement, delta: number, replay: Engine): void {
  if (input.type === 'text') return stepTicket(input, delta, replay)
  const { selectedDrawing, activeSymbol, symbol } = replay.getSnapshot()
  const position = selectedDrawing?.type === 'long-position' || selectedDrawing?.type === 'short-position'
  const tick = (position && selectedDrawing.positionTickSize) || (activeSymbol ?? symbol)?.tickSize
  if (tick && tick > 0) stepNumber(input, delta, tick)
}

function onKey(event: KeyboardEvent): void {
  if (event.defaultPrevented || event.isComposing || event.altKey || event.metaKey || event.ctrlKey) return
  if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
  const input = event.target
  if (!(input instanceof HTMLInputElement) || input.readOnly || input.matches(':disabled')) return
  const replay = needsReplay(input)
  if (!replay && (input.type !== 'number' || (!event.shiftKey && input.step !== 'any'))) return
  event.preventDefault()
  const delta = (event.key === 'ArrowUp' ? 1 : -1) * (event.shiftKey ? 10 : 1)
  if (!replay) return stepNumber(input, delta)
  if (engine) stepReplay(input, delta, engine)
}

export function installNumericKeys(): () => void {
  document.addEventListener('keydown', onKey)
  return () => document.removeEventListener('keydown', onKey)
}
