import type { AgeTier, LocalProfile } from './profiles'
import type { SaveData } from './save'

type SupabaseUser = { id: string; email?: string }
type Session = {
  access_token: string
  refresh_token: string
  expires_at?: number
  expires_in?: number
  token_type: string
  user: SupabaseUser
}
export type CloudProfile = {
  id: string
  username: string
  age_tier: AgeTier
  save_data: SaveData | null
}

export type UrlAuthResult =
  | { kind: 'none' }
  | { kind: 'signup-confirmed' }
  | { kind: 'recovery' }
  | { kind: 'error'; message: string }
export type AccountEvent = 'signed-in' | 'signed-out' | 'expired' | 'password-updated'
type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

const SESSION_KEY = 'roomrise.parent-session.v1'
const env = (import.meta as ImportMeta & { env?: Record<string, string | undefined> }).env ?? {}
const SUPABASE_URL = (env.VITE_SUPABASE_URL ?? '').replace(/\/$/, '')
const SUPABASE_KEY = env.VITE_SUPABASE_PUBLISHABLE_KEY ?? env.VITE_SUPABASE_ANON_KEY ?? ''

const COMMON_PASSWORDS = new Set(['password', 'password1', 'password123', 'passwordpassword', '1234567890', '0123456789', 'qwertyuiop', 'iloveyou123', 'letmein1234'])

/** Returns a plain-language problem with the email address, or null when it looks usable. */
export function validateEmail(value: string): string | null {
  const email = value.trim()
  if (!email) return 'Enter the parent or guardian email address.'
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return 'That doesn’t look like an email address.'
  return null
}

/** Returns a plain-language problem with the password, or null. No composition rules beyond what blocks obvious guesses. */
export function validatePassword(password: string, email = ''): string | null {
  if (password.length < 10) return 'Use at least 10 characters.'
  if (password.length > 128) return 'Use 128 characters or fewer.'
  const lower = password.toLowerCase()
  const local = email.trim().toLowerCase().split('@')[0] ?? ''
  if (local.length >= 4 && lower.includes(local)) return 'Don’t put the email address inside the password.'
  if (COMMON_PASSWORDS.has(lower) || /^(.)\1+$/.test(password) || /^\d+$/.test(password)) return 'That password is too easy to guess. Try a few unrelated words.'
  return null
}

/** Maps Supabase Auth failures to messages a parent can act on. Never reveals whether an email has an account. */
export function friendlyAuthError(status: number, body: Record<string, unknown> | null): string {
  const code = String(body?.error_code ?? body?.code ?? '')
  const raw = String(body?.msg ?? body?.message ?? body?.error_description ?? body?.error ?? '')
  const text = raw.toLowerCase()
  if (code === 'invalid_credentials' || text.includes('invalid login credentials')) return 'That email and password don’t match. Check them and try again.'
  if (code === 'email_not_confirmed' || text.includes('email not confirmed')) return 'Confirm the email address first. Use “Resend confirmation” if the message didn’t arrive.'
  if (code === 'user_already_exists' || text.includes('already registered')) return 'An account may already exist for this email. Try signing in, or reset the password.'
  if (code === 'same_password' || text.includes('different from the old password')) return 'Choose a password you haven’t used before.'
  if (code === 'weak_password') return raw ? raw.slice(0, 200) : 'That password is too weak.'
  if (code === 'otp_expired' || text.includes('expired') || text.includes('invalid or has expired')) return 'That link has expired or was already used. Request a new one.'
  if (code === 'email_address_invalid' || code === 'validation_failed') return 'Enter a valid email address.'
  if (status === 429 || code.includes('rate_limit')) return 'Too many tries. Please wait a few minutes and try again.'
  if (status === 401 || status === 403) return 'Please sign in again.'
  return raw ? raw.slice(0, 200) : `Account request failed (${status}).`
}

