import type { Audio, UiSound } from '../engine/audio'
import type { I18n } from '../engine/i18n'
import type { SaveStore } from '../engine/save'
import {
  checkUsername,
  randomUsername,
  type AgeTier,
  type Profile,
  type ProfileIssue,
  type ProfileStore,
} from '../engine/accounts'
import { AvatarStage } from '../engine/avatar'
import { pickNext } from './focus'

export type CardName = 'main' | 'switch' | 'create'
type ModalName = 'lobby' | 'pin'

const CARD_ORDER: Record<CardName, number> = { main: 0, switch: 1, create: 2 }
const TIER_DESCRIPTION: Record<AgeTier, string> = {
  junior: 'menu.tier.junior.desc',
  youth: 'menu.tier.youth.desc',
  standard: 'menu.tier.standard.desc',
}
const ISSUE_MESSAGE: Record<ProfileIssue, string> = {
  empty: 'create.error.empty',
  length: 'create.error.length',
  charset: 'create.error.charset',
  profanity: 'create.error.profanity',
  duplicate: 'create.error.duplicate',
  pin: 'create.error.pin',
  tier: 'create.error.tier',
  limit: 'create.error.limit',
}

function must<T extends HTMLElement>(root: ParentNode, selector: string): T {
  const element = root.querySelector<T>(selector)
  if (!element) throw new Error(`Room Rise menu is missing ${selector}`)
  return element
}

function visible(element: HTMLElement): boolean {
  return !element.hidden && !element.closest('[hidden]') && element.getClientRects().length > 0
}

/** Keyboard/gamepad focus ring over a flat list of controls, using screen-space geometry. */
class FocusRing {
  private items: HTMLElement[] = []
  private index = -1

  get current(): HTMLElement | undefined {
    return this.items[this.index]
  }

  set(items: HTMLElement[], preferred?: HTMLElement | null, focus = true): void {
    this.clear()
    this.items = items.filter(visible)
    const preferredIndex = preferred ? this.items.indexOf(preferred) : -1
    this.index = preferredIndex >= 0 ? preferredIndex : this.items.length ? 0 : -1
    if (focus && this.index >= 0) this.focus(this.index)
  }

  focus(index: number): void {
    const element = this.items[index]
    if (!element) return
    this.clear()
    this.index = index
    element.classList.add('is-focused')
    element.focus({ preventScroll: true })
    const scroller = element.closest<HTMLElement>('.tile-list, .create-form, .account-card')
    if (scroller) {
      const item = element.getBoundingClientRect()
      const view = scroller.getBoundingClientRect()
      if (item.top < view.top) scroller.scrollTop += item.top - view.top - 6
      else if (item.bottom > view.bottom) scroller.scrollTop += item.bottom - view.bottom + 6
    }
  }

  focusAction(action: string): void {
    const index = this.items.findIndex(element => element.dataset.action === action)
    if (index >= 0) this.focus(index)
  }

  move(dx: number, dy: number): boolean {
    if (!this.items.length) return false
    const rects = this.items.map(element => element.getBoundingClientRect())
    const next = pickNext(rects, this.index, dx, dy)
    if (next === this.index) return false
    this.focus(next)
    return true
  }

  sync(element: HTMLElement): void {
    const index = this.items.indexOf(element)
    if (index < 0) return
    this.clear()
    this.index = index
    element.classList.add('is-focused')
  }

  clear(): void {
    for (const element of this.items) element.classList.remove('is-focused')
  }
}

export class MenuView {
  private readonly cards: Record<CardName, HTMLElement>
  private readonly deck: HTMLElement
  private readonly ring = new FocusRing()
  private readonly muteButton: HTMLButtonElement
  private readonly muteLabel: HTMLElement
  private readonly replayButton: HTMLButtonElement
  private readonly name: HTMLElement
  private readonly tierPill: HTMLElement
  private readonly tierDescription: HTMLElement
  private readonly playLabel: HTMLElement
  private readonly tileList: HTMLElement
  private readonly tileEmpty: HTMLElement
  private readonly usernameInput: HTMLInputElement
  private readonly pinInput: HTMLInputElement
  private readonly pinToggle: HTMLButtonElement
  private readonly pinField: HTMLElement
  private readonly form: HTMLFormElement
  private readonly formError: HTMLElement
  private readonly saveButton: HTMLButtonElement
  private readonly saveLabel: HTMLElement
  private readonly modalLayer: HTMLElement
  private readonly lobbyDialog: HTMLElement
  private readonly pinDialog: HTMLElement
  private readonly pinEntry: HTMLInputElement
  private readonly pinError: HTMLElement
  private readonly stage: HTMLElement
  private readonly avatarChip: HTMLElement
  private readonly audio?: Audio

