import type { Audio } from '../engine/audio'
import type { I18n } from '../engine/i18n'
import { ProfileStore, randomUsername, usernameError, type AgeTier } from '../engine/profiles'
import { Avatar } from '../engine/avatar'
import { AvatarModelStore } from '../engine/avatar-models'
import { HubScene } from '../engine/hub'
import { EMOTE_IDS, QUICK_CHAT_IDS, RoomClient, normalizeRoomCode, serverTier, type EmoteId, type NetEvent, type QuickChatId } from '../engine/net'

export type BootStatusKey = 'boot.step.dom' | 'boot.step.fonts' | 'boot.step.artwork' | 'boot.step.pattern' | 'boot.step.audio' | 'boot.step.track' | 'boot.step.renderer' | 'boot.step.shaders'
type Panel = 'main' | 'switch' | 'create' | 'pin' | 'lobby'

export class Ui {
  screen: 'boot' | 'menu' = 'boot'
  private panel: Panel = 'main'
  private createOrigin: 'main' | 'switch' = 'main'
  private avatar?: Avatar
  private audio?: Audio
  private musicAvailable = false
  private muted = false
  private pendingProfileId = ''
  private focusAt = 0
  private lastDirectionAt = 0
  private readonly root: HTMLElement
  private readonly avatarModels = new AvatarModelStore()
  private readonly net = new RoomClient()
  private lobbyMessage = ''
  private loadingTipTimer = 0
  private loadingTransitionTimer = 0
  private loadingProgressTimer = 0
  private hub?: HubScene