function validSession(value: unknown): value is Session {
  if (!value || typeof value !== 'object') return false
  const v = value as Partial<Session>
  return typeof v.access_token === 'string' && typeof v.refresh_token === 'string'
    && typeof v.user?.id === 'string' && typeof v.token_type === 'string'
}

export class AccountClient {
  private session: Session | null = null
  private refreshPromise: Promise<Session | null> | null = null
  private readonly tabStore?: Store
  private readonly deviceStore?: Store
  private remembered = false
  private recovering = false
  private listeners = new Set<(event: AccountEvent) => void>()
  /** What the page address said when the app opened (email confirmed, recovery link, expired link). */
  urlResult: UrlAuthResult = { kind: 'none' }

  constructor(
    private readonly url = SUPABASE_URL,
    private readonly publishableKey = SUPABASE_KEY,
    storage?: Store,
    deviceStorage?: Store,
  ) {
    try { this.tabStore = storage ?? globalThis.sessionStorage } catch { this.tabStore = storage }
    try { this.deviceStore = deviceStorage ?? (storage ? undefined : globalThis.localStorage) } catch { this.deviceStore = deviceStorage }
    // "Keep me signed in on this device" sessions live in device storage; everything else ends with the tab/app session.
    for (const [store, remembered] of [[this.deviceStore, true], [this.tabStore, false]] as const) {
      try {
        const raw = store?.getItem(SESSION_KEY)
        if (!raw) continue
        const parsed: unknown = JSON.parse(raw)
        if (validSession(parsed)) { this.session = parsed; this.remembered = remembered; break }
      } catch { this.session = null }
    }
  }

  get configured(): boolean { return Boolean(this.url && this.publishableKey) }
  get signedIn(): boolean { return Boolean(this.session?.user?.id) }
  get email(): string { return this.session?.user?.email ?? '' }
  get userId(): string { return this.session?.user?.id ?? '' }
  /** True after the parent opened a password-recovery link and must choose a new password. */
  get recoveryPending(): boolean { return this.recovering && this.signedIn }
  get keepSignedIn(): boolean { return this.remembered }

  onChange(listener: (event: AccountEvent) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  private emit(event: AccountEvent): void { for (const listener of this.listeners) listener(event) }

  async restoreFromUrl(): Promise<UrlAuthResult> {
    this.urlResult = { kind: 'none' }
    const hash = globalThis.location?.hash
    if (!this.configured || !hash || hash.length < 2) return this.urlResult
    const params = new URLSearchParams(hash.slice(1))
    const clean = () => { try { history.replaceState({}, document.title, `${location.pathname}${location.search}`) } catch { /* not a browser */ } }
    const linkError = params.get('error_description') ?? params.get('error')
    if (linkError) {
      clean()
      this.urlResult = { kind: 'error', message: friendlyAuthError(400, { error_code: params.get('error_code') ?? '', error_description: linkError }) }
      return this.urlResult
    }
    const accessToken = params.get('access_token')
    const refreshToken = params.get('refresh_token')
    if (!accessToken || !refreshToken) return this.urlResult
    try {
      const user = await this.request<SupabaseUser>('/auth/v1/user', { method: 'GET' }, accessToken)
      const expiresIn = Number(params.get('expires_in') ?? 3600)
      const recovery = params.get('type') === 'recovery'
      this.setSession({ access_token: accessToken, refresh_token: refreshToken, expires_in: expiresIn, expires_at: Math.floor(Date.now() / 1000) + expiresIn, token_type: params.get('token_type') ?? 'bearer', user }, false)
      this.recovering = recovery
      this.urlResult = { kind: recovery ? 'recovery' : 'signup-confirmed' }
      this.emit('signed-in')
    } catch (error) {
      this.session = null
      this.urlResult = { kind: 'error', message: error instanceof Error ? error.message : 'That link didn’t work. Request a new one.' }
    }
    clean()
    return this.urlResult
  }

  async signUp(parentEmail: string, password: string): Promise<{ confirmationRequired: boolean }> {
    this.assertConfigured()
    const email = parentEmail.trim().toLowerCase()
    const emailProblem = validateEmail(email)
    if (emailProblem) throw new Error(emailProblem)
    const passwordProblem = validatePassword(password, email)
    if (passwordProblem) throw new Error(passwordProblem)
    const result = await this.request<Record<string, unknown>>(`/auth/v1/signup${this.redirectQuery()}`, {
      method: 'POST',
      body: JSON.stringify({ email, password, data: { account_role: 'parent_or_guardian' } }),
    })
    // Supabase answers with a session object (nested or at the top level) only when email confirmation is switched off.
    const nested = (result as { session?: unknown }).session
    const session = validSession(nested) ? nested : validSession(result) ? result : null
    if (session) { this.setSession(session, false); this.emit('signed-in') }
    return { confirmationRequired: !session }
  }

  async resendConfirmation(parentEmail: string): Promise<void> {
    this.assertConfigured()
    const email = parentEmail.trim().toLowerCase()
    const problem = validateEmail(email)
    if (problem) throw new Error(problem)
    await this.request(`/auth/v1/resend${this.redirectQuery()}`, { method: 'POST', body: JSON.stringify({ type: 'signup', email }) })
  }

  async signIn(parentEmail: string, password: string, keepSignedIn = false): Promise<void> {
    this.assertConfigured()
    const email = parentEmail.trim().toLowerCase()
    const emailProblem = validateEmail(email)
    if (emailProblem) throw new Error(emailProblem)
    if (!password) throw new Error('Enter the password.')
    const session = await this.request<Session>('/auth/v1/token?grant_type=password', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    })
    if (!validSession(session)) throw new Error('The sign-in response was incomplete. Please try again.')
    this.recovering = false
    this.setSession(session, keepSignedIn)
    this.emit('signed-in')
  }

