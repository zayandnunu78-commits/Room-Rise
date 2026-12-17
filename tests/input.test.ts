import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Input } from '../src/engine/input'

let listeners: Map<string, Set<(event: any) => void>>
let pads: Array<Gamepad | null>
let input: Input
function pad(index = 0): Gamepad {
  return { index, id: `pad-${index}`, connected: true, mapping: 'standard', axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 })) } as unknown as Gamepad
}
function button(p: Gamepad, index: number, down: boolean): void {
  (p.buttons as GamepadButton[])[index] = { pressed: down, touched: down, value: down ? 1 : 0 }
}
function emit(type: string, event: any = {}): void {
  for (const listener of listeners.get(type) ?? []) listener(event)
}
function key(type: string, code: string): void {
  emit(type, { code, repeat: false, preventDefault: vi.fn() })
}

beforeEach(() => {
  listeners = new Map()
  pads = [pad()]
  vi.stubGlobal('window', {
    addEventListener(type: string, listener: (event: any) => void) {
      if (!listeners.has(type)) listeners.set(type, new Set())
      listeners.get(type)!.add(listener)
    },
    removeEventListener(type: string, listener: (event: any) => void) { listeners.get(type)?.delete(listener) },
  })
  vi.stubGlobal('navigator', { getGamepads: () => pads })
  input = new Input()
})
afterEach(() => { input.dispose(); vi.restoreAllMocks(); vi.unstubAllGlobals() })

describe('menu input', () => {
  it('maps the Xbox D-pad and left stick to normalized menu navigation', () => {
    button(pads[0]!, 13, true)
    button(pads[0]!, 15, true)
    input.update()
    expect(input.method).toBe('gamepad')
    expect(input.move.x).toBeCloseTo(Math.SQRT1_2)
    expect(input.move.y).toBeCloseTo(-Math.SQRT1_2)

    button(pads[0]!, 13, false)
    button(pads[0]!, 15, false)
    ;(pads[0]!.axes as number[])[0] = 0.4
    ;(pads[0]!.axes as number[])[1] = -0.6
    input.update()
    expect(input.move).toEqual({ x: 0.4, y: 0.6 })
  })

  it('buffers one keyboard confirm/back press and clears it at frame end', () => {
    key('keydown', 'Enter')
    key('keyup', 'Enter')
    input.update()
    expect(input.consume('confirm')).toBe(true)
    expect(input.consume('confirm')).toBe(false)
    input.endFrame()
    key('keydown', 'Escape')
    input.update()
    expect(input.consume('back')).toBe(true)
    input.endFrame()
    expect(input.consume('back')).toBe(false)
  })

  it('maps Xbox A and B as edge-triggered confirm and back actions', () => {
    const controller = pads[0]!
    button(controller, 0, true)
    input.update()
    expect(input.consume('confirm')).toBe(true)
    input.update()
    expect(input.consume('confirm')).toBe(false)
    button(controller, 0, false)
    input.update()
    button(controller, 1, true)
    input.update()
    expect(input.consume('back')).toBe(true)
  })

  it('detects touch navigation and releases controller directions after disconnect', () => {
    emit('pointerdown', { pointerType: 'touch' })
    expect(input.method).toBe('touch')
    ;(pads[0]!.axes as number[])[1] = 1
    input.update()
    expect(input.move.y).toBe(-1)
    const disconnected = pads[0]!
    emit('gamepaddisconnected', { gamepad: disconnected })
    pads = []
    input.update()
    expect(input.move).toEqual({ x: 0, y: 0 })
    expect(input.consume('confirm')).toBe(false)
  })

  it('leaves arrows, Space, and Enter to focused text fields', () => {
    const field = { tagName: 'INPUT', isContentEditable: false }
    for (const code of ['ArrowDown', 'Space', 'Enter']) emit('keydown', { code, repeat: false, target: field, preventDefault: vi.fn() })
    input.update()
    expect(input.move).toEqual({ x: 0, y: 0 })
    expect(input.consume('confirm')).toBe(false)
    expect(input.consume('back')).toBe(false)
  })

  it('does not expose old gameplay look, movement-action, or touch-control APIs', () => {
    expect(input).not.toHaveProperty('takeLook')
    expect(input).not.toHaveProperty('held')
    expect(input).not.toHaveProperty('setTouchMove')
    expect(input).not.toHaveProperty('addTouchLook')
  })
})