  private card: CardName = 'main'
  private modal: ModalName | null = null
  private avatar?: AvatarStage
  private tier: AgeTier | null = null
  private pinEnabled = false
  private submitting = false
  private pinTarget = ''
  private autoCreate = 0
  private lastMethod: 'keyboard' | 'gamepad' | 'touch' = 'keyboard'
  private navX = 0
  private navY = 0
  private navTimer = 0
  private previousFocus?: HTMLElement

  constructor(
    private readonly i18n: I18n,
    private readonly root: HTMLElement,
    private readonly options: { save: SaveStore; profiles: ProfileStore; audio?: Audio; onReplay: () => void },
  ) {
    this.audio = options.audio
    this.deck = must(root, '.card-deck')
    this.cards = {
      main: must(root, '[data-card="main"]'),
      switch: must(root, '[data-card="switch"]'),
      create: must(root, '[data-card="create"]'),
    }
    this.muteButton = must(root, '[data-action="mute"]')
    this.muteLabel = must(root, '[data-mute-label]')
    this.replayButton = must(root, '[data-action="replay"]')
    this.name = must(root, '[data-profile-name]')
    this.tierPill = must(root, '[data-tier-pill]')
    this.tierDescription = must(root, '[data-profile-tier]')
    this.playLabel = must(root, '[data-play-label]')
    this.tileList = must(root, '[data-tile-list]')
    this.tileEmpty = must(root, '[data-tile-empty]')
    this.usernameInput = must(root, '[data-input="username"]')
    this.pinInput = must(root, '[data-input="pin"]')
    this.pinToggle = must(root, '[data-action="pin-toggle"]')
    this.pinField = must(root, '[data-pin-field]')
    this.form = must(root, '[data-create-form]')
    this.formError = must(root, '[data-form-error]')
    this.saveButton = must(root, '[data-action="save"]')
    this.saveLabel = must(root, '[data-save-label]')
    this.modalLayer = must(root, '[data-modal-layer]')
    this.lobbyDialog = must(root, '[data-modal="lobby"]')
    this.pinDialog = must(root, '[data-modal="pin"]')
    this.pinEntry = must(root, '[data-input="pin-entry"]')
    this.pinError = must(root, '[data-pin-error]')
    this.stage = must(root, '[data-avatar-stage]')
    this.avatarChip = must(root, '[data-avatar-chip]')

    root.addEventListener('click', this.onClick)
    root.addEventListener('focusin', this.onFocusIn)
    root.addEventListener('keydown', this.onKeyDown)
    this.form.addEventListener('submit', this.onSubmit)
    this.usernameInput.addEventListener('input', this.onUsernameInput)
    this.pinInput.addEventListener('input', this.onPinInput)
    this.pinEntry.addEventListener('input', this.onPinEntryInput)
    this.pinEntry.addEventListener('keydown', event => {
      if (event.key === 'Enter') {
        event.preventDefault()
        void this.submitPin()
      }
    })
    window.addEventListener('pointermove', this.onPointerMove, { passive: true })
    this.i18n.onChange(() => this.translate())

    this.showCard('main', false, false)
    this.applyMute()
    this.translate()
  }

  get avatarReady(): boolean { return this.avatar?.ready ?? false }
  get currentCard(): CardName { return this.card }
  get activeModal(): ModalName | null { return this.modal }

  enter(): void {
    this.root.removeAttribute('inert')
    this.root.setAttribute('aria-hidden', 'false')
    if (!this.avatar) {
      this.avatar = new AvatarStage(this.stage, {
        tier: this.options.profiles.active?.tier,
        reducedMotion: this.options.save.data.reducedMotion || Boolean(globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches),
      })
    }
    this.avatar.setActive(true)
    this.renderProfile()
    this.renderTiles()
    this.showCard('main', false, false)
    this.refreshFocus(this.cards.main.querySelector('[data-autofocus]') as HTMLElement | null)
    if (!this.options.profiles.profiles.length) {
      this.autoCreate = window.setTimeout(() => {
        if (this.root.getAttribute('aria-hidden') !== 'true' && this.card === 'main' && !this.options.profiles.profiles.length) this.openCreate(false)
      }, 700)
    }
  }

