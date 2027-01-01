import type { Audio } from '../engine/audio'
import type { I18n } from '../engine/i18n'
import { ProfileStore, randomUsername, usernameError, type AgeTier } from '../engine/profiles'
import { AccountClient, validateEmail, validatePassword } from '../engine/account'
import { planSync } from '../engine/sync'
import { SOCIAL, type PrivacyKey, type PrivacySettings } from '../engine/social'
import type { SaveStore } from '../engine/save'
import { Avatar } from '../engine/avatar'
import { AvatarModelStore } from '../engine/avatar-models'
import { HubScene } from '../engine/hub'
import { EMOTE_IDS, QUICK_CHAT_IDS, RoomClient, normalizeRoomCode, serverTier, type EmoteId, type NetEvent, type QuickChatId } from '../engine/net'

export type BootStatusKey = 'boot.step.dom' | 'boot.step.fonts' | 'boot.step.artwork' | 'boot.step.pattern' | 'boot.step.audio' | 'boot.step.track' | 'boot.step.renderer' | 'boot.step.shaders'
type Panel = 'main' | 'switch' | 'create' | 'pin' | 'lobby' | 'account' | 'privacy'
type AccountMode = 'signin' | 'signup' | 'forgot' | 'reset'
const ACCOUNT_COPY: Record<AccountMode | 'signedin', { title: string; intro: string; submit: string }> = {
  signin: { title: 'Sign In', intro: 'Sign in with the parent or guardian email to restore profiles and cloud saves on this device.', submit: 'SIGN IN' },
  signup: { title: 'Create Parent Account', intro: 'A parent or guardian creates and manages this account with their own email. Never enter a child’s email address. Player names and age tiers are not identity or age verification.', submit: 'CREATE ACCOUNT' },
  forgot: { title: 'Reset Password', intro: 'Enter the parent or guardian email. If an account exists, we’ll send a link to choose a new password.', submit: 'SEND RESET LINK' },
  reset: { title: 'Choose a New Password', intro: 'Pick a new password for the parent account. You’ll stay signed in.', submit: 'SAVE NEW PASSWORD' },
  signedin: { title: 'Parent / Guardian Account', intro: 'Player profiles on this device are linked to this parent account. Avatar model files stay on this device.', submit: '' },
}
const PRIVACY_ROWS: { key: PrivacyKey; title: string }[] = [{ key: 'presence', title: 'Who can see I’m online' }, { key: 'requests', title: 'Who can send me friend requests' }, { key: 'invites', title: 'Who can invite me to play' }]
const PRIVACY_LABELS: Record<string, string> = { nobody: 'Nobody', friends: 'My friends', 'friends-of-friends': 'Friends and their friends', 'friend-code': 'People with my friend code', 'recent-players': 'People I’ve played with', anyone: 'Anyone' }
type HubPanel = 'closed' | 'watch' | 'locker' | 'doors' | 'activity' | 'settings'
type ArcadeGame = 'map' | 'target' | 'memory'
const HUB_DOORS = [
  { id: 'court', title: 'door.court.title', description: 'door.court.description' },
  { id: 'creative', title: 'door.creative.title', description: 'door.creative.description' },
  { id: 'puzzle', title: 'door.puzzle.title', description: 'door.puzzle.description' },
  { id: 'open-mic', title: 'door.openMic.title', description: 'door.openMic.description' },
]

export class Ui {
  screen: 'boot' | 'menu' | 'hub' | 'arcade' = 'boot'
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
  private lobbyMessage = ''
  private accountMessage = ''
  private accountMode: AccountMode = 'signin'
  private accountBusy = false
  private showResend = false
  private privacyMessage = ''
  private cloudSaveTimer = 0
  private arcadeGame: ArcadeGame = 'map'
  private arcadeScore = 0
  private arcadeTime = 30
  private arcadeTimer?: number
  private arcadeTarget = { x: 50, y: 50 }
  private memoryCards: { value: string; flipped: boolean; matched: boolean }[] = []
  private memoryPick: number | null = null
  private loadingTipTimer = 0
  private loadingTransitionTimer = 0
  private loadingProgressTimer = 0
  private hub?: HubScene

