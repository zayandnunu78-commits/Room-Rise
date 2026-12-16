import { describe, expect, it, vi } from 'vitest'
import { Ui } from '../src/ui/ui'

describe('Step 1 boot interface', () => {
  it('contains only the boot screen and the Step 2 completion placeholder', () => {
    const ui = Object.create(Ui.prototype) as Ui
    const template = (ui as unknown as { template(): string }).template()
    expect(template).toContain('data-screen="boot"')
    expect(template).toContain('data-screen="complete"')
    expect(template).toContain('/images/room-rise-logo.png')
    expect(template).toContain('/images/room-rise-icon.png')
    expect(template).toContain('role="progressbar"')
    expect(template).toContain('data-action="replay"')
    expect(template).not.toContain('data-screen="age-gate"')
    expect(template).not.toContain('data-screen="title"')
    expect(template).not.toContain('data-screen="settings"')
    expect(template).not.toContain('data-screen="hud"')
  })

  it('reports the exact progress milestone to the bar, accessible value, and live label', () => {
    const attrs: Record<string, string> = {}
    const css: Record<string, string> = {}
    const bar = { setAttribute: (key: string, value: string) => { attrs[key] = value }, style: { setProperty: (key: string, value: string) => { css[key] = value } } }
    const percent = { textContent: '' }
    const status = { textContent: '' }
    const root = { querySelector: (selector: string) => selector === '[role="progressbar"]' ? bar : selector === '.boot-percent' ? percent : status }
    const ui = Object.assign(Object.create(Ui.prototype), { root, i18n: { t: (key: string) => key } }) as Ui
    ui.setProgress(67.5, 'boot.step.audio')
    expect(percent.textContent).toBe('67.5%')
    expect(attrs['aria-valuenow']).toBe('67.5')
    expect(css['--progress']).toBe('67.5%')
    expect(status.textContent).toBe('boot.step.audio')
  })

  it('starts a replay only from the completed state', () => {
    const onReplay = vi.fn()
    const button = { classList: { add: vi.fn(), remove: vi.fn() }, setAttribute: vi.fn() }
    const root = { querySelector: (selector: string) => selector === '[data-screen="complete"]' ? button : button, dataset: {} }
    const ui = Object.assign(Object.create(Ui.prototype), { root, screen: 'complete', busy: false, onReplay, i18n: { t: (key: string) => key } }) as Ui
    vi.spyOn(ui, 'setProgress').mockImplementation(() => undefined)
    ui.replay()
    expect(onReplay).toHaveBeenCalledOnce()
    expect(ui.screen).toBe('boot')
  })
})