  leave(): void {
    window.clearTimeout(this.autoCreate)
    this.closeModal(false)
    this.avatar?.setActive(false)
    this.ring.clear()
    this.root.setAttribute('aria-hidden', 'true')
    this.root.setAttribute('inert', '')
  }

  update(dt: number, input: { move: { x: number; y: number }; consume(action: 'confirm' | 'back'): boolean; method: 'keyboard' | 'gamepad' | 'touch' }): void {
    if (this.root.getAttribute('aria-hidden') === 'true') return
    this.lastMethod = input.method
    if (input.method === 'gamepad' || Math.abs(input.move.x) > 0.1 || Math.abs(input.move.y) > 0.1) this.avatar?.setLook(input.move.x, input.move.y)

    const ax = Math.abs(input.move.x)
    const ay = Math.abs(input.move.y)
    let dx = 0
    let dy = 0
    if (Math.max(ax, ay) > 0.55) {
      if (ax >= ay) dx = Math.sign(input.move.x)
      else dy = -Math.sign(input.move.y)
    }
    if (dx || dy) {
      if (dx !== this.navX || dy !== this.navY) {
        this.moveFocus(dx, dy)
        this.navTimer = 0.34
      } else {
        this.navTimer -= dt
        if (this.navTimer <= 0) {
          this.moveFocus(dx, dy)
          this.navTimer = 0.11
        }
      }
    } else {
      this.navTimer = 0
    }
    this.navX = dx
    this.navY = dy

    if (input.consume('back')) this.back()
    if (input.consume('confirm')) this.confirm()
  }

  private moveFocus(dx: number, dy: number): void {
    if (this.ring.move(dx, dy)) this.sound('click')
  }

  private confirm(): void {
    const current = this.ring.current
    if (!current) return
    this.sound('click')
    current.click()
  }

  private back(): void {
    if (this.modal) {
      this.closeModal()
      return
    }
    if (this.card !== 'main') {
      this.showCard('main')
      return
    }
  }

  private showCard(name: CardName, focus = true, sound = true): void {
    this.card = name
    const target = CARD_ORDER[name]
    for (const [cardName, element] of Object.entries(this.cards) as [CardName, HTMLElement][]) {
      const order = CARD_ORDER[cardName]
      element.classList.toggle('is-current', cardName === name)
      element.classList.toggle('is-left', order < target)
      element.classList.toggle('is-right', order > target)
      element.setAttribute('aria-hidden', cardName === name ? 'false' : 'true')
      if (cardName === name) element.removeAttribute('inert')
      else element.setAttribute('inert', '')
    }
    this.deck.dataset.activeCard = name
    if (name === 'main') this.renderProfile()
    if (name === 'switch') this.renderTiles()
    if (focus) {
      const preferred = name === 'switch'
        ? this.tileList.querySelector<HTMLElement>('.profile-tile') ?? this.cards.switch.querySelector<HTMLElement>('[data-autofocus]')
        : this.cards[name].querySelector<HTMLElement>('[data-autofocus]')
      this.refreshFocus(preferred)
    } else {
      this.ring.clear()
    }
    if (sound) this.sound('whoosh')
  }

  private refreshFocus(preferred?: HTMLElement | null): void {
    if (this.modal) {
      const dialog = this.modal === 'lobby' ? this.lobbyDialog : this.pinDialog
      const items = [...dialog.querySelectorAll<HTMLElement>('[data-focusable]')]
      this.ring.set(items, preferred ?? dialog.querySelector<HTMLElement>('[data-autofocus]'))
      return
    }
    const global = [this.muteButton, this.replayButton]
    const items = [...global, ...this.cards[this.card].querySelectorAll<HTMLElement>('[data-focusable]')]
    this.ring.set(items, preferred ?? this.cards[this.card].querySelector<HTMLElement>('[data-autofocus]'))
  }

  private renderProfile(): void {
    const active = this.options.profiles.active
    this.name.textContent = active ? `@${active.username}` : this.i18n.t('menu.noProfile')
    this.tierPill.textContent = active ? this.i18n.t(`menu.tier.${active.tier}`) : this.i18n.t('menu.setupProfile')
    this.tierPill.dataset.tier = active?.tier ?? 'none'
    this.tierDescription.textContent = active ? this.i18n.t(TIER_DESCRIPTION[active.tier]) : this.i18n.t('menu.noProfileHint')
    this.playLabel.textContent = active ? this.i18n.t('menu.play') : this.i18n.t('menu.createProfile')
    this.avatarChip.textContent = active ? `@${active.username}` : ''
    this.avatarChip.hidden = !active
    if (this.card !== 'create' || !this.tier) this.avatar?.setTier(active?.tier)
  }

