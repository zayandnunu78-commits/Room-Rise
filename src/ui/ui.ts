import type { I18n } from '../engine/i18n'

export type BootStatusKey = 'boot.step.dom' | 'boot.step.fonts' | 'boot.step.artwork' | 'boot.step.pattern' | 'boot.step.audio' | 'boot.step.track' | 'boot.step.renderer' | 'boot.step.shaders' | 'boot.step.complete'

export class Ui {
  screen: 'boot' | 'complete' = 'boot'
  private readonly root: HTMLElement
  private busy = false

  constructor(private readonly i18n: I18n, private readonly onReplay: () => void) {
    this.root = document.getElementById('ui')!
    this.root.innerHTML = this.template()
    this.root.addEventListener('click', event => {
      if ((event.target as HTMLElement).closest('[data-action="replay"]')) this.replay()
    })
    this.i18n.onChange(() => this.translate())
    const logo = this.root.querySelector<HTMLImageElement>('.boot-logo')!
    logo.addEventListener('error', () => {
      if (logo.dataset.fallbackApplied) return
      logo.dataset.fallbackApplied = 'true'
      logo.src = '/images/room-rise-logo-fallback.svg'
    })
    this.translate()
  }

  setProgress(percent: number, statusKey: BootStatusKey): void {
    const value = Math.max(0, Math.min(100, percent))
    const bar = this.root.querySelector<HTMLElement>('[role="progressbar"]')!
    bar.setAttribute('aria-valuenow', String(value))
    bar.style.setProperty('--progress', `${value}%`)
    this.root.querySelector<HTMLElement>('.boot-percent')!.textContent = `${Number.isInteger(value) ? value : value.toFixed(1)}%`
    this.root.querySelector<HTMLElement>('.boot-status')!.textContent = this.i18n.t(statusKey)
  }

  complete(): void {
    this.screen = 'complete'
    const boot = this.root.querySelector<HTMLElement>('[data-screen="boot"]')!
    const complete = this.root.querySelector<HTMLElement>('[data-screen="complete"]')!
    boot.classList.remove('is-active')
    complete.classList.add('is-active')
    complete.setAttribute('aria-hidden', 'false')
    boot.setAttribute('aria-hidden', 'true')
    this.root.dataset.activeScreen = 'complete'
    this.root.querySelector<HTMLButtonElement>('[data-action="replay"]')?.focus({ preventScroll: true })
  }

  replay(): void {
    if (this.screen !== 'complete' || this.busy) return
    this.busy = true
    this.screen = 'boot'
    this.root.querySelector('[data-screen="complete"]')?.classList.remove('is-active')
    this.root.querySelector('[data-screen="boot"]')?.classList.add('is-active')
    this.root.dataset.activeScreen = 'boot'
    this.setProgress(0, 'boot.step.dom')
    this.onReplay()
  }

  replayFinished(): void { this.busy = false }

  bootFailed(message: string): void {
    const status = this.root.querySelector<HTMLElement>('.boot-status')
    if (status) status.textContent = `${this.i18n.t('boot.error')} ${message}`
    this.root.querySelector('.boot-progress-track')?.classList.add('has-error')
  }

  private translate(): void {
    for (const element of this.root.querySelectorAll<HTMLElement>('[data-i18n]')) {
      element.textContent = this.i18n.t(element.dataset.i18n!)
    }
    document.title = this.i18n.t('game.title')
  }

  private template(): string {
    return /* html */ `
<section class="screen screen-boot is-active" data-screen="boot" aria-labelledby="boot-title">
  <div class="boot-wallpaper" aria-hidden="true"></div><div class="boot-vignette" aria-hidden="true"></div>
  <main class="boot-layout">
    <img class="boot-logo" src="/images/room-rise-logo.png" alt="Room Rise" fetchpriority="high" decoding="async">
    <h1 id="boot-title" class="visually-hidden" data-i18n="boot.title"></h1>
    <div class="boot-progress-wrap">
      <div class="boot-progress-track" role="progressbar" aria-label="Device initialization" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0"><span class="boot-progress-fill"></span></div>
      <div class="boot-progress-readout"><span class="boot-status" role="status" aria-live="polite"></span><strong class="boot-percent">0%</strong></div>
    </div>
    <small class="boot-copyright" data-i18n="startup.copyright"></small>
  </main>
</section>
<section class="screen screen-complete" data-screen="complete" aria-labelledby="complete-title" aria-hidden="true">
  <div class="boot-wallpaper" aria-hidden="true"></div><div class="boot-vignette" aria-hidden="true"></div>
  <main class="complete-card">
    <img class="complete-icon" src="/images/room-rise-icon.png" alt="" decoding="async">
    <p class="complete-kicker" data-i18n="boot.step.complete"></p>
    <h1 id="complete-title" data-i18n="boot.complete.title"></h1>
    <p class="complete-progress">100%</p>
    <button class="replay-button" type="button" data-action="replay" data-i18n="boot.replay"></button>
  </main>
</section>`
  }
}
