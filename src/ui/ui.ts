import type { Audio } from '../engine/audio'
import { AuthService, type AuthState } from '../engine/auth'
import type { I18n } from '../engine/i18n'
import { ProfileStore, normalizeUsername, randomUsername, usernameError, type AgeTier } from '../engine/profiles'
import { Avatar } from '../engine/avatar'
import { AvatarModelStore } from '../engine/avatar-models'
import { HubScene } from '../engine/hub'
import { EMOTE_IDS, QUICK_CHAT_IDS, RoomClient, normalizeRoomCode, serverTier, type EmoteId, type NetEvent, type QuickChatId } from '../engine/net'

export type BootStatusKey = 'boot.step.dom' | 'boot.step.fonts' | 'boot.step.artwork' | 'boot.step.pattern' | 'boot.step.audio' | 'boot.step.track' | 'boot.step.renderer' | 'boot.step.shaders'
type Panel = 'main' | 'switch' | 'create' | 'pin' | 'lobby' | 'auth'
type HubPanel = 'closed' | 'watch' | 'locker' | 'doors' | 'activity' | 'settings'
const HUB_DOORS = [
  { id: 'court', title: 'door.court.title', description: 'door.court.description' },
  { id: 'creative', title: 'door.creative.title', description: 'door.creative.description' },
  { id: 'puzzle', title: 'door.puzzle.title', description: 'door.puzzle.description' },
  { id: 'open-mic', title: 'door.openMic.title', description: 'door.openMic.description' },
]

export class Ui {
  screen: 'boot' | 'menu' | 'hub' = 'boot'
  private panel: Panel = 'main'
  private hubPanel: HubPanel = 'closed'
  private selectedDoor = 0
  private createOrigin: 'main' | 'switch' = 'main'
  private avatar?: Avatar
  private audio?: Audio
  private musicAvailable = false
  private muted = false
  private pendingProfileId = ''
  private focusAt = 0
  private lastDirectionAt = 0
  private readonly root: HTMLElement
  private avatarHostHome?: HTMLElement
  private readonly avatarModels = new AvatarModelStore()
  private readonly net: RoomClient
  private authState: AuthState = { session: null, user: null, configured: false, recovery: false }
  private authMode: 'signup' | 'login' = 'login'
  private resendAvailableAt = 0
  private lobbyMessage = ''
  private loadingTipTimer = 0
  private loadingTransitionTimer = 0
  private loadingProgressTimer = 0
  private hub?: HubScene

  constructor(private readonly i18n: I18n, private readonly profiles: ProfileStore, private readonly auth: AuthService, private readonly onReplay: () => void) {
    this.root = document.getElementById('ui')!
    this.root.innerHTML = this.template()
    this.net = new RoomClient(undefined, undefined, () => this.auth.accessToken())
    this.avatarHostHome = this.root.querySelector<HTMLElement>('#avatar-host')?.parentElement ?? undefined
    this.root.addEventListener('click', event => { void this.onClick(event) })
    this.root.addEventListener('input', event => this.onInput(event))
    this.root.addEventListener('change', event => { void this.onChange(event) })
    this.i18n.onChange(() => this.translate())
    this.auth.onChange(state => { this.authState = state; this.renderAuth(); if (state.user?.email_confirmed_at) void this.restorePendingUsername() })
    this.net.on(event => this.onNet(event))
    this.root.addEventListener('keydown', event => {
      if ((event as KeyboardEvent).key === 'Enter' && (event.target as HTMLElement).id === 'room-code') { event.preventDefault(); this.joinRoom() }
    })
    const logo = this.root.querySelector<HTMLImageElement>('.boot-logo')!
    logo.addEventListener('error', () => { if (!logo.dataset.fallbackApplied) { logo.dataset.fallbackApplied = 'true'; logo.src = '/images/room-rise-logo-fallback.svg' } })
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
    this.screen = 'menu'
    this.root.querySelector('[data-screen="boot"]')?.classList.remove('is-active')
    this.root.querySelector('[data-screen="menu"]')?.classList.add('is-active')
    this.root.dataset.activeScreen = 'menu'
    this.refreshProfile()
    this.avatar ??= new Avatar(this.root.querySelector<HTMLElement>('#avatar-host')!)
    void this.loadActiveAvatar()
    this.setPanel(this.profiles.active ? 'main' : 'create')
  }

  replay(): void {
    if (this.screen !== 'menu') return
    this.avatar?.dispose()
    this.avatar = undefined
    this.screen = 'boot'
    this.root.querySelector('[data-screen="menu"]')?.classList.remove('is-active')
    this.root.querySelector('[data-screen="boot"]')?.classList.add('is-active')
    this.root.dataset.activeScreen = 'boot'
    this.setProgress(0, 'boot.step.dom')
    this.onReplay()
  }

  replayFinished(): void {}

  bootFailed(message: string): void {
    const status = this.root.querySelector<HTMLElement>('.boot-status')
    if (status) status.textContent = `${this.i18n.t('boot.error')} ${message}`
    this.root.querySelector('.boot-progress-track')?.classList.add('has-error')
  }

  menuReady(audio: Audio | undefined, musicAvailable: boolean, muted: boolean): void {
    this.audio = audio
    this.musicAvailable = musicAvailable
    this.muted = muted
    this.updateMuteButton()
    if (audio) audio.setVolumes(0.65, 0.8, muted)
    if (audio && musicAvailable) void audio.playMusic('/audio/menu-theme.mp3').catch(() => { this.musicAvailable = false })
  }