  constructor(private readonly i18n: I18n, private readonly profiles: ProfileStore, private readonly onReplay: () => void) {
    this.root = document.getElementById('ui')!
    this.root.innerHTML = this.template()
    this.root.addEventListener('click', event => { void this.onClick(event) })
    this.root.addEventListener('input', event => this.onInput(event))
    this.root.addEventListener('change', event => { void this.onChange(event) })
    this.i18n.onChange(() => this.translate())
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
    const now = performance.now()
    if ((!x && !y) || now - this.lastDirectionAt < 190) return
    this.lastDirectionAt = now
    const all = this.activePanel()?.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled])')
    const items = all ? Array.from(all).filter(item => !item.closest('[hidden]')) : []
    if (!items.length) return
    const current = items.indexOf(document.activeElement as HTMLElement)
    const step = x > 0 || y < 0 ? 1 : -1
    this.focusAt = (current < 0 ? 0 : current + step + items.length) % items.length
    items[this.focusAt].focus({ preventScroll: true })
  }

  confirmFocused(): void {
    if (this.screen !== 'menu') return
    const active = document.activeElement
    if (active instanceof HTMLButtonElement) active.click()
  }

  goBack(): void {
    if (this.screen !== 'menu') return
    if (this.panel === 'lobby') { this.net.leave(); this.setPanel('main') }
    else if (this.panel === 'pin') this.setPanel('switch')
    else if (this.panel === 'create') this.setPanel(this.createOrigin)
    else if (this.panel === 'switch') this.setPanel('main')
  }

  private async onClick(event: Event): Promise<void> {
    const target = event.target as HTMLElement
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
    this.root.querySelector<HTMLElement>('[data-role="active-name"]')!.textContent = profile ? `@${profile.username}` : this.i18n.t('profile.noActive')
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
    this.root.querySelector<HTMLElement>('[data-screen="social-hub"]')?.classList.remove('is-active')
    this.root.querySelector<HTMLElement>('[data-screen="menu"]')?.classList.add('is-active')
    this.root.dataset.activeScreen = 'menu'
    this.audio?.play('whoosh')
    const loading = this.root.querySelector<HTMLElement>('[data-screen="hub-loading"]')
    if (!loading) { this.openLobby(); return }
    loading.classList.add('is-active')
    loading.setAttribute('aria-hidden', 'false')
    const tips = [
      'Create a room or enter a code to join friends.',
      'Use quick chat and emotes to say hello in the lobby.',
      'Room Rise keeps your profile and avatar on this device.',
      'You can play offline; online rooms need a connection.',
    ]
    const tip = loading.querySelector<HTMLElement>('[data-role="loading-tip"]')!
    const status = loading.querySelector<HTMLElement>('[data-role="hub-loading-status"]')!
    const percent = loading.querySelector<HTMLElement>('[data-role="hub-percent"]')!
    const bar = loading.querySelector<HTMLElement>('[data-role="hub-progress"]')!
    let tipIndex = 0
    let progress = 8
    tip.textContent = tips[tipIndex]
    tip.classList.add('tip-enter')
    bar.style.setProperty('--progress', `${progress}%`)
    bar.setAttribute('aria-valuenow', String(progress))
    percent.textContent = `${progress}%`
    status.textContent = 'Preparing the room…'
    window.clearInterval(this.loadingTipTimer)
    window.clearTimeout(this.loadingTransitionTimer)
    window.clearInterval(this.loadingProgressTimer)
    this.loadingTipTimer = window.setInterval(() => {
      tip.classList.remove('tip-enter')
      tip.classList.add('tip-exit')
      window.setTimeout(() => {
        if (!loading.classList.contains('is-active')) return
        tipIndex = (tipIndex + 1) % tips.length
        tip.textContent = tips[tipIndex]
        tip.classList.remove('tip-exit')
        tip.classList.add('tip-enter')
        this.audio?.play('ui')
      }, 220)
    }, 2300)
    this.loadingProgressTimer = window.setInterval(() => {
      progress = Math.min(92, progress + 12 + Math.floor(Math.random() * 13))
      bar.classList.remove('progress-tick')
      void bar.offsetWidth
      bar.classList.add('progress-tick')
      bar.style.setProperty('--progress', `${progress}%`)
      bar.setAttribute('aria-valuenow', String(progress))
      percent.textContent = `${progress}%`
      status.textContent = progress > 55 ? 'Checking room options…' : 'Getting the lobby ready…'
    }, 260)
    this.loadingTransitionTimer = window.setTimeout(() => {
      window.clearInterval(this.loadingProgressTimer)
      bar.style.setProperty('--progress', '100%')
      bar.setAttribute('aria-valuenow', '100')
      percent.textContent = '100%'
      status.textContent = 'Ready'
      window.setTimeout(() => {
        loading.classList.remove('is-active')
        loading.setAttribute('aria-hidden', 'true')
        this.openLobby()
      }, 280)
    }, 1250)
  }

  private enterHub(): void {
    this.root.querySelector<HTMLElement>('[data-screen="menu"]')?.classList.remove('is-active')
    this.root.querySelector<HTMLElement>('[data-screen="social-hub"]')?.classList.add('is-active')
    this.root.dataset.activeScreen = 'hub'
    const host = this.root.querySelector<HTMLElement>('[data-role="hub-canvas"]')!
    this.hub?.dispose()
    try { this.hub = new HubScene(host) } catch (error) {
      this.root.querySelector<HTMLElement>('[data-role="hub-error"]')!.textContent = `3D view unavailable: ${error instanceof Error ? error.message : String(error)}`
    }
  }

  private exitHub(): void {
    this.hub?.dispose()
    this.hub = undefined
    this.root.querySelector<HTMLElement>('[data-screen="social-hub"]')?.classList.remove('is-active')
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

  private onNet(event: NetEvent): void {
    if (event.type === 'error') {
      const key = `lobby.error.${event.code}`
      const text = this.i18n.t(key)
      this.lobbyMessage = text === key ? this.i18n.t('lobby.error.generic') : text
    } else if (event.type === 'room') {
      this.lobbyMessage = ''
      this.root.querySelector<HTMLElement>('[data-role="lobby-feed"]')?.replaceChildren()
      this.addFeed(this.i18n.t('lobby.feed.joined', { code: event.roomCode }))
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
    const busy = status === 'connecting' || status === 'connected'
    const junior = !serverTier(this.profiles.active?.tier)
    panel.querySelector<HTMLElement>('[data-role="lobby-join"]')!.hidden = inRoom
    panel.querySelector<HTMLElement>('[data-role="lobby-room"]')!.hidden = !inRoom
    for (const button of panel.querySelectorAll<HTMLButtonElement>('[data-action="room-create"], [data-action="room-join"]')) button.disabled = busy || junior
    panel.querySelector<HTMLInputElement>('#room-code')!.disabled = busy || junior
    const message = this.lobbyMessage || (junior ? this.i18n.t(this.profiles.active ? 'lobby.juniorOffline' : 'lobby.needProfile')
      : busy ? this.i18n.t('lobby.connecting') : inRoom ? '' : this.i18n.t('lobby.intro'))
    panel.querySelector<HTMLElement>('[data-role="lobby-status"]')!.textContent = message
    if (!inRoom) return
    panel.querySelector<HTMLElement>('[data-role="room-code"]')!.textContent = this.net.roomCode
    const players = [...this.net.players.values()]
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

  private translate(): void {
    for (const element of this.root.querySelectorAll<HTMLElement>('[data-i18n]')) element.textContent = this.i18n.t(element.dataset.i18n!)
    document.title = this.i18n.t('game.title')
    this.refreshProfile()
    this.updateMuteButton()
    this.renderLobby()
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
      <div class="avatar-upload-controls"><input id="avatar-model" type="file" accept=".glb,model/gltf-binary" hidden><button class="secondary-button avatar-upload-button" data-action="upload-avatar" type="button" data-i18n="avatar.upload"></button><button class="text-button avatar-reset-button" data-action="reset-avatar" type="button" data-i18n="avatar.resetButton"></button><p class="avatar-upload-status" data-role="avatar-upload-status" role="status" aria-live="polite"></p><small class="avatar-upload-note" data-i18n="avatar.localOnly"></small></div>
      <button class="primary-button" data-action="play" type="button" data-i18n="menu.play"></button>
      <button class="secondary-button" data-action="hub-online" type="button">Play Online / Room</button>
      <button class="secondary-button" data-action="switch" type="button" data-i18n="menu.switch"></button>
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
    <article class="menu-card panel small-panel" data-panel="pin" aria-hidden="true"><header class="panel-header"><button class="icon-button" data-action="back" type="button" aria-label="Back">‹</button><h2 data-i18n="profile.pinTitle"></h2><span></span></header><p class="active-name" data-role="pin-name"></p><label class="field-label" for="unlock-pin" data-i18n="profile.pinLabel"></label><input id="unlock-pin" type="password" inputmode="numeric" maxlength="4" autocomplete="current-password"><p class="form-error" data-role="pin-error" role="status"></p><button class="primary-button" data-action="pin-continue" type="button" data-i18n="profile.continue"></button></article>
    <article class="menu-card panel lobby-panel" data-panel="lobby" aria-hidden="true">
      <header class="panel-header"><button class="icon-button" data-action="back" type="button" aria-label="Back">‹</button><h2 data-i18n="menu.lobbyTitle"></h2><span class="header-spacer"></span></header>
      <p class="lobby-status" data-role="lobby-status" role="status" aria-live="polite"></p>
      <div class="lobby-join" data-role="lobby-join">
        <button class="primary-button" data-action="room-create" type="button" data-i18n="lobby.create"></button>
        <p class="lobby-or" data-i18n="lobby.or"></p>
        <div class="join-row"><input id="room-code" type="text" inputmode="text" autocomplete="off" autocapitalize="characters" spellcheck="false" maxlength="6" aria-label="Room code" placeholder="ABC123"><button class="secondary-button" data-action="room-join" type="button" data-i18n="lobby.join"></button></div>
      </div>
      <div class="lobby-room" data-role="lobby-room" hidden>
        <div class="room-code-row"><span class="local-label" data-i18n="lobby.codeLabel"></span><button class="room-code" data-action="copy-code" type="button" data-role="room-code" title="Copy"></button><span class="player-count" data-role="player-count"></span></div>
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
    <div class="hub-hud"><div class="hub-title"><strong>THE COMMONS</strong><span>W · A · S · D / arrows to walk · drag to look · E or tap to pick up / toss</span></div><div class="hub-actions"><button class="secondary-button" data-action="hub-online" type="button">Play Online / Room</button><button class="secondary-button" data-action="hub-exit" type="button">Return to menu</button></div><p class="hub-error" data-role="hub-error" role="status"></p></div>
    <div class="hub-reticle" aria-hidden="true">+</div>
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