  /** Sends the reset email. Always resolves the same way for valid-looking addresses so nobody can probe which emails have accounts. */
  async requestPasswordReset(parentEmail: string): Promise<void> {
    this.assertConfigured()
    const email = parentEmail.trim().toLowerCase()
    const problem = validateEmail(email)
    if (problem) throw new Error(problem)
    try {
      await this.request(`/auth/v1/recover${this.redirectQuery()}`, { method: 'POST', body: JSON.stringify({ email }) })
    } catch (error) {
      // Only surface problems the parent can fix (rate limit, offline). "Unknown email" must look like success.
      const message = error instanceof Error ? error.message : ''
      if (/too many|can.t reach/i.test(message)) throw error
    }
  }

  /** Re-checks the signed-in parent's password (for sensitive changes) without replacing the current session. */
  async confirmPassword(password: string): Promise<boolean> {
    if (!this.signedIn || !this.email || !password) return false
    try {
      const result = await this.request<Session>('/auth/v1/token?grant_type=password', { method: 'POST', body: JSON.stringify({ email: this.email, password }) })
      return validSession(result)
    } catch { return false }
  }

  /** Choose a new password while signed in (after a recovery link, or from an active session). */
  async updatePassword(newPassword: string): Promise<void> {
    const problem = validatePassword(newPassword, this.email)
    if (problem) throw new Error(problem)
    const token = await this.requireToken()
    await this.request('/auth/v1/user', { method: 'PUT', body: JSON.stringify({ password: newPassword }) }, token)
    this.recovering = false
    this.emit('password-updated')
  }

  async signOut(): Promise<void> {
    const token = await this.accessToken()
    try {
      if (token) await this.request('/auth/v1/logout', { method: 'POST' }, token)
    } finally {
      this.clearSession()
      this.emit('signed-out')
    }
  }

  async accessToken(): Promise<string | null> {
    if (!this.session) return null
    const expiresAt = this.session.expires_at ?? 0
    if (expiresAt > Math.floor(Date.now() / 1000) + 60) return this.session.access_token
    if (!this.session.refresh_token) return null
    if (!this.refreshPromise) {
      this.refreshPromise = this.refresh().finally(() => { this.refreshPromise = null })
    }
    const refreshed = await this.refreshPromise
    return refreshed?.access_token ?? null
  }