  private renderTiles(): void {
    const profiles = this.options.profiles.profiles
    this.tileList.replaceChildren()
    this.tileEmpty.hidden = profiles.length > 0
    for (const profile of profiles) {
      this.tileList.append(this.tile(profile))
    }
    if (this.card === 'switch') this.refreshFocus(this.tileList.querySelector<HTMLElement>('.profile-tile'))
  }

  private tile(profile: Profile): HTMLElement {
    const active = profile.id === this.options.profiles.data.activeId
    const button = document.createElement('button')
    button.type = 'button'
    button.className = `profile-tile${active ? ' is-active' : ''}`
    button.dataset.action = 'select-profile'
    button.dataset.profileId = profile.id
    button.dataset.tier = profile.tier
    button.dataset.focusable = ''
    if (active) button.setAttribute('aria-current', 'true')

    const badge = document.createElement('span')
    badge.className = 'tile-avatar'
    badge.textContent = profile.username.slice(0, 1).toUpperCase()

    const text = document.createElement('span')
    text.className = 'tile-text'
    const name = document.createElement('strong')
    name.textContent = `@${profile.username}`
    const description = document.createElement('small')
    description.textContent = this.i18n.t(TIER_DESCRIPTION[profile.tier])
    text.append(name, description)

    const meta = document.createElement('span')
    meta.className = 'tile-meta'
    meta.textContent = active ? this.i18n.t('switch.active') : profile.pin ? this.i18n.t('switch.locked') : this.i18n.t(`menu.tier.${profile.tier}`)
    button.append(badge, text, meta)
    return button
  }

  private openCreate(focusName = true): void {
    this.tier = null
    this.pinEnabled = false
    this.pinInput.value = ''
    this.usernameInput.value = randomUsername(this.options.profiles.profiles.map(profile => profile.username))
    this.formError.hidden = true
    this.formError.textContent = ''
    this.pinInput.hidden = true
    this.pinField.hidden = true
    this.pinToggle.setAttribute('aria-checked', 'false')
    this.updateTierButtons()
    this.showCard('create')
    this.avatar?.setTier(this.options.profiles.active?.tier)
    if (focusName && this.lastMethod !== 'gamepad') this.usernameInput.focus({ preventScroll: true })
  }

  private randomize(): void {
    this.usernameInput.value = randomUsername(this.options.profiles.profiles.map(profile => profile.username))
    this.clearError()
    this.sound('click')
    if (this.lastMethod !== 'gamepad') this.usernameInput.focus({ preventScroll: true })
  }

  private togglePin(): void {
    this.pinEnabled = !this.pinEnabled
    this.pinToggle.setAttribute('aria-checked', String(this.pinEnabled))
    this.pinField.hidden = !this.pinEnabled
    this.pinInput.hidden = !this.pinEnabled
    this.pinInput.value = ''
    this.clearError()
    this.sound('click')
    if (this.pinEnabled && this.lastMethod !== 'gamepad') this.pinInput.focus({ preventScroll: true })
  }

  private selectTier(tier: AgeTier): void {
    this.tier = tier
    this.updateTierButtons()
    this.clearError()
    this.avatar?.setTier(tier)
    this.avatar?.cheer()
    this.sound('click')
  }

  private updateTierButtons(): void {
    for (const button of this.cards.create.querySelectorAll<HTMLElement>('[data-tier-option]')) {
      const selected = button.dataset.tierOption === this.tier
      button.classList.toggle('is-selected', selected)
      button.setAttribute('aria-checked', String(selected))
    }
  }

