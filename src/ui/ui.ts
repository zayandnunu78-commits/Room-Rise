import type { Audio } from '../engine/audio'
import type { I18n } from '../engine/i18n'
import type { ProfileStore } from '../engine/accounts'
import type { SaveStore } from '../engine/save'
import { MenuView } from './menu'

export type BootStatusKey = 'boot.step.dom' | 'boot.step.fonts' | 'boot.step.artwork' | 'boot.step.pattern' | 'boot.step.audio' | 'boot.step.track' | 'boot.step.renderer' | 'boot.step.shaders' | 'boot.step.complete'

const MENU_THEME = '/audio/menu-theme.mp3'

type UiOptions = {
  save: SaveStore
  profiles: ProfileStore
  audio?: Audio
  onReplay: () => void
}

export class Ui {
  screen: 'boot' | 'menu' = 'boot'
  readonly menu: MenuView
  private readonly root: HTMLElement
  private readonly audio?: Audio
  private readonly save: SaveStore
  private readonly onReplay: () => void
  private busy = false
  private musicStarted = false
  private bootHideTimer = 0
  private unlockCleanup?: () => void

  constructor(private readonly i18n: I18n, options: UiOptions) {
    this.root = document.getElementById('ui')!
    this.audio = options.audio
    this.save = options.save
    this.onReplay = options.onReplay
    this.root.innerHTML = this.template()

    const logo = this.root.querySelector<HTMLImageElement>('.boot-logo')!
    logo.addEventListener('error', () => {
      if (logo.dataset.fallbackApplied) return
      logo.dataset.fallbackApplied = 'true'
      logo.src = '/images/room-rise-logo-fallback.svg'
    })
    const menuLogo = this.root.querySelector<HTMLImageElement>('.menu-logo')
    menuLogo?.addEventListener('error', () => {
      if (menuLogo.dataset.fallbackApplied) return
      menuLogo.dataset.fallbackApplied = 'true'
      menuLogo.src = '/images/room-rise-logo-fallback.svg'
    })

    this.menu = new MenuView(this.i18n, this.root.querySelector<HTMLElement>('[data-screen="menu"]')!, {
      save: options.save,
      profiles: options.profiles,
      audio: options.audio,
      onReplay: () => this.replay(),
    })
    this.i18n.onChange(() => this.translate())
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

  /** Fade the boot shell into the account/menu screen at the exact 100% milestone. */
  complete(): void {
    if (this.screen === 'menu') return
    this.screen = 'menu'
    const boot = this.root.querySelector<HTMLElement>('[data-screen="boot"]')!
    const menu = this.root.querySelector<HTMLElement>('[data-screen="menu"]')!
    menu.classList.add('is-active')
    menu.setAttribute('aria-hidden', 'false')
    menu.removeAttribute('inert')
    boot.setAttribute('aria-hidden', 'true')
    boot.setAttribute('inert', '')
    this.root.dataset.activeScreen = 'menu'
    this.menu.enter()
    this.startMusic()
    window.clearTimeout(this.bootHideTimer)
    this.bootHideTimer = window.setTimeout(() => boot.classList.remove('is-active'), 560)
  }

  replay(): void {
    if (this.screen !== 'menu' || this.busy) return
    this.busy = true
    this.stopMusic()
    this.menu.leave()
    this.screen = 'boot'
    const boot = this.root.querySelector<HTMLElement>('[data-screen="boot"]')!
    const menu = this.root.querySelector<HTMLElement>('[data-screen="menu"]')!
    window.clearTimeout(this.bootHideTimer)
    boot.classList.add('is-active')
    boot.setAttribute('aria-hidden', 'false')
    boot.removeAttribute('inert')
    menu.classList.remove('is-active')
    menu.setAttribute('aria-hidden', 'true')
    menu.setAttribute('inert', '')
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

  update(input: Parameters<MenuView['update']>[1], dt: number): void {
    if (this.screen === 'menu') this.menu.update(dt, input)
  }

  private startMusic(): void {
    const audio = this.audio
    if (!audio || this.musicStarted) return
    this.musicStarted = true
    audio.setVolumes(this.save.data.musicVolume, this.save.data.sfxVolume, this.save.data.muted)
    const play = () => { void audio.playMusic(MENU_THEME).catch(() => { /* No track bundled yet; the mute control still works. */ }) }
    if (audio.ctx.state === 'running') {
      play()
      return
    }
    // Browsers only allow audio after a gesture. The first tap or key press starts the loop.
    const unlock = () => {
      audio.unlock()
      window.setTimeout(play, 80)
      this.unlockCleanup?.()
    }
    this.unlockCleanup = () => {
      window.removeEventListener('pointerdown', unlock)
      window.removeEventListener('keydown', unlock)
      this.unlockCleanup = undefined
    }
    window.addEventListener('pointerdown', unlock, { once: true })
    window.addEventListener('keydown', unlock, { once: true })
  }

  private stopMusic(): void {
    this.unlockCleanup?.()
    this.audio?.stopMusic()
    this.musicStarted = false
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
<section class="screen screen-menu" data-screen="menu" aria-labelledby="menu-title" aria-hidden="true" inert>
  <div class="boot-wallpaper" aria-hidden="true"></div><div class="boot-vignette" aria-hidden="true"></div>
  <button class="mute-toggle" type="button" data-action="mute" data-focusable aria-pressed="false">
    <svg class="mute-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9v6h4l5 4V5L8 9H4z"/><path class="mute-wave" d="M16.5 8.6a5 5 0 0 1 0 6.8"/><path class="mute-slash" d="M16.4 9l5.2 6M21.6 9l-5.2 6"/></svg>
    <span data-mute-label>Mute</span>
  </button>
  <h1 id="menu-title" class="visually-hidden" data-i18n="menu.title"></h1>
  <div class="menu-layout">
    <div class="avatar-stage" data-avatar-stage>
      <div class="avatar-glow" aria-hidden="true"></div>
      <div class="avatar-platform" aria-hidden="true"></div>
      <span class="avatar-chip" data-avatar-chip></span>
      <p class="avatar-caption" data-i18n="menu.avatarLabel"></p>
    </div>
    <div class="card-deck">
      <article class="account-card card-main" data-card="main" aria-labelledby="main-card-title">
        <img class="menu-logo" src="/images/room-rise-logo.png" alt="Room Rise" decoding="async">
        <h2 id="main-card-title" class="visually-hidden" data-i18n="menu.title"></h2>
        <p class="card-eyebrow" data-i18n="menu.welcome"></p>
        <div class="profile-row"><span class="profile-name" data-profile-name></span><span class="tier-pill" data-tier-pill data-tier="none"></span></div>
        <p class="profile-tier" data-profile-tier></p>
        <button class="play-button" type="button" data-action="play" data-focusable data-autofocus><span class="play-glyph" aria-hidden="true">▶</span><span data-play-label></span></button>
        <button class="secondary-button" type="button" data-action="switch" data-focusable><span class="secondary-icon" aria-hidden="true">⇄</span><span data-i18n="menu.switchAccount"></span></button>
        <p class="local-note" data-i18n="menu.localOnly"></p>
      </article>

      <article class="account-card card-switch is-right" data-card="switch" aria-labelledby="switch-card-title" aria-hidden="true" inert>
        <header class="card-header">
          <button class="icon-button" type="button" data-action="back" data-focusable data-i18n-aria="menu.back" aria-label="Back">←</button>
          <h2 id="switch-card-title" data-i18n="switch.title"></h2>
          <button class="icon-button add-button" type="button" data-action="add" data-focusable data-i18n-aria="switch.addAria" aria-label="Add account">+</button>
        </header>
        <p class="card-subtitle" data-i18n="switch.subtitle"></p>
        <div class="tile-list" data-tile-list></div>
        <p class="tile-empty" data-tile-empty data-i18n="switch.empty"></p>
        <p class="local-note" data-i18n="switch.hint"></p>
      </article>

      <article class="account-card card-create is-right" data-card="create" aria-labelledby="create-card-title" aria-hidden="true" inert>
        <header class="card-header">
          <button class="icon-button" type="button" data-action="back" data-focusable data-i18n-aria="menu.back" aria-label="Back">←</button>
          <h2 id="create-card-title" data-i18n="create.title"></h2>
          <span class="header-spacer" aria-hidden="true"></span>
        </header>
        <form class="create-form" data-create-form novalidate>
          <div class="field">
            <label class="field-label" for="create-username" data-i18n="create.usernameLabel"></label>
            <div class="username-row">
              <span class="at" aria-hidden="true">@</span>
              <input id="create-username" data-input="username" type="text" maxlength="16" autocomplete="off" autocapitalize="off" spellcheck="false" data-i18n-placeholder="create.usernamePlaceholder" data-i18n-aria="create.usernameLabel">
              <button class="dice-button" type="button" data-action="random" data-focusable data-autofocus data-i18n-aria="create.random" aria-label="Random name">
                <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="3.5" width="17" height="17" rx="4"/><circle cx="8.5" cy="8.5" r="1.3"/><circle cx="15.5" cy="15.5" r="1.3"/><circle cx="12" cy="12" r="1.3"/></svg>
              </button>
            </div>
            <small class="field-hint" data-i18n="create.usernameHint"></small>
          </div>
          <div class="pin-toggle-row">
            <button class="switch-toggle" type="button" role="switch" aria-checked="false" data-action="pin-toggle" data-focusable><span class="switch-knob"></span></button>
            <span data-i18n="create.pinToggle"></span>
          </div>
          <div class="field pin-field" data-pin-field hidden>
            <label class="field-label" for="create-pin" data-i18n="create.pinLabel"></label>
            <input id="create-pin" class="pin-input" data-input="pin" type="password" inputmode="numeric" maxlength="4" autocomplete="off" data-i18n-placeholder="create.pinPlaceholder">
          </div>
          <fieldset class="tier-fieldset" role="radiogroup" aria-labelledby="create-age-label">
            <legend id="create-age-label" class="field-label" data-i18n="create.ageLabel"></legend>
            <button class="tier-option" type="button" role="radio" aria-checked="false" data-action="tier" data-tier-option="junior" data-focusable>
              <span class="tier-dot" aria-hidden="true"></span>
              <span class="tier-copy"><strong data-i18n="create.age.junior"></strong><small data-i18n="create.age.junior.desc"></small></span>
            </button>
            <button class="tier-option" type="button" role="radio" aria-checked="false" data-action="tier" data-tier-option="youth" data-focusable>
              <span class="tier-dot" aria-hidden="true"></span>
              <span class="tier-copy"><strong data-i18n="create.age.youth"></strong><small data-i18n="create.age.youth.desc"></small></span>
            </button>
            <button class="tier-option" type="button" role="radio" aria-checked="false" data-action="tier" data-tier-option="standard" data-focusable>
              <span class="tier-dot" aria-hidden="true"></span>
              <span class="tier-copy"><strong data-i18n="create.age.standard"></strong><small data-i18n="create.age.standard.desc"></small></span>
            </button>
          </fieldset>
          <p class="form-error" data-form-error role="alert" aria-live="polite" hidden></p>
          <button class="play-button save-button" type="submit" data-action="save" data-focusable><span data-save-label></span></button>
          <p class="local-note" data-i18n="create.note"></p>
        </form>
      </article>
    </div>
  </div>
  <footer class="menu-footer">
    <small class="menu-copyright" data-i18n="startup.copyright"></small>
    <button class="replay-link" type="button" data-action="replay" data-focusable data-i18n="boot.replay"></button>
  </footer>

  <div class="modal-layer" data-modal-layer aria-hidden="true">
    <div class="modal-backdrop" data-modal-backdrop></div>
    <div class="modal-dialog" data-modal="lobby" role="dialog" aria-modal="true" aria-labelledby="lobby-title" hidden>
      <p class="modal-kicker" data-i18n="modal.lobbyKicker"></p>
      <h2 id="lobby-title" data-i18n="modal.lobbyTitle"></h2>
      <p class="modal-body" data-i18n="modal.lobbyBody"></p>
      <p class="modal-note" data-i18n="modal.lobbyNote"></p>
      <button class="play-button modal-close" type="button" data-action="close-modal" data-focusable data-autofocus data-i18n="modal.close"></button>
    </div>
    <div class="modal-dialog" data-modal="pin" role="dialog" aria-modal="true" aria-labelledby="pin-title" hidden>
      <p class="modal-kicker" data-i18n="switch.pinKicker"></p>
      <h2 id="pin-title" data-i18n="switch.pinTitle"></h2>
      <p class="modal-body" data-i18n="switch.pinBody"></p>
      <p class="pin-profile" data-pin-name></p>
      <input class="pin-entry" data-input="pin-entry" type="password" inputmode="numeric" maxlength="4" autocomplete="off" data-i18n-aria="switch.pinLabel" aria-label="PIN">
      <p class="form-error" data-pin-error role="alert" hidden></p>
      <div class="modal-actions">
        <button class="secondary-button" type="button" data-action="close-modal" data-focusable data-i18n="switch.pinCancel"></button>
        <button class="play-button" type="button" data-action="pin-submit" data-focusable data-autofocus data-i18n="switch.pinSubmit"></button>
      </div>
    </div>
  </div>
</section>`
  }
}
