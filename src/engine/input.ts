/** Menu-only input adapter for keyboard, Xbox gamepad, and touch/pointer navigation. */
export type Action = 'confirm' | 'back'
export type InputMethod = 'keyboard' | 'gamepad' | 'touch'

const KEY_ACTIONS: Record<Action, string[]> = {
  confirm: ['Enter', 'NumpadEnter', 'Space'],
  back: ['Escape', 'Backspace'],
}
const PAD_ACTIONS: Record<Action, number[]> = { confirm: [0], back: [1] }

export class Input {
  readonly move = { x: 0, y: 0 }
  method: InputMethod = 'keyboard'
  private keys = new Set<string>()
  private pressed = new Set<Action>()
  private padPrev: boolean[] = []
  private padIndex = -1
  private padId = ''
  private listeners: Array<() => void> = []

  constructor() {
    const on = (target: Window, type: string, listener: EventListener) => {
      target.addEventListener(type, listener)
      this.listeners.push(() => target.removeEventListener(type, listener))
    }
    on(window, 'keydown', ((event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null
      // Let text fields keep arrows, spaces, Enter and Escape for normal editing.
      if (target && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))) return
      // Suppress the native button activation so a key press produces exactly one action.
      if (event.code.startsWith('Arrow') || [...KEY_ACTIONS.confirm, ...KEY_ACTIONS.back].includes(event.code)) event.preventDefault()
      if (event.repeat) return
      this.keys.add(event.code)
      this.method = 'keyboard'
      for (const [action, codes] of Object.entries(KEY_ACTIONS) as [Action, string[]][]) {
        if (codes.includes(event.code)) this.pressed.add(action)
      }
    }) as EventListener)
    on(window, 'keyup', ((event: KeyboardEvent) => { this.keys.delete(event.code) }) as EventListener)
    on(window, 'blur', (() => { this.keys.clear(); this.move.x = 0; this.move.y = 0 }) as EventListener)
    on(window, 'pointerdown', ((event: PointerEvent) => {
      if (event.pointerType === 'touch') this.method = 'touch'
    }) as EventListener)
    on(window, 'gamepaddisconnected', ((event: GamepadEvent) => {
      if (event.gamepad.index === this.padIndex) this.resetPad()
    }) as EventListener)
  }

  update(): void {
    const active = navigator.getGamepads?.().find(pad => pad?.connected) ?? null
    let x = (this.keys.has('ArrowRight') ? 1 : 0) - (this.keys.has('ArrowLeft') ? 1 : 0)
    let y = (this.keys.has('ArrowUp') ? 1 : 0) - (this.keys.has('ArrowDown') ? 1 : 0)
    if (active) {
      if (active.index !== this.padIndex || active.id !== this.padId) this.padPrev = []
      this.padIndex = active.index
      this.padId = active.id
      const dead = (value: number) => Math.abs(value) < 0.18 ? 0 : value
      const axisX = dead(active.axes[0] ?? 0)
      const axisY = dead(active.axes[1] ?? 0)
      const dpadX = Number(Boolean(active.buttons[15]?.pressed)) - Number(Boolean(active.buttons[14]?.pressed))
      const dpadY = Number(Boolean(active.buttons[12]?.pressed)) - Number(Boolean(active.buttons[13]?.pressed))
      if (axisX || axisY || dpadX || dpadY || active.buttons.some(button => button.pressed)) this.method = 'gamepad'
      if (axisX || axisY || dpadX || dpadY) {
        x = dpadX || axisX
        y = dpadY || -axisY
      }
      for (const [action, buttons] of Object.entries(PAD_ACTIONS) as [Action, number[]][]) {
        if (buttons.some(index => active.buttons[index]?.pressed && !this.padPrev[index])) this.pressed.add(action)
      }
      this.padPrev = active.buttons.map(button => button.pressed)
    } else this.resetPad()
    const length = Math.hypot(x, y)
    this.move.x = length > 1 ? x / length : x
    this.move.y = length > 1 ? y / length : y
  }

  consume(action: Action): boolean {
    return this.pressed.delete(action)
  }

  endFrame(): void {
    this.pressed.clear()
  }

  dispose(): void {
    for (const remove of this.listeners) remove()
    this.listeners = []
  }

  private resetPad(): void {
    this.padPrev = []
    this.padIndex = -1
    this.padId = ''
  }
}