  private async submit(): Promise<void> {
    if (this.submitting) return
    const username = checkUsername(this.usernameInput.value, this.options.profiles.profiles)
    if (!username.ok) {
      this.showError(this.i18n.t(ISSUE_MESSAGE[username.issue]))
      this.usernameInput.focus({ preventScroll: true })
      return
    }
    if (!this.tier) {
      this.showError(this.i18n.t('create.error.tier'))
      this.cards.create.querySelector<HTMLElement>('[data-tier-option]')?.focus({ preventScroll: true })
      return
    }
    if (this.pinEnabled && !/^\d{4}$/.test(this.pinInput.value)) {
      this.showError(this.i18n.t('create.error.pin'))
      this.pinInput.focus({ preventScroll: true })
      return
    }

    this.submitting = true
    this.saveButton.disabled = true
    this.saveLabel.textContent = this.i18n.t('create.saving')
    const result = await this.options.profiles.save({
      username: username.value,
      tier: this.tier,
      pin: this.pinEnabled ? this.pinInput.value : undefined,
    })
    this.submitting = false
    this.saveButton.disabled = false
    this.saveLabel.textContent = this.i18n.t('create.save')
    if (!result.ok) {
      this.showError(this.i18n.t(ISSUE_MESSAGE[result.issue]))
      return
    }
    this.sound('click')
    this.renderTiles()
    this.renderProfile()
    this.avatar?.setTier(result.profile.tier)
    this.avatar?.cheer()
    this.showCard('main')
    this.ring.focusAction('play')
  }

  private showError(message: string): void {
    this.formError.textContent = message
    this.formError.hidden = false
    this.formError.animate?.(
      [{ transform: 'translateX(0)' }, { transform: 'translateX(-5px)' }, { transform: 'translateX(5px)' }, { transform: 'translateX(0)' }],
      { duration: 220, easing: 'ease-out' },
    )
    this.sound('back')
  }

  private clearError(): void {
    this.formError.hidden = true
    this.formError.textContent = ''
  }

  private switchTo(id: string): void {
    const profile = this.options.profiles.profiles.find(item => item.id === id)
    if (!profile) return
    if (profile.id === this.options.profiles.data.activeId) {
      this.showCard('main')
      return
    }
    if (profile.pin) {
      this.pinTarget = id
      this.openModal('pin')
      return
    }
    this.activate(id)
  }

  private activate(id: string): void {
    if (!this.options.profiles.select(id)) return
    this.renderTiles()
    this.renderProfile()
    this.avatar?.cheer()
    this.showCard('main')
    this.sound('click')
  }

  private openModal(modal: ModalName): void {
    this.previousFocus = this.ring.current
    this.modal = modal
    this.modalLayer.classList.add('is-open')
    this.modalLayer.setAttribute('aria-hidden', 'false')
    this.lobbyDialog.hidden = modal !== 'lobby'
    this.pinDialog.hidden = modal !== 'pin'
    this.pinError.hidden = true
    this.pinError.textContent = ''
    this.pinEntry.value = ''
    this.navX = 0
    this.navY = 0
    this.navTimer = 0
    if (modal === 'pin') {
      const title = this.pinDialog.querySelector<HTMLElement>('[data-pin-name]')
      const profile = this.options.profiles.profiles.find(item => item.id === this.pinTarget)
      if (title) title.textContent = profile ? `@${profile.username}` : ''
    }
    this.refreshFocus()
    if (modal === 'pin' && this.lastMethod !== 'gamepad') this.pinEntry.focus({ preventScroll: true })
    this.sound('whoosh')
  }

  private closeModal(sound = true): void {
    if (!this.modal) return
    this.modal = null
    this.modalLayer.classList.remove('is-open')
    this.modalLayer.setAttribute('aria-hidden', 'true')
    this.lobbyDialog.hidden = true
    this.pinDialog.hidden = true
    this.refreshFocus(this.previousFocus)
    this.previousFocus = undefined
    if (sound) this.sound('back')
  }

  private async submitPin(): Promise<void> {
    if (!this.pinTarget) return
    const pin = this.pinEntry.value
    if (!/^\d{4}$/.test(pin)) {
      this.showPinError(this.i18n.t('switch.pinLength'))
      return
    }
    const valid = await this.options.profiles.verify(this.pinTarget, pin)
    if (!valid) {
      this.showPinError(this.i18n.t('switch.pinError'))
      return
    }
    const id = this.pinTarget
    this.pinTarget = ''
    this.closeModal(false)
    this.activate(id)
  }

  private showPinError(message: string): void {
    this.pinError.textContent = message
    this.pinError.hidden = false
    this.pinEntry.select()
    this.sound('back')
  }

  private play(): void {
    if (!this.options.profiles.active) {
      this.openCreate()
      return
    }
    this.openModal('lobby')
  }

  private toggleMute(): void {
    const muted = !this.options.save.data.muted
    if (muted) {
      this.audio?.playUi('click')
      this.audio?.setVolumes(this.options.save.data.musicVolume, this.options.save.data.sfxVolume, true)
    }
    this.options.save.update({ muted })
    if (!muted) {
      this.audio?.setVolumes(this.options.save.data.musicVolume, this.options.save.data.sfxVolume, false)
      this.audio?.playUi('click')
    }
    this.applyMute()
  }