  constructor(private readonly i18n: I18n, private readonly profiles: ProfileStore, private readonly onReplay: () => void, private readonly account: AccountClient, private readonly save: SaveStore) {
    this.root = document.getElementById('ui')!
    this.root.innerHTML = this.template()
    this.net = new RoomClient(undefined, undefined, () => this.account.accessToken())
    this.avatarHostHome = this.root.querySelector<HTMLElement>('#avatar-host')?.parentElement ?? undefined
    this.root.addEventListener('click', event => { void this.onClick(event) })
    this.root.addEventListener('input', event => this.onInput(event))
    this.root.addEventListener('change', event => { void this.onChange(event) })
    this.i18n.onChange(() => this.translate())
    this.net.on(event => this.onNet(event))
    this.save.onChange(() => {
      if (!this.account.signedIn) return
      window.clearTimeout(this.cloudSaveTimer)
      this.cloudSaveTimer = window.setTimeout(() => { void this.syncCurrentSave() }, 1200)
    })
    this.root.addEventListener('keydown', event => {
      const id = (event.target as HTMLElement).id
      if ((event as KeyboardEvent).key !== 'Enter') return
      if (id === 'room-code') { event.preventDefault(); this.joinRoom() }
      else if (id === 'parent-email' || id === 'parent-password' || id === 'parent-password2') { event.preventDefault(); void this.submitAccount() }
      else if (id === 'rename-input') { event.preventDefault(); this.renameProfile() }
    })
    this.account.onChange(event => {
      if (event === 'expired') { this.accountMode = 'signin'; this.accountMessage = 'Your parent session ended. Sign in again to keep syncing. Profiles on this device are safe.' }
      else if (event === 'signed-out') this.accountMode = 'signin'
      else if (event === 'password-updated') this.accountMessage = 'Password updated.'
      this.renderAccount()
    })
    // Keep the parent session fresh and notice when it has ended.
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && this.account.signedIn) void this.account.accessToken() })
    window.setInterval(() => { if (this.account.signedIn) void this.account.accessToken() }, 5 * 60_000)
    const logo = this.root.querySelector<HTMLImageElement>('.boot-logo')!
    logo.addEventListener('error', () => { if (!logo.dataset.fallbackApplied) { logo.dataset.fallbackApplied = 'true'; logo.src = '/images/room-rise-logo-fallback.svg' } })
    this.translate()
    if (this.account.signedIn) {
      void this.syncAccountData().then(() => {
        this.accountMessage = 'Parent account restored. Cloud profiles are ready.'
        this.refreshProfile()
        this.renderAccount()
      }).catch(() => {
        this.accountMessage = 'Parent account restored, but cloud sync needs attention.'
        this.renderAccount()
      })
    }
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
    this.applyUrlResult()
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
    if (this.screen === 'arcade') {
      if (y < 0) this.arcadeFocus(-1); else if (y > 0) this.arcadeFocus(1)
      return
    }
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
    if (this.screen === 'arcade') { (document.activeElement as HTMLButtonElement)?.click(); return }
    if (this.screen !== 'menu' && !(this.screen === 'hub' && this.hubPanel !== 'closed')) return
    const active = document.activeElement
    if (active instanceof HTMLButtonElement) active.click()
  }

  goBack(): void {
    if (this.screen === 'arcade') { this.exitArcade(); return }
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
    else if (this.panel === 'switch' || this.panel === 'account' || this.panel === 'privacy') this.setPanel('main')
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
    else if (action === 'hub-arcade') this.openArcade()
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
    else if (action === 'back') this.goBack()
    else if (action === 'add') { this.createOrigin = 'switch'; this.resetForm(); this.setPanel('create') }
    else if (action === 'create-first') { this.createOrigin = 'main'; this.resetForm(); this.setPanel('create') }
    else if (action === 'random') this.root.querySelector<HTMLInputElement>('#username')!.value = `@${randomUsername()}`
    else if (action === 'tier') this.selectTier(button.dataset.tier as AgeTier)
    else if (action === 'save-profile') await this.saveProfile()
    else if (action === 'upload-avatar') this.root.querySelector<HTMLInputElement>('#avatar-model')!.click()
    else if (action === 'reset-avatar') await this.resetAvatar()
    else if (action === 'select-profile') await this.selectProfile(button.dataset.id ?? '')
    else if (action === 'pin-continue') await this.activatePendingProfile()
    else if (action === 'arcade-back') this.exitArcade()
    else if (action === 'arcade-start-target') this.startTargetGame()
    else if (action === 'arcade-start-memory') this.startMemoryGame()
    else if (action === 'arcade-target') this.hitArcadeTarget()
    else if (action === 'arcade-memory-card') this.flipMemoryCard(Number(button.dataset.index))
    else if (action === 'arcade-memory-reset') this.startMemoryGame()
    else if (action === 'arcade-target-reset') this.startTargetGame()
    else if (action === 'account-open') { this.accountMessage = ''; if (this.accountMode === 'reset' && !this.account.recoveryPending) this.accountMode = 'signin'; this.setPanel('account') }
    else if (action === 'account-submit') await this.submitAccount()
    else if (action === 'account-mode') { this.accountMode = (button.dataset.mode as AccountMode) ?? 'signin'; this.accountMessage = ''; this.showResend = false; this.renderAccount() }
    else if (action === 'account-resend') await this.resendConfirmation()
    else if (action === 'account-sync') await this.manualSync()
    else if (action === 'account-change-password') { this.accountMode = 'reset'; this.accountMessage = ''; this.renderAccount() }
    else if (action === 'account-logout') await this.logoutAccount()
    else if (action === 'toggle-password') this.togglePassword(button)
    else if (action === 'privacy-open') { this.privacyMessage = ''; this.setPanel('privacy') }
    else if (action === 'privacy-set') this.setPrivacy(button.dataset.key as PrivacyKey, button.dataset.value ?? '')
    else if (action === 'privacy-lock') this.toggleParentLock()
    else if (action === 'privacy-verify') await this.verifyParent()
    else if (action === 'rename-save') this.renameProfile()
  }

  private onInput(event: Event): void {
    const input = event.target as HTMLInputElement
    if (input.id === 'parent-email' || input.id === 'parent-password' || input.id === 'parent-password2') this.updateAccountHint()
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
      if (data) await this.avatar.setCustomModel(data, await this.avatarModels.getFileName(profileId))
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
      if (this.account.signedIn) {
        try { await this.account.saveProfile(saved.profile, this.save.data) }
        catch { errorBox.textContent = 'Saved on this device; cloud sync needs attention.' }
      }
    } catch (error) {
      errorBox.textContent = this.i18n.t(error instanceof Error && error.message === 'duplicate' ? 'profile.error.duplicate' : 'profile.error.storage')
    }
  }

  private field(selector: string): string { return this.root.querySelector<HTMLInputElement>(selector)?.value ?? '' }
  private clearField(selector: string): void { const input = this.root.querySelector<HTMLInputElement>(selector); if (input) input.value = '' }

  private accountView(): AccountMode | 'signedin' {
    return this.account.signedIn && this.accountMode !== 'reset' ? 'signedin' : this.accountMode
  }

  private async submitAccount(): Promise<void> {
    if (this.accountBusy) return
    const view = this.accountView()
    if (view === 'signup') await this.registerAccount()
    else if (view === 'signin') await this.loginAccount()
    else if (view === 'forgot') await this.forgotPassword()
    else if (view === 'reset') await this.resetPassword()
  }

  private async busy(task: () => Promise<void>): Promise<void> {
    if (this.accountBusy) return
    this.accountBusy = true
    this.accountMessage = ''
    this.renderAccount()
    try { await task() } finally { this.accountBusy = false; this.renderAccount() }
  }

  private async registerAccount(): Promise<void> {
    const email = this.field('#parent-email'), password = this.field('#parent-password'), confirm = this.field('#parent-password2')
    const problem = validateEmail(email) ?? validatePassword(password, email) ?? (password !== confirm ? 'The two passwords don’t match.' : null)
    if (problem) { this.accountMessage = problem; this.renderAccount(); return }
    await this.busy(async () => {
      try {
        const result = await this.account.signUp(email, password)
        this.clearField('#parent-password'); this.clearField('#parent-password2')
        if (result.confirmationRequired) {
          this.accountMode = 'signin'; this.showResend = true
          this.accountMessage = 'Almost done. We sent a confirmation link to that email address. Open it, then come back and sign in. Check spam if it doesn’t arrive.'
        } else {
          this.accountMessage = 'Parent account created.'
          await this.syncAfterSignIn()
        }
      } catch (error) { this.accountMessage = error instanceof Error ? error.message : 'Account creation failed.' }
    })
  }

  private async loginAccount(): Promise<void> {
    const email = this.field('#parent-email'), password = this.field('#parent-password')
    const problem = validateEmail(email) ?? (password ? null : 'Enter the password.')
    if (problem) { this.accountMessage = problem; this.renderAccount(); return }
    const keep = this.root.querySelector<HTMLInputElement>('#keep-signed-in')?.checked ?? false
    await this.busy(async () => {
      try {
        await this.account.signIn(email, password, keep)
        this.clearField('#parent-password')
        this.showResend = false
        await this.syncAfterSignIn()
      } catch (error) {
        this.accountMessage = error instanceof Error ? error.message : 'Sign-in failed.'
        this.showResend = /confirm the email/i.test(this.accountMessage)
      }
    })
  }

  private async syncAfterSignIn(): Promise<void> {
    try {
      await this.syncAccountData()
      this.accountMessage = `${this.accountMessage ? `${this.accountMessage} ` : ''}Signed in. Player profiles are in sync.`.trim()
    } catch {
      this.accountMessage = 'Signed in, but cloud sync needs attention. Profiles on this device are safe; it will retry on the next save.'
    }
    this.refreshProfile()
    await this.loadActiveAvatar()
  }

  private async forgotPassword(): Promise<void> {
    const email = this.field('#parent-email')
    const problem = validateEmail(email)
    if (problem) { this.accountMessage = problem; this.renderAccount(); return }
    await this.busy(async () => {
      try {
        await this.account.requestPasswordReset(email)
        this.accountMessage = 'If that email has a Room Rise parent account, a reset link is on its way. It can take a few minutes. Check spam too.'
      } catch (error) { this.accountMessage = error instanceof Error ? error.message : 'Couldn’t send the reset email.' }
    })
  }

  private async resetPassword(): Promise<void> {
    const password = this.field('#parent-password'), confirm = this.field('#parent-password2')
    const problem = validatePassword(password, this.account.email) ?? (password !== confirm ? 'The two passwords don’t match.' : null)
    if (problem) { this.accountMessage = problem; this.renderAccount(); return }
    await this.busy(async () => {
      try {
        await this.account.updatePassword(password)
        this.clearField('#parent-password'); this.clearField('#parent-password2')
        this.accountMode = 'signin'
        this.accountMessage = 'Password updated. You’re signed in.'
        await this.syncAfterSignIn()
      } catch (error) { this.accountMessage = error instanceof Error ? error.message : 'Couldn’t update the password.' }
    })
  }

  private async resendConfirmation(): Promise<void> {
    const email = this.field('#parent-email')
    const problem = validateEmail(email)
    if (problem) { this.accountMessage = problem; this.renderAccount(); return }
    await this.busy(async () => {
      try { await this.account.resendConfirmation(email); this.accountMessage = 'Sent again. Check the inbox (and spam) for the confirmation link.' }
      catch (error) { this.accountMessage = error instanceof Error ? error.message : 'Couldn’t resend the email.' }
    })
  }

  private async logoutAccount(): Promise<void> {
    try { await this.account.signOut(); this.accountMessage = 'Signed out. Local profiles remain on this device.' }
    catch { this.accountMessage = 'Signed out on this device. The remote session will expire on its own.' }
    this.accountMode = 'signin'
    this.renderAccount()
  }

  private async manualSync(): Promise<void> {
    await this.busy(async () => { await this.syncAfterSignIn() })
  }

  private togglePassword(button: HTMLElement): void {
    const input = this.root.querySelector<HTMLInputElement>(`#${button.dataset.target ?? ''}`)
    if (!input) return
    const show = input.type === 'password'
    input.type = show ? 'text' : 'password'
    button.setAttribute('aria-pressed', String(show))
    button.textContent = show ? 'Hide' : 'Show'
  }

  private updateAccountHint(): void {
    const hint = this.root.querySelector<HTMLElement>('[data-role="account-hint"]')
    if (!hint) return
    const view = this.accountView()
    if (view !== 'signup' && view !== 'reset') { hint.textContent = ''; return }
    const password = this.field('#parent-password'), confirm = this.field('#parent-password2')
    if (!password) { hint.textContent = ''; return }
    const problem = validatePassword(password, view === 'signup' ? this.field('#parent-email') : this.account.email)
    hint.textContent = problem ?? (confirm && confirm !== password ? 'The two passwords don’t match yet.' : confirm ? 'Passwords match.' : 'Good password. Type it again to confirm.')
  }

  private applyUrlResult(): void {
    const result = this.account.urlResult
    if (result.kind === 'none') return
    this.account.urlResult = { kind: 'none' }
    if (result.kind === 'recovery') { this.accountMode = 'reset'; this.accountMessage = 'Choose a new password for the parent account.' }
    else if (result.kind === 'signup-confirmed') { this.accountMode = 'signin'; this.accountMessage = 'Email confirmed. You’re signed in.' }
    else { this.accountMode = 'signin'; this.accountMessage = result.message }
    this.setPanel('account')
  }

  /** Merge-based sync: never replaces real progress with defaults, never loses local data if the network fails. */
  private async syncAccountData(): Promise<void> {
    const remote = await this.account.listProfiles()
    const plan = planSync({ local: this.profiles.profiles, remote, save: this.save.data, activeId: this.profiles.activeId })
    for (const row of plan.imports) this.profiles.importCloud({ id: row.id, username: row.username, tier: row.age_tier })
    if (plan.nextLocalSave) this.save.update(plan.nextLocalSave)
    let failed = 0
    for (const push of plan.pushes) {
      try { await this.account.saveProfile(push.profile, push.save) } catch { failed += 1 }
    }
    if (failed) throw new Error(`${failed} profile(s) didn’t upload`)
  }

  private async syncCurrentSave(): Promise<void> {
    if (!this.account.signedIn || this.accountBusy) return
    try { await this.syncAccountData(); this.accountMessage = 'Cloud save is up to date.' }
    catch { this.accountMessage = 'Changes are saved locally; cloud sync will retry after the next sign-in or save.' }
    this.renderAccount()
  }

  private renderAccount(): void {
    const view = this.accountView()
    const panel = this.root.querySelector<HTMLElement>('[data-panel="account"]')
    if (!panel) return
    for (const element of panel.querySelectorAll<HTMLElement>('[data-modes]')) element.hidden = !(element.dataset.modes ?? '').split(' ').includes(view)
    const copy = ACCOUNT_COPY[view]
    const set = (role: string, text: string) => { const el = panel.querySelector<HTMLElement>(`[data-role="${role}"]`); if (el) el.textContent = text }
    set('account-title', copy.title); set('account-intro', copy.intro); set('account-submit-label', copy.submit)
    const status = panel.querySelector<HTMLElement>('[data-role="account-status"]')
    if (status) {
      status.textContent = this.accountBusy ? 'Working…'
        : this.account.signedIn && view === 'signedin' ? `Signed in as ${this.account.email}. ${this.accountMessage}`.trim()
        : this.accountMessage || (this.account.configured ? '' : 'Parent accounts aren’t switched on in this build yet. The app needs the public Supabase URL and publishable key.')
    }
    panel.setAttribute('aria-busy', String(this.accountBusy))
    for (const button of panel.querySelectorAll<HTMLButtonElement>('button[data-action^="account-"]:not([data-action="account-mode"])')) button.disabled = this.accountBusy || !this.account.configured
    const resend = panel.querySelector<HTMLElement>('[data-action="account-resend"]')
    if (resend) resend.hidden = !(this.showResend && view === 'signin')
    const remember = this.root.querySelector<HTMLInputElement>('#keep-signed-in')
    if (remember && view !== 'signin') remember.checked = this.account.keepSignedIn
    const pw = this.root.querySelector<HTMLInputElement>('#parent-password')
    if (pw) pw.autocomplete = view === 'signin' ? 'current-password' : 'new-password'
    this.updateAccountHint()
    this.renderPrivacy()
  }

  /* ── name & privacy: players manage their own handle and privacy inside their tier's limits ── */
  private renameProfile(): void {
    const profile = this.profiles.active
    if (!profile) return
    const result = this.profiles.rename(profile.id, this.field('#rename-input'))
    if (!result.ok) {
      this.privacyMessage = result.reason === 'duplicate' ? this.i18n.t('profile.error.duplicate') : result.reason === 'missing' ? '' : this.i18n.t(`profile.error.${result.reason}`)
    } else {
      this.privacyMessage = result.persisted ? 'Name saved.' : this.i18n.t('profile.storage.warning')
      this.avatar?.setUsername(result.username)
      this.refreshProfile()
      if (this.account.signedIn) void this.syncAccountData().catch(() => { this.privacyMessage = 'Name saved on this device; cloud sync will retry.'; this.renderPrivacy() })
    }
    this.renderPrivacy()
  }

  /** A parent is "present" only right after re-entering the parent password, so a signed-in device left with a child doesn't unlock parent controls. */
  private parentUntil = 0
  private parentVerified(): boolean { return this.account.signedIn && Date.now() < this.parentUntil }

  private async verifyParent(): Promise<void> {
    const password = this.field('#parent-recheck')
    if (!password) { this.privacyMessage = 'Enter the parent password.'; this.renderPrivacy(); return }
    const ok = await this.account.confirmPassword(password)
    this.clearField('#parent-recheck')
    this.parentUntil = ok ? Date.now() + 2 * 60_000 : 0
    this.privacyMessage = ok ? 'Parent controls are open for 2 minutes.' : 'That password didn’t match.'
    this.renderPrivacy()
  }

  private setPrivacy(key: PrivacyKey, value: string): void {
    const profile = this.profiles.active
    if (!profile || !PRIVACY_ROWS.some(row => row.key === key)) return
    const result = this.profiles.updatePrivacy(profile.id, { [key]: value } as Partial<PrivacySettings>, { parentPresent: this.parentVerified() })
    this.privacyMessage = result.refused[0]?.text ?? 'Saved.'
    this.renderPrivacy()
  }

  private toggleParentLock(): void {
    const profile = this.profiles.active
    if (!profile || !this.parentVerified()) { this.privacyMessage = 'Enter the parent password first.'; this.renderPrivacy(); return }
    const locked = this.profiles.locksFor(profile.id).length > 0
    this.profiles.updatePrivacy(profile.id, {}, { parentPresent: true, ...(locked ? { unlock: ['presence', 'requests', 'invites'] as PrivacyKey[] } : { lock: ['presence', 'requests', 'invites'] as PrivacyKey[] }) })
    this.privacyMessage = locked ? 'Unlocked. This player can change their own privacy choices.' : 'Locked. Only the parent account can change these choices.'
    this.renderPrivacy()
  }

  private renderPrivacy(): void {
    const panel = this.root.querySelector<HTMLElement>('[data-panel="privacy"]')
    const profile = this.profiles.active
    if (!panel) return
    const tier = profile?.tier
    const intro = !profile ? 'Create a player first, then you can manage its name and privacy here.'
      : tier === 'under-9' ? 'A grown-up manages this account. You still choose your name and look. Your grown-up decides who you can talk to online, so you play offline for now.'
      : tier === '9-12' ? 'You’re in charge of your name, look and privacy choices. In online lobbies you can use Quick-Chat and emotes. Strangers can’t message you directly. That keeps everyone safe, you included.'
      : 'You manage your name, look and privacy choices.'
    const set = (role: string, text: string) => { const el = panel.querySelector<HTMLElement>(`[data-role="${role}"]`); if (el) el.textContent = text }
    set('privacy-intro', intro); set('privacy-status', this.privacyMessage)
    set('privacy-soon', 'Friends are coming soon. Your choices are saved now and will apply as soon as friends launch. They stay on this device for now.')
    const rename = panel.querySelector<HTMLInputElement>('#rename-input')
    if (rename && profile && document.activeElement !== rename && !rename.value) rename.value = profile.username
    const rows = panel.querySelector<HTMLElement>('[data-role="privacy-rows"]')
    if (rows) {
      rows.replaceChildren()
      if (profile && tier) {
        const current = this.profiles.privacyFor(profile.id), locks = this.profiles.locksFor(profile.id)
        for (const row of PRIVACY_ROWS) {
          const group = document.createElement('div')
          group.className = 'privacy-row'
          const label = document.createElement('span')
          label.className = 'field-label'
          label.textContent = locks.includes(row.key) ? `${row.title} (locked by a parent)` : row.title
          const chips = document.createElement('div')
          chips.className = 'chip-row'
          for (const value of SOCIAL[tier].privacyRange[row.key] as string[]) {
            const chip = document.createElement('button')
            chip.type = 'button'
            chip.className = 'chip-button'
            chip.dataset.action = 'privacy-set'
            chip.dataset.key = row.key
            chip.dataset.value = value
            chip.setAttribute('aria-pressed', String(current[row.key] === value))
            chip.textContent = PRIVACY_LABELS[value] ?? value
            chips.append(chip)
          }
          group.append(label, chips)
          rows.append(group)
        }
      }
    }
    const parent = panel.querySelector<HTMLElement>('[data-role="privacy-parent"]')
    if (parent) {
      parent.hidden = !(this.account.signedIn && tier === 'under-9' && profile)
      const lockButton = parent.querySelector<HTMLElement>('[data-action="privacy-lock"]')
      if (lockButton && profile) lockButton.textContent = this.profiles.locksFor(profile.id).length ? 'Unlock these choices' : 'Lock these choices'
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
      if (event.code === 'AUTH_REQUIRED' || event.code === 'CONNECT_FAILED' || event.code === 'CONNECTION_LOST') { this.lobbyMessage = this.i18n.t('lobby.notConnected')
      } else {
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
    this.renderAccount()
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

  private openArcade(): void {
    this.setHubPanel('closed')
    this.screen = 'arcade'
    this.root.querySelector<HTMLElement>('[data-screen="social-hub"]')?.classList.remove('is-active')
    this.root.querySelector<HTMLElement>('[data-screen="social-hub"]')?.setAttribute('aria-hidden', 'true')
    this.root.querySelector<HTMLElement>('[data-screen="arcade"]')?.classList.add('is-active')
    this.root.querySelector<HTMLElement>('[data-screen="arcade"]')?.setAttribute('aria-hidden', 'false')
    this.root.dataset.activeScreen = 'arcade'
    this.arcadeGame = 'map'; this.stopArcadeTimer(); this.renderArcade()
  }

  private exitArcade(): void {
    this.stopArcadeTimer()
    this.root.querySelector<HTMLElement>('[data-screen="arcade"]')?.classList.remove('is-active')
    this.root.querySelector<HTMLElement>('[data-screen="arcade"]')?.setAttribute('aria-hidden', 'true')
    this.root.querySelector<HTMLElement>('[data-screen="social-hub"]')?.classList.add('is-active')
    this.root.querySelector<HTMLElement>('[data-screen="social-hub"]')?.setAttribute('aria-hidden', 'false')
    this.screen = 'hub'; this.root.dataset.activeScreen = 'hub'; this.setHubPanel('closed')
  }

  private arcadeFocus(direction: number): void {
    const buttons = [...this.root.querySelectorAll<HTMLButtonElement>('[data-screen="arcade"] button:not([disabled])')].filter(button => !button.closest('[hidden]'))
    if (!buttons.length) return
    const current = buttons.indexOf(document.activeElement as HTMLButtonElement)
    buttons[(current + direction + buttons.length) % buttons.length].focus({ preventScroll: true })
  }

  private startTargetGame(): void {
    this.stopArcadeTimer(); this.arcadeGame = 'target'; this.arcadeScore = 0; this.arcadeTime = 30; this.moveArcadeTarget(); this.renderArcade()
    this.arcadeTimer = window.setInterval(() => { this.arcadeTime -= 1; if (this.arcadeTime <= 0) this.stopArcadeTimer(); this.renderArcade() }, 1000)
  }

  private hitArcadeTarget(): void { if (this.arcadeTime > 0) { this.arcadeScore += 1; this.moveArcadeTarget(); this.renderArcade() } }
  private moveArcadeTarget(): void { this.arcadeTarget = { x: 12 + Math.random() * 76, y: 12 + Math.random() * 68 } }

  private startMemoryGame(): void {
    this.stopArcadeTimer(); this.arcadeGame = 'memory'; this.arcadeScore = 0; this.memoryPick = null
    this.memoryCards = ['◆', '●', '▲', '✦', '◆', '●', '▲', '✦'].sort(() => Math.random() - .5).map(value => ({ value, flipped: false, matched: false }))
    this.renderArcade()
  }

  private flipMemoryCard(index: number): void {
    const card = this.memoryCards[index]
    if (!card || card.flipped || card.matched || this.memoryPick !== null) return
    card.flipped = true
    if (this.memoryPick === null) { this.memoryPick = index; this.renderArcade(); return }
    const first = this.memoryCards[this.memoryPick]
    if (first.value === card.value) { first.matched = true; card.matched = true; this.arcadeScore += 1; this.memoryPick = null; this.renderArcade(); return }
    const previous = this.memoryPick; this.memoryPick = null; this.renderArcade()
    window.setTimeout(() => { this.memoryCards[previous].flipped = false; card.flipped = false; this.renderArcade() }, 650)
  }

  private stopArcadeTimer(): void { if (this.arcadeTimer !== undefined) { window.clearInterval(this.arcadeTimer); this.arcadeTimer = undefined } }

  private renderArcade(): void {
    const world = this.root.querySelector<HTMLElement>('[data-screen="arcade"]')
    if (!world) return
    const map = world.querySelector<HTMLElement>('[data-role="arcade-map"]')
    const target = world.querySelector<HTMLElement>('[data-role="arcade-target-game"]')
    const memory = world.querySelector<HTMLElement>('[data-role="arcade-memory-game"]')
    if (!map || !target || !memory) return
    map.hidden = this.arcadeGame !== 'map'; target.hidden = this.arcadeGame !== 'target'; memory.hidden = this.arcadeGame !== 'memory'
    if (this.arcadeGame === 'target') {
      target.querySelector<HTMLElement>('[data-role="arcade-score"]')!.textContent = `${this.arcadeScore}`
      target.querySelector<HTMLElement>('[data-role="arcade-time"]')!.textContent = `${this.arcadeTime}s`
      const button = target.querySelector<HTMLButtonElement>('[data-action="arcade-target"]')!
      button.hidden = this.arcadeTime <= 0; button.style.left = `${this.arcadeTarget.x}%`; button.style.top = `${this.arcadeTarget.y}%`
      target.querySelector<HTMLElement>('[data-role="arcade-target-over"]')!.hidden = this.arcadeTime > 0
    }
    if (this.arcadeGame === 'memory') {
      memory.querySelector<HTMLElement>('[data-role="arcade-memory-score"]')!.textContent = `${this.arcadeScore}/4`
      const grid = memory.querySelector<HTMLElement>('[data-role="memory-grid"]')!
      grid.replaceChildren(...this.memoryCards.map((card, index) => { const button = document.createElement('button'); button.type = 'button'; button.dataset.action = 'arcade-memory-card'; button.dataset.index = String(index); button.className = `memory-card${card.flipped || card.matched ? ' is-flipped' : ''}${card.matched ? ' is-matched' : ''}`; button.textContent = card.flipped || card.matched ? card.value : '?'; return button }))
    }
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
    this.renderDoorDetails()
    this.renderAccount()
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
      <input id="avatar-model" type="file" accept=".glb,.gltf,.obj,.fbx,.stl,.ply,.dae,model/gltf-binary,model/gltf+json,model/obj,model/stl,application/octet-stream" hidden>
      <button class="primary-button" data-action="play" type="button" data-i18n="menu.play"></button>
      <button class="secondary-button" data-action="hub-online" type="button" data-i18n="watch.online"></button>
      <button class="secondary-button" data-action="account-open" type="button">Parent / Guardian Account</button>
      <button class="secondary-button" data-action="privacy-open" type="button">Name &amp; Privacy</button>
      <button class="secondary-button" data-action="switch" type="button" data-i18n="menu.switch"></button>
      <button class="text-button" data-action="create-first" type="button" data-i18n="profile.add"></button>
      <small class="copyright" data-i18n="startup.copyright"></small>
    </article>
    <article class="menu-card panel account-panel" data-panel="account" aria-hidden="true">
      <header class="panel-header"><button class="icon-button" data-action="back" type="button" aria-label="Back">‹</button><h2 data-role="account-title">Parent / Guardian Account</h2><span class="header-spacer"></span></header>
      <p class="offline-note" data-role="account-intro"></p>
      <label class="field-label" for="parent-email" data-modes="signin signup forgot">Parent / guardian email</label><input id="parent-email" type="email" autocomplete="email" inputmode="email" autocapitalize="none" spellcheck="false" maxlength="254" placeholder="parent@example.com" data-modes="signin signup forgot">
      <label class="field-label" for="parent-password" data-modes="signin signup reset">Password</label>
      <div class="password-row" data-modes="signin signup reset"><input id="parent-password" type="password" autocomplete="current-password" minlength="10" maxlength="128"><button class="chip-button" data-action="toggle-password" data-target="parent-password" type="button" aria-pressed="false" aria-label="Show or hide password">Show</button></div>
      <label class="field-label" for="parent-password2" data-modes="signup reset">Confirm password</label>
      <div class="password-row" data-modes="signup reset"><input id="parent-password2" type="password" autocomplete="new-password" minlength="10" maxlength="128"><button class="chip-button" data-action="toggle-password" data-target="parent-password2" type="button" aria-pressed="false" aria-label="Show or hide password">Show</button></div>
      <small class="offline-note" data-role="account-hint" aria-live="polite" data-modes="signup reset"></small>
      <label class="pin-toggle" data-modes="signin"><input id="keep-signed-in" type="checkbox"><span>Keep me signed in on this device (only on a device you trust)</span></label>
      <p class="form-error" data-role="account-status" role="status" aria-live="polite"></p>
      <button class="primary-button" data-action="account-submit" type="button" data-modes="signin signup forgot reset"><span data-role="account-submit-label"></span></button>
      <button class="text-button" data-action="account-mode" data-mode="forgot" type="button" data-modes="signin">Forgot password?</button>
      <button class="text-button" data-action="account-mode" data-mode="signup" type="button" data-modes="signin">Create a parent account</button>
      <button class="text-button" data-action="account-mode" data-mode="signin" type="button" data-modes="signup forgot reset">Back to sign in</button>
      <button class="text-button" data-action="account-resend" type="button" hidden>Resend confirmation email</button>
      <button class="secondary-button" data-action="account-sync" type="button" data-modes="signedin">Sync now</button>
      <button class="secondary-button" data-action="account-change-password" type="button" data-modes="signedin">Change password</button>
      <button class="text-button" data-action="account-logout" type="button" data-modes="signedin">Sign out</button>
      <small class="offline-note" data-modes="signin signup">Email confirmation is required when enabled in Supabase. Before public launch, add a reviewed privacy notice and a verifiable parental-consent process. Avatar model files remain local in this version.</small>
    </article>
    <article class="menu-card panel privacy-panel" data-panel="privacy" aria-hidden="true">
      <header class="panel-header"><button class="icon-button" data-action="back" type="button" aria-label="Back">‹</button><h2>Name &amp; Privacy</h2><span class="header-spacer"></span></header>
      <p class="offline-note" data-role="privacy-intro"></p>
      <label class="field-label" for="rename-input">My username</label>
      <div class="username-row"><input id="rename-input" type="text" maxlength="17" autocomplete="off" autocapitalize="none" spellcheck="false"><button class="icon-button" data-action="rename-save" type="button" aria-label="Save username">✓</button></div>
      <div data-role="privacy-rows"></div>
      <div class="privacy-parent" data-role="privacy-parent" hidden><label class="field-label" for="parent-recheck">Parent password (for parents only)</label><div class="password-row"><input id="parent-recheck" type="password" autocomplete="current-password" maxlength="128"><button class="chip-button" data-action="privacy-verify" type="button">Unlock</button></div><button class="secondary-button" data-action="privacy-lock" type="button">Lock these choices</button></div>
      <p class="form-error" data-role="privacy-status" role="status" aria-live="polite"></p>
      <small class="offline-note" data-role="privacy-soon"></small>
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
      <button class="watch-action watch-arcade" data-action="hub-arcade" type="button"><span class="watch-icon">✦</span><span><strong data-i18n="watch.arcade"></strong><small data-i18n="watch.arcadeHint"></small></span><b>›</b></button>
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
  <section class="screen arcade-world" data-screen="arcade" aria-label="Arcade World" aria-hidden="true">
    <div class="arcade-sky" aria-hidden="true"><span class="arcade-orb orb-one"></span><span class="arcade-orb orb-two"></span><span class="arcade-grid"></span></div>
    <main class="arcade-shell">
      <header class="arcade-header"><div><p class="arcade-eyebrow" data-i18n="arcade.eyebrow"></p><h1 data-i18n="arcade.title"></h1><p data-i18n="arcade.subtitle"></p></div><button class="secondary-button" data-action="arcade-back" type="button" data-i18n="arcade.back"></button></header>
      <section class="arcade-map" data-role="arcade-map"><div class="arcade-map-sign"><span>RR</span><strong data-i18n="arcade.mapTitle"></strong><small data-i18n="arcade.mapHint"></small></div><div class="arcade-portals"><button class="arcade-portal portal-target" data-action="arcade-start-target" type="button"><span>01</span><strong data-i18n="arcade.targetTitle"></strong><small data-i18n="arcade.targetHint"></small></button><button class="arcade-portal portal-memory" data-action="arcade-start-memory" type="button"><span>02</span><strong data-i18n="arcade.memoryTitle"></strong><small data-i18n="arcade.memoryHint"></small></button></div><p class="arcade-local-note" data-i18n="arcade.localNote"></p></section>
      <section class="arcade-game-card" data-role="arcade-target-game" hidden><header class="arcade-game-heading"><button class="icon-button" data-action="arcade-back" type="button" aria-label="Back">‹</button><div><p class="arcade-eyebrow" data-i18n="arcade.targetKicker"></p><h2 data-i18n="arcade.targetTitle"></h2></div><span></span></header><div class="arcade-score-row"><span><small data-i18n="arcade.score"></small><strong data-role="arcade-score">0</strong></span><span><small data-i18n="arcade.time"></small><strong data-role="arcade-time">30s</strong></span></div><div class="target-arena"><button class="target-dot" data-action="arcade-target" type="button" aria-label="Hit target"></button><div class="arcade-game-over" data-role="arcade-target-over" hidden><strong data-i18n="arcade.targetDone"></strong><button class="primary-button" data-action="arcade-target-reset" type="button" data-i18n="arcade.playAgain"></button></div></div><p class="arcade-game-tip" data-i18n="arcade.targetTip"></p></section>
      <section class="arcade-game-card" data-role="arcade-memory-game" hidden><header class="arcade-game-heading"><button class="icon-button" data-action="arcade-back" type="button" aria-label="Back">‹</button><div><p class="arcade-eyebrow" data-i18n="arcade.memoryKicker"></p><h2 data-i18n="arcade.memoryTitle"></h2></div><span></span></header><div class="arcade-score-row"><span><small data-i18n="arcade.matches"></small><strong data-role="arcade-memory-score">0/4</strong></span><button class="text-button" data-action="arcade-memory-reset" type="button" data-i18n="arcade.restart"></button></div><div class="memory-grid" data-role="memory-grid"></div><p class="arcade-game-tip" data-i18n="arcade.memoryTip"></p></section>
    </main>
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
