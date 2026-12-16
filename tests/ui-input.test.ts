import { afterEach, describe, expect, it, vi } from 'vitest'
import { SPLASH_SKIP_AFTER_MS, Ui } from '../src/ui/ui'

afterEach(() => vi.unstubAllGlobals())
describe('menu confirmation', () => {
  it('confirms the new focus when direction and confirm arrive together', () => {
    const previous = { click: vi.fn() }
    const next = { click: vi.fn() }
    const document = { activeElement: previous }
    vi.stubGlobal('document', document)
    const ui = Object.assign(Object.create(Ui.prototype), {
      screen: 'settings', lastMethod: 'gamepad', navRepeat: 0,
      input: { method: 'gamepad', move: { x: 0, y: -1 }, consume: (action: string) => action === 'confirm' },
      moveFocus: () => { document.activeElement = next },
    }) as Ui
    ui.frame(1 / 60)
    expect(previous.click).not.toHaveBeenCalled()
    expect(next.click).toHaveBeenCalledOnce()
  })
})

describe('touch action controls', () => {
  it('renders one button for each mobile gameplay action', () => {
    const ui = Object.create(Ui.prototype) as Ui
    const template = (ui as unknown as { template(): string }).template()
    const actions = [...template.matchAll(/data-touch="([^"]+)"/g)].map(([, action]) => action)
    expect(actions).toEqual(['dash', 'jump', 'grab', 'throw', 'turnMode'])
  })
})

describe('startup splash', () => {
  it('renders the exact cross-platform badge and offline age notice', () => {
    const ui = Object.create(Ui.prototype) as Ui
    const template = (ui as unknown as { template(): string }).template()
    expect(template).toContain('data-i18n="startup.badge"')
    expect(template).toContain('data-screen="splash"')
    expect(template).toContain('data-screen="age-gate"')
    expect(template).toContain('data-action="continue-offline"')
  })

  it('waits 1.5 seconds before accepting gamepad A and only skips once', () => {
    let now = 1000
    vi.stubGlobal('performance', { now: () => now })
    const skip = vi.fn()
    const ui = Object.assign(Object.create(Ui.prototype), {
      screen: 'splash',
      lastMethod: 'gamepad',
      splashStartedAt: now,
      splashSkipRequested: false,
      audio: { unlock: vi.fn() },
      actions: { skipSplash: skip },
      input: { method: 'gamepad', move: { x: 0, y: 0 }, consume: (action: string) => action === 'confirm' },
    }) as Ui

    now += SPLASH_SKIP_AFTER_MS - 1
    ui.frame(1 / 60)
    expect(skip).not.toHaveBeenCalled()
    now += 1
    ui.frame(1 / 60)
    ui.frame(1 / 60)
    expect(skip).toHaveBeenCalledOnce()
  })

  it('accepts a touch tap after the skip prompt delay', () => {
    vi.stubGlobal('performance', { now: () => SPLASH_SKIP_AFTER_MS })
    const skip = vi.fn()
    const ui = Object.assign(Object.create(Ui.prototype), {
      screen: 'splash', splashStartedAt: 0, splashSkipRequested: false,
      audio: { unlock: vi.fn() }, actions: { skipSplash: skip },
    }) as Ui
    const event = { target: { closest: () => ({}) } }
    ;(ui as unknown as { onPointerDown(e: PointerEvent): void }).onPointerDown(event as unknown as PointerEvent)
    expect(skip).toHaveBeenCalledOnce()
  })

  it('routes Continue Offline to the existing title screen action', () => {
    const continueOffline = vi.fn()
    const target = { dataset: { action: 'continue-offline' }, matches: () => false }
    const ui = Object.assign(Object.create(Ui.prototype), {
      screen: 'age-gate', audio: { unlock: vi.fn() }, actions: { continueOffline },
    }) as Ui
    const event = { target: { closest: () => target } }
    ;(ui as unknown as { onClick(e: MouseEvent): void }).onClick(event as unknown as MouseEvent)
    expect(continueOffline).toHaveBeenCalledOnce()
  })
})