  private applyMute(): void {
    const muted = this.options.save.data.muted
    this.muteButton.setAttribute('aria-pressed', String(muted))
    this.muteButton.classList.toggle('is-muted', muted)
    this.muteLabel.textContent = this.i18n.t(muted ? 'menu.unmute' : 'menu.mute')
  }

  private sound(kind: UiSound): void {
    this.audio?.playUi(kind)
  }

  private onFocusIn = (event: FocusEvent): void => {
    const target = (event.target as HTMLElement | null)?.closest<HTMLElement>('[data-focusable]')
    if (target) this.ring.sync(target)
  }

  private onKeyDown = (event: KeyboardEvent): void => {
    if (!this.modal || event.key !== 'Tab') return
    const dialog = this.modal === 'lobby' ? this.lobbyDialog : this.pinDialog
    const items = [...dialog.querySelectorAll<HTMLElement>('[data-focusable]')].filter(visible)
    if (!items.length) return
    const current = document.activeElement as HTMLElement | null
    const index = current ? items.indexOf(current) : -1
    const next = event.shiftKey ? (index <= 0 ? items.length - 1 : index - 1) : (index + 1) % items.length
    event.preventDefault()
    this.ring.focus(next)
  }

  private onPointerMove = (event: PointerEvent): void => {
    if (event.pointerType === 'touch' || !this.avatar || this.root.getAttribute('aria-hidden') === 'true') return
    const rect = this.stage.getBoundingClientRect()
    if (!rect.width || !rect.height) return
    this.avatar.setLook(((event.clientX - rect.left) / rect.width - 0.5) * 1.6, ((event.clientY - rect.top) / rect.height - 0.5) * -1.2)
  }

  private onUsernameInput = (): void => this.clearError()

  private onPinInput = (): void => {
    this.pinInput.value = this.pinInput.value.replace(/\D/g, '').slice(0, 4)
    this.clearError()
  }

  private onPinEntryInput = (): void => {
    this.pinEntry.value = this.pinEntry.value.replace(/\D/g, '').slice(0, 4)
    this.pinError.hidden = true
  }

  private onSubmit = (event: SubmitEvent): void => {
    event.preventDefault()
    void this.submit()
  }

  private onClick = (event: MouseEvent): void => {
    if (this.root.getAttribute('aria-hidden') === 'true') return
    const target = event.target as HTMLElement
    if (target.closest('[data-modal-backdrop]')) {
      this.closeModal()
      return
    }
    const action = target.closest<HTMLElement>('[data-action]')?.dataset.action
    if (!action) return
    switch (action) {
      case 'mute': this.toggleMute(); break
      case 'replay': this.options.onReplay(); break
      case 'play': this.play(); break
      case 'switch': this.showCard('switch'); break
      case 'back': this.back(); break
      case 'add': this.openCreate(); break
      case 'random': this.randomize(); break
      case 'pin-toggle': this.togglePin(); break
      case 'tier': {
        const tier = target.closest<HTMLElement>('[data-tier-option]')?.dataset.tierOption
        if (tier === 'junior' || tier === 'youth' || tier === 'standard') this.selectTier(tier)
        break
      }
      case 'select-profile': {
        const id = target.closest<HTMLElement>('[data-profile-id]')?.dataset.profileId
        if (id) this.switchTo(id)
        break
      }
      case 'close-modal': this.closeModal(); break
      case 'pin-submit': void this.submitPin(); break
      case 'save': break
      default: break
    }
  }

  private translate(): void {
    for (const element of this.root.querySelectorAll<HTMLElement>('[data-i18n]')) {
      element.textContent = this.i18n.t(element.dataset.i18n!)
    }
    for (const element of this.root.querySelectorAll<HTMLInputElement>('[data-i18n-placeholder]')) {
      element.placeholder = this.i18n.t(element.dataset.i18nPlaceholder!)
    }
    for (const element of this.root.querySelectorAll<HTMLElement>('[data-i18n-aria]')) {
      element.setAttribute('aria-label', this.i18n.t(element.dataset.i18nAria!))
    }
    this.applyMute()
    this.renderProfile()
    this.renderTiles()
    this.updateTierButtons()
    this.saveLabel.textContent = this.i18n.t(this.submitting ? 'create.saving' : 'create.save')
  }
}