  async listProfiles(): Promise<CloudProfile[]> {
    const token = await this.requireToken()
    const rows = await this.request<CloudProfile[]>('/rest/v1/player_profiles?select=id,username,age_tier,save_data&order=updated_at.desc', { method: 'GET' }, token)
    return Array.isArray(rows) ? rows.filter(row => this.validCloudProfile(row)) : []
  }

  async saveProfile(profile: LocalProfile, saveData: SaveData): Promise<void> {
    const token = await this.requireToken()
    const body = {
      id: profile.id,
      owner_id: this.session!.user.id,
      username: profile.username,
      age_tier: profile.tier,
      save_data: saveData,
    }
    await this.request('/rest/v1/player_profiles?on_conflict=id', {
      method: 'POST',
      headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify(body),
    }, token)
  }

  private redirectQuery(): string {
    return globalThis.location?.origin ? `?redirect_to=${encodeURIComponent(globalThis.location.origin)}` : ''
  }

  private validCloudProfile(value: CloudProfile): boolean {
    return Boolean(value && typeof value.id === 'string' && typeof value.username === 'string'
      && ['under-9', '9-12', '13+'].includes(value.age_tier))
  }

  private async requireToken(): Promise<string> {
    const token = await this.accessToken()
    if (!token) throw new Error('Sign in to your parent or guardian account first.')
    return token
  }

  private async refresh(): Promise<Session | null> {
    if (!this.session?.refresh_token) return null
    try {
      const session = await this.request<Session>('/auth/v1/token?grant_type=refresh_token', {
        method: 'POST',
        body: JSON.stringify({ refresh_token: this.session.refresh_token }),
      })
      if (!validSession(session)) throw new Error('Invalid refresh response')
      this.setSession(session, this.remembered)
      return session
    } catch {
      // The refresh token is no longer good (expired, revoked, or used elsewhere). Local profiles stay; the parent signs in again.
      this.clearSession()
      this.emit('expired')
      return null
    }
  }

  private clearSession(): void {
    this.session = null
    this.recovering = false
    this.remembered = false
    for (const store of [this.tabStore, this.deviceStore]) {
      try { store?.removeItem(SESSION_KEY) } catch { /* session remains cleared in memory */ }
    }
  }

  private setSession(session: Session, keepSignedIn: boolean): void {
    const expiresAt = session.expires_at ?? Math.floor(Date.now() / 1000) + (session.expires_in ?? 3600)
    this.session = { ...session, expires_at: expiresAt }
    this.remembered = keepSignedIn && Boolean(this.deviceStore)
    const [keep, drop] = this.remembered ? [this.deviceStore, this.tabStore] : [this.tabStore, this.deviceStore]
    try { drop?.removeItem(SESSION_KEY) } catch { /* ignore */ }
    try { keep?.setItem(SESSION_KEY, JSON.stringify(this.session)) } catch { /* in-memory session still works */ }
  }

  private assertConfigured(): void {
    if (!this.configured) throw new Error('Parent account sign-in is not configured yet. Add the Supabase URL and publishable key to the app environment.')
  }

  private async request<T = unknown>(path: string, init: RequestInit, token?: string): Promise<T> {
    this.assertConfigured()
    const bearer = token ?? (this.publishableKey.startsWith('eyJ') ? this.publishableKey : undefined)
    let response: Response
    try {
      response = await fetch(`${this.url}${path}`, {
        ...init,
        headers: {
          apikey: this.publishableKey,
          ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}),
          'Content-Type': 'application/json',
          ...init.headers,
        },
      })
    } catch {
      throw new Error('Can’t reach the account service. Check the connection and try again.')
    }
    const body = await response.json().catch(() => null) as Record<string, unknown> | null
    if (!response.ok) throw new Error(friendlyAuthError(response.status, body))
    return body as unknown as T
  }
}
