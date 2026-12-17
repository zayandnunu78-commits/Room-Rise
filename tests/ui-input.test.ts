import { afterEach, describe, expect, it, vi } from 'vitest'
import { Ui } from '../src/ui/ui'

describe('boot and Step 2 menu interface', () => {
  it('renders the boot screen, the split menu, and all account panels', () => {
    const ui = Object.create(Ui.prototype) as Ui
    const template = (ui as unknown as { template(): string }).template()
    expect(template).toContain('data-screen="boot"')
    expect(template).toContain('data-screen="menu"')
    expect(template).toContain('/images/room-rise-logo.png')
    expect(template).toContain('role="progressbar"')
    expect(template).toContain('data-avatar-stage')
    expect(template).toContain('data-card="main"')
    expect(template).toContain('data-card="switch"')
    expect(template).toContain('data-card="create"')
    expect(template).toContain('data-action="play"')
    expect(template).toContain('data-action="switch"')
    expect(template).toContain('data-action="add"')
    expect(template).toContain('data-action="random"')
    expect(template).toContain('data-action="pin-toggle"')
    expect(template).toContain('data-tier-option="junior"')
    expect(template).toContain('data-tier-option="youth"')
    expect(template).toContain('data-tier-option="standard"')
    expect(template).toContain('data-action="save"')
    expect(template).toContain('data-action="mute"')
    expect(template).toContain('data-modal="lobby"')
    expect(template).toContain('data-modal="pin"')
    expect(template).toContain('data-action="replay"')
    expect(template).toContain('startup.copyright')
    expect(template).not.toContain('data-screen="hud"')
    expect(template).not.toContain('data-screen="settings"')
    expect(template).not.toContain('__game')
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

  it('replays the boot only from the menu and hides the menu first', () => {
    vi.useFakeTimers()
    const onReplay = vi.fn()
    const boot = { classList: { add: vi.fn(), remove: vi.fn() }, setAttribute: vi.fn(), removeAttribute: vi.fn() }
    const menu = { classList: { add: vi.fn(), remove: vi.fn() }, setAttribute: vi.fn(), removeAttribute: vi.fn() }
    const root = {
      querySelector: (selector: string) => selector === '[data-screen="boot"]' ? boot : menu,
      dataset: {} as Record<string, string>,
    }
    const menuView = { leave: vi.fn() }
    const ui = Object.assign(Object.create(Ui.prototype), {
      root, screen: 'menu', busy: false, onReplay, menu: menuView,
      stopMusic: vi.fn(), setProgress: vi.fn(), bootHideTimer: 0,
    }) as Ui
    vi.stubGlobal('window', { clearTimeout: vi.fn(), setTimeout: vi.fn(), removeEventListener: vi.fn(), addEventListener: vi.fn() })
    ui.replay()
    expect(menuView.leave).toHaveBeenCalledOnce()
    expect(ui.screen).toBe('boot')
    expect(onReplay).toHaveBeenCalledOnce()
    expect(menu.classList.remove).toHaveBeenCalledWith('is-active')
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})
