import { describe, expect, it, vi } from 'vitest'
import { Ui } from '../src/ui/ui'

describe('Room Rise boot and menu interface', () => {
  it('transitions from the real-progress boot screen into the local account menu', () => {
    const ui = Object.create(Ui.prototype) as Ui
    const template = (ui as unknown as { template(): string }).template()
    expect(template).toContain('data-screen="boot"')
    expect(template).toContain('data-screen="menu"')
    expect(template).toContain('/images/room-rise-logo.png')
    expect(template).toContain('role="progressbar"')
    expect(template).toContain('data-panel="switch"')
    expect(template).toContain('data-panel="create"')
    expect(template).toContain('data-action="mute"')
    expect(template).toContain('data-action="save-profile"')
    expect(template).toContain('data-action="play"')
    expect(template).toContain('data-screen="social-hub"')
    expect(template).toContain('data-role="hub-canvas"')
    expect(template).toContain('data-action="hub-online"')
    expect(template).toContain('data-action="hub-exit"')
    expect(template).toContain('data-action="hub-watch"')
    expect(template).toContain('data-hub-panel="watch"')
    expect(template).toContain('data-hub-panel="locker"')
    expect(template).toContain('data-action="upload-avatar"')
    expect(template).toContain('data-action="reset-avatar"')
    expect(template).toContain('data-hub-panel="doors"')
    expect(template).toContain('data-action="hub-door-select"')
    expect(template).toContain('data-action="hub-door-enter"')
    expect(template).toContain('door.court.title')
    expect(template).toContain('door.openMic.title')
    expect(template).toContain('data-i18n="menu.lobbyTitle"')
    expect(template).not.toContain('data-screen="complete"')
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

  it('replays the actual boot after Step 2 is active', () => {
    const onReplay = vi.fn()
    const button = { classList: { add: vi.fn(), remove: vi.fn() }, setAttribute: vi.fn() }
    const root = { querySelector: () => button, dataset: {} }
    const ui = Object.assign(Object.create(Ui.prototype), { root, screen: 'menu', onReplay }) as Ui
    vi.spyOn(ui, 'setProgress').mockImplementation(() => undefined)
    ui.replay()
    expect(onReplay).toHaveBeenCalledOnce()
    expect(ui.screen).toBe('boot')
  })
})