  navigate(x: number, y: number): void {
    if (this.screen === 'hub' && this.hubPanel === 'closed') return
    if (this.screen !== 'menu' && this.screen !== 'hub') return
    const now = performance.now()
    if ((!x && !y) || now - this.lastDirectionAt < 190) return
    this.lastDirectionAt = now
    const scope = this.screen === 'hub' ? this.root.querySelector<HTMLElement>(`[data-hub-panel="${this.hubPanel}"]`) : this.activePanel()
    const all = scope?.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled])')
    const items = all ? Array.from(all).filter(item => !item.closest('[hidden]')) : []
    if (!items.length) return
    const current = items.indexOf(document.activeElement as HTMLElement)
    const step = x > 0 || y < 0 ? 1 : -1
    this.focusAt = (current < 0 ? 0 : current + step + items.length) % items.length
    items[this.focusAt].focus({ preventScroll: true })
  }

  confirmFocused(): void {
    if (this.screen !== 'menu' && !(this.screen === 'hub' && this.hubPanel !== 'closed')) return
    const active = document.activeElement
    if (active instanceof HTMLButtonElement) active.click()
  }

  goBack(): void {
    if (this.screen === 'hub') {
      if (this.hubPanel === 'closed') this.setHubPanel('watch')
      else if (this.hubPanel === 'watch') this.setHubPanel('closed')
      else this.setHubPanel('watch')
      return
    }
    if (this.screen !== 'menu') return
    if (this.panel === 'lobby') { this.net.leave(); this.setPanel('main') }
    else if (this.panel === 'pin') this.setPanel('switch')
    else if (this.panel === 'create') this.setPanel(this.createOrigin)
    else if (this.panel === 'auth') this.setPanel('main')
    else if (this.panel === 'switch') this.setPanel('main')
  }

  private async onClick(event: Event): Promise<void> {
    const target = event.target as HTMLElement
    if (target.classList.contains('hub-watch-shade')) { this.setHubPanel('closed'); return }
    const button = target.closest<HTMLElement>('[data-action]')
    if (!button) return
    this.audio?.unlock()
    this.audio?.play(button.dataset.action === 'switch' || button.dataset.action === 'add' ? 'whoosh' : 'ui')
    const action = button.dataset.action
    if (action === 'mute') this.toggleMute()
    else if (action === 'replay') this.replay()
    else if (action === 'play') this.enterHub()
    else if (action === 'hub-online') this.beginLobbyLoading()
    else if (action === 'hub-exit') this.exitHub()
    else if (action === 'hub-watch') this.openHubWatch()
    else if (action === 'hub-locker') this.setHubPanel('locker')
    else if (action === 'hub-doors') this.setHubPanel('doors')
    else if (action === 'hub-settings') this.setHubPanel('settings')
    else if (action === 'hub-close') this.setHubPanel('closed')
    else if (action === 'hub-back') this.setHubPanel('watch')
    else if (action === 'hub-door-select') { this.selectedDoor = Number(button.dataset.doorIndex) || 0; this.renderDoorDetails(); this.setHubPanel('activity') }
    else if (action === 'hub-door-enter') { this.hub?.visitDoor(this.selectedDoor); this.setHubPanel('closed') }
    else if (action === 'matchmaking-play') this.playOnline()
    else if (action === 'room-create') this.createRoom()
    else if (action === 'room-join') this.joinRoom()
    else if (action === 'room-leave') { this.net.leave(); this.lobbyMessage = ''; this.renderLobby() }
    else if (action === 'quick') this.net.quickChat(button.dataset.id as QuickChatId)
    else if (action === 'emote') this.net.emote(button.dataset.id as EmoteId)
    else if (action === 'copy-code') void navigator.clipboard?.writeText(this.net.roomCode).then(() => { this.lobbyMessage = this.i18n.t('lobby.copied'); this.renderLobby() }, () => undefined)
    else if (action === 'switch') this.setPanel('switch')
    else if (action === 'auth-open') { this.authMode = 'login'; this.setPanel('auth'); this.renderAuth() }
    else if (action === 'auth-sign-in') await this.signIn()
    else if (action === 'auth-sign-up') await this.signUp()
    else if (action === 'auth-toggle') { this.authMode = this.authMode === 'signup' ? 'login' : 'signup'; this.setAuthMessage(''); this.renderAuth() }
    else if (action === 'auth-resend') await this.resendConfirmation()
    else if (action === 'auth-recover') await this.requestPasswordReset()
    else if (action === 'auth-update-password') await this.updatePassword()
    else if (action === 'auth-sign-out') await this.signOut()
    else if (action === 'back') this.goBack()
    else if (action === 'add') { this.createOrigin = 'switch'; this.resetForm(); this.setPanel('create') }
    else if (action === 'create-first') { this.authMode = 'signup'; this.setPanel('auth'); this.renderAuth() }
    else if (action === 'random') this.root.querySelector<HTMLInputElement>('#username')!.value = `@${randomUsername()}`
    else if (action === 'random-auth-username') this.root.querySelector<HTMLInputElement>('#auth-username')!.value = `@${randomUsername()}`
    else if (action === 'tier') this.selectTier(button.dataset.tier as AgeTier)
    else if (action === 'save-profile') await this.saveProfile()
    else if (action === 'upload-avatar') this.root.querySelector<HTMLInputElement>('#avatar-model')!.click()
    else if (action === 'reset-avatar') await this.resetAvatar()
    else if (action === 'select-profile') await this.selectProfile(button.dataset.id ?? '')
    else if (action === 'pin-continue') await this.activatePendingProfile()
  }

  private onInput(event: Event): void {
    const input = event.target as HTMLInputElement
    if (input.id === 'use-pin') {
      const pinField = this.root.querySelector<HTMLElement>('.pin-field')!
      pinField.hidden = !input.checked
      const pin = this.root.querySelector<HTMLInputElement>('#new-pin')!
      pin.required = input.checked
      if (!input.checked) pin.value = ''
    }
  }

  private async onChange(event: Event): Promise<void> {
    const input = event.target
    if (input instanceof HTMLInputElement && input.id === 'avatar-model' && input.files?.[0]) await this.saveAvatarFile(input, input.files[0])
  }

  private async saveAvatarFile(input: HTMLInputElement, file: File): Promise<void> {
    const profileId = this.profiles.activeId
    const status = this.root.querySelector<HTMLElement>('[data-role="avatar-upload-status"]')!
    input.value = ''
    if (!profileId || !this.avatar) { status.textContent = this.i18n.t('avatar.error.profile'); return }
    try {
      const buffer = await file.arrayBuffer()
      await this.avatar.setCustomModel(buffer, file.name)
      try {
        await this.avatarModels.save(profileId, file.name, buffer)
        status.textContent = this.i18n.t('avatar.saved')
      } catch {
        status.textContent = this.i18n.t('avatar.sessionOnly')
      }
    } catch (error) {
      const reason = error instanceof Error ? error.message : 'invalid'
      const key = ['format', 'size', 'invalid', 'external', 'complexity'].includes(reason) ? `avatar.error.${reason}` : 'avatar.error.load'
      status.textContent = this.i18n.t(key)
    }
  }

  private async resetAvatar(): Promise<void> {
    const profileId = this.profiles.activeId
    const status = this.root.querySelector<HTMLElement>('[data-role="avatar-upload-status"]')!
    if (!profileId || !this.avatar) { status.textContent = this.i18n.t('avatar.error.profile'); return }
    this.avatar.clearCustomModel()
    try {
      await this.avatarModels.remove(profileId)
      status.textContent = this.i18n.t('avatar.reset')
    } catch {
      status.textContent = this.i18n.t('avatar.sessionOnly')
    }
  }

  private async loadActiveAvatar(): Promise<void> {
    if (!this.avatar) return
    this.avatar.clearCustomModel()
    const profileId = this.profiles.activeId
    const status = this.root.querySelector<HTMLElement>('[data-role="avatar-upload-status"]')
    if (status) status.textContent = ''
    if (!profileId) return
    try {
      const data = await this.avatarModels.get(profileId)
      if (this.profiles.activeId !== profileId) return
      if (data) await this.avatar.setCustomModel(data)
    } catch {
      if (this.profiles.activeId === profileId && status) status.textContent = this.i18n.t('avatar.error.load')
    }
  }

  private async saveProfile(): Promise<void> {
    const username = this.root.querySelector<HTMLInputElement>('#username')!.value
    const tier = this.root.querySelector<HTMLElement>('.tier-choice[aria-pressed="true"]')?.dataset.tier as AgeTier | undefined
    const usePin = this.root.querySelector<HTMLInputElement>('#use-pin')!.checked
    const pin = this.root.querySelector<HTMLInputElement>('#new-pin')!.value
    const error = usernameError(username)
    const errorBox = this.root.querySelector<HTMLElement>('[data-role="form-error"]')!
    if (error) { errorBox.textContent = this.i18n.t(`profile.error.${error}`); return }
    if (!tier) { errorBox.textContent = this.i18n.t('profile.error.tier'); return }
    if (usePin && !/^\d{4}$/.test(pin)) { errorBox.textContent = this.i18n.t('profile.error.pin'); return }
    try {
      const saved = await this.profiles.save(username, tier, usePin ? pin : undefined)
      errorBox.textContent = saved.persisted ? '' : this.i18n.t('profile.storage.warning')
      this.avatar?.setUsername(saved.profile.username)
      this.refreshProfile()
      await this.loadActiveAvatar()
      this.setPanel('main')
    } catch (error) {
      errorBox.textContent = this.i18n.t(error instanceof Error && error.message === 'duplicate' ? 'profile.error.duplicate' : 'profile.error.storage')
    }
  }

  private async selectProfile(id: string): Promise<void> {
    const profile = this.profiles.profiles.find(item => item.id === id)
    if (!profile) return
    if (profile.pin) {
      this.pendingProfileId = id
      this.root.querySelector<HTMLElement>('[data-role="pin-name"]')!.textContent = `@${profile.username}`
      this.root.querySelector<HTMLInputElement>('#unlock-pin')!.value = ''
      this.setPanel('pin')
    } else if (await this.profiles.activate(id)) {
      this.refreshProfile()
      await this.loadActiveAvatar()
      this.setPanel('main')
    }
  }

  private async activatePendingProfile(): Promise<void> {
    const pin = this.root.querySelector<HTMLInputElement>('#unlock-pin')!.value
    const ok = await this.profiles.activate(this.pendingProfileId, pin)
    const error = this.root.querySelector<HTMLElement>('[data-role="pin-error"]')!
    if (!ok) { error.textContent = this.i18n.t('profile.error.pin'); return }
    error.textContent = ''
    this.refreshProfile()
    await this.loadActiveAvatar()
    this.setPanel('main')
  }

  private async signIn(): Promise<void> {
    const email = this.root.querySelector<HTMLInputElement>('#auth-email')?.value ?? ''
    const password = this.root.querySelector<HTMLInputElement>('#auth-password')?.value ?? ''
    try {
      await this.auth.signIn(email, password)
      await this.restorePendingUsername()
      this.setPanel('main')
    }
    catch (error) { this.setAuthMessage(error instanceof Error ? error.message : this.i18n.t('auth.error')) }
  }

  private async signUp(): Promise<void> {
    const username = this.root.querySelector<HTMLInputElement>('#auth-username')?.value ?? ''
    const email = this.root.querySelector<HTMLInputElement>('#auth-email')?.value ?? ''
    const password = this.root.querySelector<HTMLInputElement>('#auth-password')?.value ?? ''
    const confirm = this.root.querySelector<HTMLInputElement>('#auth-confirm-password')?.value ?? ''
    const usernameIssue = usernameError(username)
    if (usernameIssue) { this.setAuthMessage(this.i18n.t(`profile.error.${usernameIssue}`)); return }
    if (password !== confirm) { this.setAuthMessage(this.i18n.t('auth.passwordMismatch')); return }
    try {
      const result = await this.auth.signUp(email, password)
      await this.rememberUsername(username)
      if (result.needsEmailConfirmation) this.setAuthMessage(this.i18n.t('auth.confirmEmail'))
      else { await this.restorePendingUsername(); this.setAuthMessage(this.i18n.t('auth.signedIn')); this.setPanel('main') }
    } catch (error) { this.setAuthMessage(error instanceof Error ? error.message : this.i18n.t('auth.error')) }
  }

  private async rememberUsername(username: string): Promise<void> {
    if (this.profiles.active || this.profiles.profiles.some(profile => profile.username.toLowerCase() === normalizeUsername(username).toLowerCase())) return
    try { sessionStorage.setItem('roomrise.pending-username.v1', normalizeUsername(username)) } catch { /* private browsing: retain form state */ }
  }

  private async restorePendingUsername(): Promise<void> {
    if (this.profiles.active) return
    let username = ''
    try { username = sessionStorage.getItem('roomrise.pending-username.v1') ?? '' } catch { /* unavailable */ }
    if (!username) return
    try {
      await this.profiles.save(username, 'under-9')
      try { sessionStorage.removeItem('roomrise.pending-username.v1') } catch { /* unavailable */ }
      this.refreshProfile()
    } catch { /* An existing local profile or storage limitation should not block sign-in. */ }
  }

  private async resendConfirmation(): Promise<void> {
    const email = this.root.querySelector<HTMLInputElement>('#auth-email')?.value.trim() ?? ''
    if (!email) { this.setAuthMessage(this.i18n.t('auth.emailRequired')); return }
    if (Date.now() < this.resendAvailableAt) { this.setAuthMessage(this.i18n.t('auth.resendWait')); return }
    try {
      await this.auth.resendConfirmation(email)
      this.resendAvailableAt = Date.now() + 60_000
      const button = this.root.querySelector<HTMLButtonElement>('[data-action="auth-resend"]')
      if (button) button.disabled = true
      window.setTimeout(() => { if (Date.now() >= this.resendAvailableAt && button) button.disabled = false }, 60_100)
      this.setAuthMessage(this.i18n.t('auth.confirmationRequested'))
    } catch (error) { this.setAuthMessage(error instanceof Error ? error.message : this.i18n.t('auth.error')) }
  }

  private async requestPasswordReset(): Promise<void> {
    const email = this.root.querySelector<HTMLInputElement>('#auth-email')?.value.trim() ?? ''
    if (!email) { this.setAuthMessage(this.i18n.t('auth.emailRequired')); return }
    try {
      await this.auth.requestPasswordReset(email)
      this.setAuthMessage(this.i18n.t('auth.recoveryRequested'))
    } catch (error) { this.setAuthMessage(error instanceof Error ? error.message : this.i18n.t('auth.error')) }
  }

  private async updatePassword(): Promise<void> {
    const password = this.root.querySelector<HTMLInputElement>('#auth-new-password')?.value ?? ''
    try {
      await this.auth.updatePassword(password)
      this.setAuthMessage(this.i18n.t('auth.passwordUpdated'))
    } catch (error) { this.setAuthMessage(error instanceof Error ? error.message : this.i18n.t('auth.error')) }
  }

  private async signOut(): Promise<void> {
    try { await this.auth.signOut() }
    catch (error) { this.setAuthMessage(error instanceof Error ? error.message : this.i18n.t('auth.error')) }
  }

  private setAuthMessage(message: string): void {
    const element = this.root.querySelector<HTMLElement>('[data-role="auth-message"]')
    if (element) element.textContent = message
  }

  private renderAuth(): void {
    const status = this.root.querySelector<HTMLElement>('[data-role="auth-status"]')
    const signIn = this.root.querySelector<HTMLButtonElement>('[data-action="auth-sign-in"]')
    const signUp = this.root.querySelector<HTMLButtonElement>('[data-action="auth-sign-up"]')
    const signOut = this.root.querySelector<HTMLButtonElement>('[data-action="auth-sign-out"]')
    const resend = this.root.querySelector<HTMLButtonElement>('[data-action="auth-resend"]')
    const recover = this.root.querySelector<HTMLButtonElement>('[data-action="auth-recover"]')
    const updatePassword = this.root.querySelector<HTMLButtonElement>('[data-action="auth-update-password"]')
    const newPassword = this.root.querySelector<HTMLElement>('[data-role="auth-new-password"]')
    const newPasswordInput = this.root.querySelector<HTMLInputElement>('#auth-new-password')
    const signupFields = this.root.querySelector<HTMLElement>('[data-role="auth-signup-fields"]')
    const toggle = this.root.querySelector<HTMLButtonElement>('[data-action="auth-toggle"]')
    const fields = this.root.querySelector<HTMLElement>('[data-role="auth-fields"]')
    if (!status || !signIn || !signUp || !signOut || !resend || !recover || !updatePassword || !newPassword || !newPasswordInput || !signupFields || !toggle || !fields) return
    if (this.authState.recovery) this.setPanel('auth')
    const confirmed = Boolean(this.authState.user?.email_confirmed_at)
    status.textContent = !this.authState.configured ? this.i18n.t('auth.notConfigured') : this.authState.user ? `${this.i18n.t('auth.signedInAs')} ${this.authState.user.email ?? this.authState.user.id}${confirmed ? '' : ` — ${this.i18n.t('auth.confirmationPending')}`}` : this.i18n.t('auth.signedOut')
    fields.hidden = Boolean(this.authState.user) || !this.authState.configured
    signupFields.hidden = this.authMode !== 'signup' || Boolean(this.authState.user) || !this.authState.configured
    signIn.hidden = this.authMode !== 'login' || Boolean(this.authState.user) || !this.authState.configured
    signUp.hidden = this.authMode !== 'signup' || Boolean(this.authState.user) || !this.authState.configured
    signOut.hidden = !this.authState.user
    resend.hidden = this.authMode !== 'login' || Boolean(this.authState.user) || !this.authState.configured
    recover.hidden = this.authMode !== 'login' || Boolean(this.authState.user) || !this.authState.configured
    toggle.hidden = Boolean(this.authState.user) || !this.authState.configured
    toggle.textContent = this.i18n.t(this.authMode === 'signup' ? 'auth.switchToLogin' : 'auth.switchToSignUp')
    newPassword.hidden = !this.authState.recovery
    newPasswordInput.hidden = !this.authState.recovery
    updatePassword.hidden = !this.authState.recovery
  }

  private selectTier(tier: AgeTier): void {
    for (const button of this.root.querySelectorAll<HTMLElement>('.tier-choice')) button.setAttribute('aria-pressed', String(button.dataset.tier === tier))
  }

  private resetForm(): void {
    const username = this.root.querySelector<HTMLInputElement>('#username')!
    username.value = `@${randomUsername()}`
    this.selectTier('under-9')
    this.root.querySelector<HTMLInputElement>('#use-pin')!.checked = false
    this.root.querySelector<HTMLElement>('.pin-field')!.hidden = true
    this.root.querySelector<HTMLInputElement>('#new-pin')!.value = ''
    this.root.querySelector<HTMLElement>('[data-role="form-error"]')!.textContent = ''
  }

  private refreshProfile(): void {
    const profile = this.profiles.active
    for (const name of this.root.querySelectorAll<HTMLElement>('[data-role="active-name"], [data-role="locker-profile-name"]')) name.textContent = profile ? `@${profile.username}` : this.i18n.t('profile.noActive')
    this.root.querySelector<HTMLElement>('[data-role="active-tier"]')!.textContent = profile ? this.i18n.t(`tier.${profile.tier}`) : this.i18n.t('profile.local')
    this.root.querySelector<HTMLElement>('[data-role="offline-note"]')!.textContent = this.i18n.t('profile.offlineNote')
    this.avatar?.setUsername(profile?.username ?? 'RoomRise')
    const tiles = this.root.querySelector<HTMLElement>('[data-role="profile-list"]')!
    tiles.replaceChildren()
    if (!this.profiles.profiles.length) {
      const empty = document.createElement('p')
      empty.className = 'empty-profiles'
      empty.textContent = this.i18n.t('profile.empty')
      tiles.append(empty)
    }
    for (const item of this.profiles.profiles) {
      const button = document.createElement('button')
      button.type = 'button'
      button.className = `profile-tile${item.id === this.profiles.activeId ? ' is-current' : ''}`
      button.dataset.action = 'select-profile'
      button.dataset.id = item.id
      const name = document.createElement('strong')
      name.textContent = `@${item.username}`
      const tier = document.createElement('span')
      tier.textContent = this.i18n.t(`tier.${item.tier}`)
      button.append(name, tier)
      tiles.append(button)
    }
  }

  private beginLobbyLoading(): void {
    this.hub?.dispose()
    this.hub = undefined
    this.screen = 'menu'
    this.setHubPanel('closed')
    this.root.querySelector<HTMLElement>('[data-screen="social-hub"]')?.classList.remove('is-active')
    this.root.querySelector<HTMLElement>('[data-screen="social-hub"]')?.setAttribute('aria-hidden', 'true')
    this.root.querySelector<HTMLElement>('[data-screen="menu"]')?.classList.add('is-active')
    this.root.dataset.activeScreen = 'menu'
    this.audio?.play('whoosh')
    window.clearInterval(this.loadingTipTimer)
    window.clearTimeout(this.loadingTransitionTimer)
    window.clearInterval(this.loadingProgressTimer)
    this.openLobby()
    this.playOnline()
  }

  private enterHub(): void {
    this.root.querySelector<HTMLElement>('[data-screen="menu"]')?.classList.remove('is-active')
    this.root.querySelector<HTMLElement>('[data-screen="social-hub"]')?.classList.add('is-active')
    this.root.querySelector<HTMLElement>('[data-screen="social-hub"]')?.setAttribute('aria-hidden', 'false')
    this.root.dataset.activeScreen = 'hub'
    this.screen = 'hub'
    this.setHubPanel('closed')
    const host = this.root.querySelector<HTMLElement>('[data-role="hub-canvas"]')!
    this.hub?.dispose()
    try { this.hub = new HubScene(host, () => this.openHubWatch()) } catch (error) {
      this.root.querySelector<HTMLElement>('[data-role="hub-error"]')!.textContent = `3D view unavailable: ${error instanceof Error ? error.message : String(error)}`
    }
  }

  private exitHub(): void {
    this.hub?.dispose()
    this.hub = undefined
    this.screen = 'menu'
    this.setHubPanel('closed')
    this.root.querySelector<HTMLElement>('[data-screen="social-hub"]')?.classList.remove('is-active')
    this.root.querySelector<HTMLElement>('[data-screen="social-hub"]')?.setAttribute('aria-hidden', 'true')
    this.root.querySelector<HTMLElement>('[data-screen="menu"]')?.classList.add('is-active')
    this.root.dataset.activeScreen = 'menu'
    this.setPanel('main')
  }

  private openLobby(): void {
    window.clearInterval(this.loadingTipTimer)
    window.clearTimeout(this.loadingTransitionTimer)
    window.clearInterval(this.loadingProgressTimer)
    this.lobbyMessage = ''
    const feed = this.root.querySelector<HTMLElement>('[data-role="lobby-feed"]')
    feed?.replaceChildren()
    this.setPanel('lobby')
    this.renderLobby()
  }

  private lobbyIdentity(): { username: string; tier: 'youth' | 'standard' } | null {
    const profile = this.profiles.active
    const tier = serverTier(profile?.tier)
    if (!profile) { this.lobbyMessage = this.i18n.t('lobby.needProfile'); return null }
    if (!tier) { this.lobbyMessage = this.i18n.t('lobby.juniorOffline'); return null }
    return { username: profile.username, tier }
  }

  private createRoom(): void {
    const who = this.lobbyIdentity()
    if (who) { this.lobbyMessage = ''; this.net.createRoom(who.username, who.tier) }
    this.renderLobby()
  }

  private joinRoom(): void {
    const who = this.lobbyIdentity()
    const input = this.root.querySelector<HTMLInputElement>('#room-code')!
    const code = normalizeRoomCode(input.value)
    input.value = code
    if (who && code.length !== 6) this.lobbyMessage = this.i18n.t('lobby.codeInvalid')
    else if (who) { this.lobbyMessage = ''; this.net.joinRoom(code, who.username, who.tier) }
    this.renderLobby()
  }

  private playOnline(): void {
    const who = this.lobbyIdentity()
    if (who) { this.lobbyMessage = ''; this.net.playOnline(who.username, who.tier) }
    this.renderLobby()
  }

  private onNet(event: NetEvent): void {
    if (event.type === 'status') {
      if (event.status === 'connected' || event.status === 'in-room') this.lobbyMessage = this.i18n.t('lobby.connected')
      else if (event.status === 'reconnecting') this.lobbyMessage = this.i18n.t('lobby.reconnecting')
      else if (event.status === 'closed') this.lobbyMessage = this.i18n.t('lobby.notConnected')
    } else if (event.type === 'error') {
      if (event.code === 'AUTH_REQUIRED' || event.code === 'CONNECT_FAILED' || event.code === 'CONNECTION_LOST') this.lobbyMessage = this.i18n.t('lobby.notConnected')
      else {
        const key = `lobby.error.${event.code}`
        const text = this.i18n.t(key)
        this.lobbyMessage = text === key ? this.i18n.t('lobby.error.generic') : text
      }
    } else if (event.type === 'room') {
      this.lobbyMessage = event.players.length < 2 ? this.i18n.t('lobby.waiting') : this.i18n.t('lobby.playersHere')
      this.root.querySelector<HTMLElement>('[data-role="lobby-feed"]')?.replaceChildren()
      this.addFeed(this.i18n.t('lobby.feed.publicJoined'))
    } else if (event.type === 'players') {
      this.lobbyMessage = event.players.length < 2 ? this.i18n.t('lobby.waiting') : this.i18n.t('lobby.playersHere')
    } else if (event.type === 'chat') {
      this.addFeed(`@${this.net.nameOf(event.playerId)}: ${this.i18n.t(`chat.${event.id}`)}`)
      if (event.playerId !== this.net.selfId) this.audio?.play('ui')
    } else if (event.type === 'emote') {
      this.addFeed(this.i18n.t('lobby.feed.emote', { name: `@${this.net.nameOf(event.playerId)}`, emote: this.i18n.t(`emote.${event.id}`) }))
      if (event.playerId !== this.net.selfId) this.audio?.play('ui')
    }
    this.renderLobby()
  }

  private addFeed(text: string): void {
    const feed = this.root.querySelector<HTMLElement>('[data-role="lobby-feed"]')
    if (!feed) return
    const item = document.createElement('li')
    item.textContent = text
    feed.prepend(item)
    while (feed.children.length > 30) feed.lastElementChild?.remove()
  }

  private renderLobby(): void {
    const panel = this.root.querySelector<HTMLElement>('[data-panel="lobby"]')
    if (!panel) return
    const status = this.net.status
    const inRoom = status === 'in-room'
    const busy = status === 'connecting' || status === 'connected' || status === 'reconnecting'
    const junior = !serverTier(this.profiles.active?.tier)
    panel.querySelector<HTMLElement>('[data-role="lobby-join"]')!.hidden = inRoom
    panel.querySelector<HTMLElement>('[data-role="lobby-room"]')!.hidden = !inRoom
    panel.querySelector<HTMLButtonElement>('[data-action="matchmaking-play"]')!.disabled = busy || junior
    const players = [...this.net.players.values()]
    const message = this.lobbyMessage || (junior ? this.i18n.t(this.profiles.active ? 'lobby.juniorOffline' : 'lobby.needProfile')
      : status === 'reconnecting' ? this.i18n.t('lobby.reconnecting') : status === 'closed' ? this.i18n.t('lobby.notConnected')
        : busy ? this.i18n.t('lobby.connecting') : inRoom ? (players.length < 2 ? this.i18n.t('lobby.waiting') : this.i18n.t('lobby.playersHere')) : this.i18n.t('lobby.intro'))
    panel.querySelector<HTMLElement>('[data-role="lobby-status"]')!.textContent = message
    if (!inRoom) return
    panel.querySelector<HTMLElement>('[data-role="player-count"]')!.textContent = this.i18n.t('lobby.players', { count: players.length, max: 16 })
    const list = panel.querySelector<HTMLElement>('[data-role="player-list"]')!
    list.replaceChildren(...players.map(player => {
      const item = document.createElement('li')
      const dot = document.createElement('span')
      dot.className = 'player-dot'
      dot.style.background = /^#[0-9a-f]{6}$/i.test(player.outfit?.color ?? '') ? player.outfit.color : '#7c5cff'
      const name = document.createElement('strong')
      name.textContent = `@${player.username}`
      item.append(dot, name)
      if (player.id === this.net.selfId) {
        const you = document.createElement('em')
        you.textContent = this.i18n.t('lobby.you')
        item.append(you)
      }
      return item
    }))
  }

  private lobbyButtons(kind: 'quick' | 'emote', ids: readonly string[]): string {
    const prefix = kind === 'quick' ? 'chat' : 'emote'
    return ids.map(id => `<button class="chip-button" data-action="${kind}" data-id="${id}" type="button" data-i18n="${prefix}.${id}"></button>`).join('')
  }

  private toggleMute(): void {
    this.muted = !this.muted
    this.audio?.setVolumes(0.65, 0.8, this.muted)
    this.updateMuteButton()
  }

  private updateMuteButton(): void {
    const button = this.root.querySelector<HTMLButtonElement>('[data-action="mute"]')
    if (button) {
      button.textContent = this.i18n.t(this.muted ? 'audio.unmute' : 'audio.mute')
      button.title = this.musicAvailable ? '' : this.i18n.t('audio.noTrack')
      button.setAttribute('aria-pressed', String(this.muted))
    }
  }

  private setPanel(panel: Panel): void {
    this.panel = panel
    for (const element of this.root.querySelectorAll<HTMLElement>('[data-panel]')) {
      const active = element.dataset.panel === panel
      element.classList.toggle('is-active', active)
      element.setAttribute('aria-hidden', String(!active))
    }
    this.root.dataset.activePanel = panel
    this.root.querySelector<HTMLElement>(`[data-panel="${panel}"] button:not([disabled]), [data-panel="${panel}"] input:not([disabled])`)?.focus({ preventScroll: true })
    this.refreshProfile()
  }

  private activePanel(): HTMLElement | null { return this.root.querySelector<HTMLElement>(`[data-panel="${this.panel}"]`) }

  private openHubWatch(): void { if (this.screen === 'hub') this.setHubPanel('watch') }

  private setHubPanel(panel: HubPanel): void {
    this.hubPanel = panel
    this.hub?.setWatchMenuOpen(panel !== 'closed')
    const avatarHost = this.root.querySelector<HTMLElement>('#avatar-host')
    const lockerPreview = this.root.querySelector<HTMLElement>('.locker-avatar-preview')
    if (panel === 'locker' && avatarHost && lockerPreview) lockerPreview.append(avatarHost)
    else if (this.avatarHostHome && avatarHost && avatarHost.parentElement !== this.avatarHostHome) this.avatarHostHome.prepend(avatarHost)
    this.root.querySelector<HTMLElement>('[data-screen="social-hub"]')?.classList.toggle('hub-menu-open', panel !== 'closed')
    for (const element of this.root.querySelectorAll<HTMLElement>('[data-hub-panel]')) {
      const active = element.dataset.hubPanel === panel
      element.classList.toggle('is-active', active)
      element.setAttribute('aria-hidden', String(!active))
    }
    this.root.dataset.activeHubPanel = panel
    this.refreshProfile()
    this.renderDoorDetails()
    if (panel !== 'closed') this.root.querySelector<HTMLElement>(`[data-hub-panel="${panel}"] button:not([disabled]), [data-hub-panel="${panel}"] input:not([disabled])`)?.focus({ preventScroll: true })
  }

  private renderDoorDetails(): void {
    const door = HUB_DOORS[this.selectedDoor] ?? HUB_DOORS[0]
    const title = this.root.querySelector<HTMLElement>('[data-role="door-title"]')
    const description = this.root.querySelector<HTMLElement>('[data-role="door-description"]')
    if (title) title.textContent = this.i18n.t(door.title)
    if (description) description.textContent = this.i18n.t(door.description)
  }

  private hubDoorButtons(): string {
    return HUB_DOORS.map((door, index) => `<button class="hub-door-row" data-action="hub-door-select" data-door-index="${index}" type="button"><span class="hub-door-number">0${index + 1}</span><span class="hub-door-copy"><strong data-i18n="${door.title}"></strong><small data-i18n="${door.description}"></small></span><span class="hub-door-arrow" aria-hidden="true">›</span></button>`).join('')
  }

  private translate(): void {
    for (const element of this.root.querySelectorAll<HTMLElement>('[data-i18n]')) element.textContent = this.i18n.t(element.dataset.i18n!)
    document.title = this.i18n.t('game.title')
    this.refreshProfile()
    this.updateMuteButton()
    this.renderLobby()
    this.renderAuth()
    this.renderDoorDetails()
  }

  private template(): string {
    return /* html */ `
<section class="screen screen-boot is-active" data-screen="boot" aria-labelledby="boot-title">
  <div class="boot-wallpaper" aria-hidden="true"></div><div class="boot-vignette" aria-hidden="true"></div>
  <main class="boot-layout"><img class="boot-logo" src="/images/room-rise-logo.png" alt="Room Rise" fetchpriority="high" decoding="async">
    <h1 id="boot-title" class="visually-hidden" data-i18n="boot.title"></h1>
    <div class="boot-progress-wrap"><div class="boot-progress-track" role="progressbar" aria-label="Device initialization" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0"><span class="boot-progress-fill"></span></div>
      <div class="boot-progress-readout"><span class="boot-status" role="status" aria-live="polite"></span><strong class="boot-percent">0%</strong></div></div>
    <small class="boot-copyright" data-i18n="startup.copyright"></small>
  </main>
</section>
<section class="screen screen-menu" data-screen="menu" aria-label="Room Rise main menu" aria-hidden="true">
  <div class="boot-wallpaper" aria-hidden="true"></div><div class="boot-vignette" aria-hidden="true"></div>
  <button class="mute-button" data-action="mute" type="button" aria-pressed="false" data-i18n="audio.mute"></button>
  <main class="menu-layout"><section class="avatar-stage" aria-label="Avatar preview">
    <div id="avatar-host" class="avatar-host"></div><p class="avatar-caption" data-i18n="menu.avatar"></p>
  </section><section class="menu-panels" aria-live="polite">
    <article class="menu-card panel is-active" data-panel="main" aria-hidden="false">
      <img class="menu-logo" src="/images/room-rise-logo.png" alt="Room Rise">
      <p class="local-label" data-i18n="profile.local"></p>
      <h1 class="active-name" data-role="active-name"></h1><span class="tier-pill" data-role="active-tier"></span>
      <p class="offline-note" data-role="offline-note"></p>
      <input id="avatar-model" type="file" accept=".glb,model/gltf-binary" hidden>
      <button class="primary-button" data-action="play" type="button" data-i18n="menu.play"></button>
      <button class="secondary-button" data-action="hub-online" type="button" data-i18n="watch.online"></button>
      <button class="secondary-button" data-action="switch" type="button" data-i18n="menu.switch"></button>
      <button class="text-button" data-action="auth-open" type="button" data-i18n="auth.open"></button>
      <button class="text-button" data-action="create-first" type="button" data-i18n="profile.add"></button>
      <small class="copyright" data-i18n="startup.copyright"></small>
    </article>
    <article class="menu-card panel" data-panel="switch" aria-hidden="true">
      <header class="panel-header"><button class="icon-button" data-action="back" type="button" aria-label="Back">‹</button><h2 data-i18n="profile.switchTitle"></h2><button class="icon-button add-button" data-action="add" type="button" aria-label="Add account">+</button></header>
      <div class="profile-list" data-role="profile-list"></div><p class="offline-note" data-i18n="profile.offlineNote"></p>
    </article>
    <article class="menu-card panel" data-panel="create" aria-hidden="true">
      <header class="panel-header"><button class="icon-button" data-action="back" type="button" aria-label="Back">‹</button><h2 data-i18n="profile.createTitle"></h2><span class="header-spacer"></span></header>
      <label class="field-label" for="username" data-i18n="profile.username"></label>
      <div class="username-row"><input id="username" type="text" autocomplete="off" maxlength="17" autocapitalize="none" spellcheck="false" placeholder="@SizzlingMouse"><button class="icon-button random-button" data-action="random" type="button" aria-label="Generate random username">↻</button></div>
      <label class="pin-toggle"><input id="use-pin" type="checkbox"><span data-i18n="profile.pinToggle"></span></label>
      <label class="pin-field" hidden for="new-pin"><span data-i18n="profile.pinLabel"></span><input id="new-pin" type="password" inputmode="numeric" autocomplete="new-password" maxlength="4" pattern="[0-9]{4}"></label>
      <fieldset class="tier-field"><legend data-i18n="profile.tierTitle"></legend><button class="tier-choice" data-action="tier" data-tier="under-9" type="button" aria-pressed="true"><strong data-i18n="tier.under-9"></strong><span data-i18n="tier.desc.under-9"></span></button><button class="tier-choice" data-action="tier" data-tier="9-12" type="button" aria-pressed="false"><strong data-i18n="tier.9-12"></strong><span data-i18n="tier.desc.9-12"></span></button><button class="tier-choice" data-action="tier" data-tier="13+" type="button" aria-pressed="false"><strong data-i18n="tier.13+"></strong><span data-i18n="tier.desc.13+"></span></button></fieldset>
      <p class="form-error" data-role="form-error" role="status"></p><button class="primary-button save-button" data-action="save-profile" type="button" data-i18n="profile.savePlay"></button><p class="offline-note" data-i18n="profile.localDisclaimer"></p>
    </article>
    <article class="menu-card panel small-panel" data-panel="auth" aria-hidden="true">
      <header class="panel-header"><button class="icon-button" data-action="back" type="button" aria-label="Back">‹</button><h2 data-i18n="auth.title"></h2><span></span></header>
      <p class="offline-note" data-role="auth-status" role="status"></p>
      <div data-role="auth-signup-fields"><label class="field-label" for="auth-username" data-i18n="auth.username"></label><div class="username-row"><input id="auth-username" type="text" autocomplete="nickname" maxlength="17" autocapitalize="none" spellcheck="false" placeholder="@SizzlingMouse"><button class="icon-button random-button" data-action="random-auth-username" type="button" aria-label="Generate random username">↻</button></div><label class="field-label" for="auth-confirm-password" data-i18n="auth.confirmPassword"></label><input id="auth-confirm-password" type="password" autocomplete="new-password"></div>
      <div data-role="auth-fields"><label class="field-label" for="auth-email" data-i18n="auth.email"></label><input id="auth-email" type="email" autocomplete="email"><label class="field-label" for="auth-password" data-i18n="auth.password"></label><input id="auth-password" type="password" autocomplete="current-password"></div>
      <label class="field-label" data-role="auth-new-password" hidden for="auth-new-password" data-i18n="auth.newPassword"></label><input id="auth-new-password" type="password" autocomplete="new-password" hidden>
      <p class="form-error" data-role="auth-message" role="status" aria-live="polite"></p>
      <button class="primary-button" data-action="auth-sign-in" type="button" data-i18n="auth.signIn"></button>
      <button class="secondary-button" data-action="auth-sign-up" type="button" data-i18n="auth.signUp"></button>
      <button class="text-button" data-action="auth-resend" type="button" data-i18n="auth.resendConfirmation"></button>
      <button class="text-button" data-action="auth-recover" type="button" data-i18n="auth.forgotPassword"></button>
      <button class="primary-button" data-action="auth-update-password" type="button" data-i18n="auth.updatePassword" hidden></button>
      <button class="text-button" data-action="auth-toggle" type="button"></button>
      <button class="text-button" data-action="auth-sign-out" type="button" data-i18n="auth.signOut"></button>
      <p class="offline-note" data-i18n="auth.note"></p>
    </article>
    <article class="menu-card panel small-panel" data-panel="pin" aria-hidden="true"><header class="panel-header"><button class="icon-button" data-action="back" type="button" aria-label="Back">‹</button><h2 data-i18n="profile.pinTitle"></h2><span></span></header><p class="active-name" data-role="pin-name"></p><label class="field-label" for="unlock-pin" data-i18n="profile.pinLabel"></label><input id="unlock-pin" type="password" inputmode="numeric" maxlength="4" autocomplete="current-password"><p class="form-error" data-role="pin-error" role="status"></p><button class="primary-button" data-action="pin-continue" type="button" data-i18n="profile.continue"></button></article>
    <article class="menu-card panel lobby-panel" data-panel="lobby" aria-hidden="true">
      <header class="panel-header"><button class="icon-button" data-action="back" type="button" aria-label="Back">‹</button><h2 data-i18n="menu.lobbyTitle"></h2><span class="header-spacer"></span></header>
      <p class="lobby-status" data-role="lobby-status" role="status" aria-live="polite"></p>
      <div class="lobby-join" data-role="lobby-join">
        <button class="primary-button" data-action="matchmaking-play" type="button" data-i18n="lobby.findPublic"></button>
        <p class="lobby-or" data-i18n="lobby.publicInfo"></p>
      </div>
      <div class="lobby-room" data-role="lobby-room" hidden>
        <div class="room-code-row"><span class="local-label" data-i18n="lobby.publicLabel"></span><span class="player-count" data-role="player-count"></span></div>
        <ul class="player-list" data-role="player-list"></ul>
        <p class="field-label" data-i18n="lobby.quickTitle"></p>
        <div class="chip-row">${this.lobbyButtons('quick', QUICK_CHAT_IDS)}</div>
        <p class="field-label" data-i18n="lobby.emoteTitle"></p>
        <div class="chip-row">${this.lobbyButtons('emote', EMOTE_IDS)}</div>
        <ol class="lobby-feed" data-role="lobby-feed" aria-live="polite"></ol>
        <button class="text-button" data-action="room-leave" type="button" data-i18n="lobby.leave"></button>
      </div>
      <p class="offline-note" data-i18n="menu.lobbyNote"></p>
    </article>
  </section></main>
  </section>
  <section class="social-hub" data-screen="social-hub" aria-label="Social hub" aria-hidden="true">
    <div class="hub-canvas-host" data-role="hub-canvas"></div>
    <div class="hub-hud"><div class="hub-title"><strong>THE COMMONS</strong><span data-i18n="hub.controls"></span></div><div class="hub-actions"><button class="secondary-button" data-action="hub-watch" type="button" data-i18n="watch.open"></button><button class="secondary-button" data-action="hub-online" type="button" data-i18n="watch.online"></button><button class="secondary-button" data-action="hub-exit" type="button" data-i18n="watch.returnMenu"></button></div><p class="hub-error" data-role="hub-error" role="status"></p></div>
    <div class="hub-reticle" aria-hidden="true">+</div>
    <div class="hub-watch-shade" aria-hidden="true"></div>
    <section class="hub-watch-panel watch-menu" data-hub-panel="watch" aria-hidden="true" aria-label="Room Rise watch menu">
      <header class="watch-heading"><div><span class="watch-mark">RR</span><div><p class="watch-eyebrow" data-i18n="watch.brand"></p><h2 data-i18n="watch.title"></h2></div></div><button class="icon-button" data-action="hub-close" type="button" data-i18n="watch.close" aria-label="Close watch menu"></button></header>
      <p class="watch-subtitle" data-i18n="watch.subtitle"></p>
      <button class="watch-action" data-action="hub-locker" type="button"><span class="watch-icon">◉</span><span><strong data-i18n="watch.locker"></strong><small data-i18n="watch.lockerHint"></small></span><b>›</b></button>
      <button class="watch-action" data-action="hub-doors" type="button"><span class="watch-icon">▣</span><span><strong data-i18n="watch.doors"></strong><small data-i18n="watch.doorsHint"></small></span><b>›</b></button>
      <button class="watch-action" data-action="hub-online" type="button"><span class="watch-icon">◎</span><span><strong data-i18n="watch.online"></strong><small data-i18n="watch.onlineHint"></small></span><b>›</b></button>
      <button class="watch-action" data-action="hub-settings" type="button"><span class="watch-icon">⚙</span><span><strong data-i18n="watch.settings"></strong><small data-i18n="watch.settingsHint"></small></span><b>›</b></button>
      <button class="watch-action watch-leave" data-action="hub-exit" type="button"><span class="watch-icon">↩</span><span><strong data-i18n="watch.returnMenu"></strong><small data-i18n="watch.returnHint"></small></span><b>›</b></button>
      <button class="watch-return" data-action="hub-close" type="button" data-i18n="watch.backToHub"></button>
      <small class="watch-controls" data-i18n="watch.inputHint"></small>
    </section>
    <section class="hub-watch-panel" data-hub-panel="locker" aria-hidden="true" aria-label="Locker room">
      <header class="watch-heading"><button class="icon-button" data-action="hub-back" type="button" aria-label="Back">‹</button><div><p class="watch-eyebrow" data-i18n="watch.brand"></p><h2 data-i18n="locker.title"></h2></div><span></span></header>
      <p class="watch-subtitle" data-i18n="locker.intro"></p><div class="locker-mirror"><div class="locker-avatar-preview"></div><strong data-role="locker-profile-name"></strong><small data-i18n="locker.mirror"></small></div>
      <div class="avatar-upload-controls"><button class="secondary-button avatar-upload-button" data-action="upload-avatar" type="button" data-i18n="avatar.upload"></button><button class="text-button avatar-reset-button" data-action="reset-avatar" type="button" data-i18n="avatar.resetButton"></button><p class="avatar-upload-status" data-role="avatar-upload-status" role="status" aria-live="polite"></p><small class="avatar-upload-note" data-i18n="avatar.localOnly"></small></div>
      <p class="locker-note" data-i18n="locker.scope"></p>
    </section>
    <section class="hub-watch-panel" data-hub-panel="doors" aria-hidden="true" aria-label="Activity doors">
      <header class="watch-heading"><button class="icon-button" data-action="hub-back" type="button" aria-label="Back">‹</button><div><p class="watch-eyebrow" data-i18n="watch.brand"></p><h2 data-i18n="doors.title"></h2></div><span></span></header>
      <p class="watch-subtitle" data-i18n="doors.intro"></p><div class="hub-door-list">${this.hubDoorButtons()}</div><p class="locker-note" data-i18n="doors.prototype"></p>
    </section>
    <section class="hub-watch-panel" data-hub-panel="activity" aria-hidden="true" aria-label="Activity door details">
      <header class="watch-heading"><button class="icon-button" data-action="hub-back" type="button" aria-label="Back">‹</button><div><p class="watch-eyebrow" data-i18n="watch.brand"></p><h2 data-role="door-title"></h2></div><span></span></header>
      <p class="watch-subtitle" data-role="door-description"></p><div class="door-preview-badge" data-i18n="doors.previewBadge"></div><p class="locker-note" data-i18n="doors.prototype"></p><button class="primary-button" data-action="hub-door-enter" type="button" data-i18n="doors.visit"></button>
    </section>
    <section class="hub-watch-panel" data-hub-panel="settings" aria-hidden="true" aria-label="Settings and controls">
      <header class="watch-heading"><button class="icon-button" data-action="hub-back" type="button" aria-label="Back">‹</button><div><p class="watch-eyebrow" data-i18n="watch.brand"></p><h2 data-i18n="watch.settings"></h2></div><span></span></header>
      <p class="watch-subtitle" data-i18n="settings.intro"></p><ul class="hub-settings-list"><li data-i18n="settings.move"></li><li data-i18n="settings.look"></li><li data-i18n="settings.interact"></li><li data-i18n="settings.watch"></li></ul><button class="watch-return" data-action="hub-close" type="button" data-i18n="watch.backToHub"></button>
    </section>
  </section>
  <section class="screen screen-hub-loading" data-screen="hub-loading" aria-label="Loading lobby" aria-hidden="true">
    <div class="boot-wallpaper" aria-hidden="true"></div><div class="boot-vignette" aria-hidden="true"></div>
    <main class="hub-loading-card"><img src="/images/room-rise-logo.png" alt="Room Rise" class="hub-loading-logo"><p class="hub-loading-kicker">ROOM RISE</p><h1>Getting the lobby ready</h1>
      <p class="hub-loading-tip" data-role="loading-tip" aria-live="polite"></p>
      <div class="boot-progress-wrap"><div class="boot-progress-track" data-role="hub-progress" role="progressbar" aria-label="Loading lobby" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0"><span class="boot-progress-fill"></span></div><div class="boot-progress-readout"><span class="boot-status" data-role="hub-loading-status" role="status" aria-live="polite">Preparing the room…</span><strong class="boot-percent" data-role="hub-percent">0%</strong></div></div>
    </main>
  </section>`
  }
}
