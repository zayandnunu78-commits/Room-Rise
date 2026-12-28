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

const SESSION_KEY = 'roomrise.parent-session.v1'
const env = (import.meta as ImportMeta & { env?: Record<string, string | undefined> }).env ?? {}
const SUPABASE_URL = (env.VITE_SUPABASE_URL ?? '').replace(/\/$/, '')
const SUPABASE_KEY = env.VITE_SUPABASE_PUBLISHABLE_KEY ?? env.VITE_SUPABASE_ANON_KEY ?? ''

function validSession(value: unknown): value is Session {
  if (!value || typeof value !== 'object') return false
  const v = value as Partial<Session>
  return typeof v.access_token === 'string' && typeof v.refresh_token === 'string'
    && typeof v.user?.id === 'string' && typeof v.token_type === 'string'
}

export class AccountClient {
  private session: Session | null = null
  private refreshPromise: Promise<Session | null> | null = null
  private readonly storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

  constructor(
    private readonly url = SUPABASE_URL,
    private readonly publishableKey = SUPABASE_KEY,
    storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>,
  ) {
    try { this.storage = storage ?? globalThis.sessionStorage } catch { this.storage = storage }
    try {
      const raw = this.storage?.getItem(SESSION_KEY)
      if (raw) {
        const parsed: unknown = JSON.parse(raw)
        if (validSession(parsed)) this.session = parsed
      }
    } catch {
      this.session = null
    }
  }

  get configured(): boolean { return Boolean(this.url && this.publishableKey) }
  get signedIn(): boolean { return Boolean(this.session?.user?.id) }
  get email(): string { return this.session?.user?.email ?? '' }

  async restoreFromUrl(): Promise<void> {
    if (!this.configured || !globalThis.location?.hash) return
    const params = new URLSearchParams(globalThis.location.hash.slice(1))
    const accessToken = params.get('access_token')
    const refreshToken = params.get('refresh_token')
    if (!accessToken || !refreshToken) return
    try {
      const user = await this.request<SupabaseUser>('/auth/v1/user', { method: 'GET' }, accessToken)
      const expiresIn = Number(params.get('expires_in') ?? 3600)
      this.setSession({ access_token: accessToken, refresh_token: refreshToken, expires_in: expiresIn, expires_at: Math.floor(Date.now() / 1000) + expiresIn, token_type: params.get('token_type') ?? 'bearer', user })
      history.replaceState({}, document.title, `${location.pathname}${location.search}`)
    } catch {
      this.session = null
    }
  }

  async signUp(parentEmail: string, password: string): Promise<{ confirmationRequired: boolean }> {
    this.assertConfigured()
    const email = parentEmail.trim().toLowerCase()
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('Enter a valid parent or guardian email address.')
    if (password.length < 10) throw new Error('Use a password with at least 10 characters.')
    const redirect = globalThis.location?.origin ? `?redirect_to=${encodeURIComponent(globalThis.location.origin)}` : ''
    const result = await this.request<{ user?: SupabaseUser; session?: Session }>(`/auth/v1/signup${redirect}`, {
      method: 'POST',
      body: JSON.stringify({ email, password, data: { account_role: 'parent_or_guardian' } }),
    })
    if (result.session && validSession(result.session)) this.setSession(result.session)
    return { confirmationRequired: !result.session }
  }

  async signIn(parentEmail: string, password: string): Promise<void> {
    this.assertConfigured()
    const email = parentEmail.trim().toLowerCase()
    const session = await this.request<Session>('/auth/v1/token?grant_type=password', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    })
    if (!validSession(session)) throw new Error('The sign-in response was incomplete. Please try again.')
    this.setSession(session)
  }

  async signOut(): Promise<void> {
    const token = await this.accessToken()
    try {
      if (token) await this.request('/auth/v1/logout', { method: 'POST' }, token)
    } finally {
      this.session = null
      try { this.storage?.removeItem(SESSION_KEY) } catch { /* session remains cleared in memory */ }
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
      this.setSession(session)
      return session
    } catch {
      this.session = null
      try { this.storage?.removeItem(SESSION_KEY) } catch { /* ignore unavailable storage */ }
      return null
    }
  }

  private setSession(session: Session): void {
    const expiresAt = session.expires_at ?? Math.floor(Date.now() / 1000) + (session.expires_in ?? 3600)
    this.session = { ...session, expires_at: expiresAt }
    try { this.storage?.setItem(SESSION_KEY, JSON.stringify(this.session)) } catch { /* in-memory session still works */ }
  }

  private assertConfigured(): void {
    if (!this.configured) throw new Error('Parent account sign-in is not configured yet. Add the Supabase URL and publishable key to the app environment.')
  }

  private async request<T = unknown>(path: string, init: RequestInit, token?: string): Promise<T> {
    this.assertConfigured()
    const bearer = token ?? (this.publishableKey.startsWith('eyJ') ? this.publishableKey : undefined)
    const response = await fetch(`${this.url}${path}`, {
      ...init,
      headers: {
        apikey: this.publishableKey,
        ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}),
        'Content-Type': 'application/json',
        ...init.headers,
      },
    })
    const body = await response.json().catch(() => null) as Record<string, unknown> | null
    if (!response.ok) {
      const message = typeof body?.msg === 'string' ? body.msg
        : typeof body?.message === 'string' ? body.message
        : typeof body?.error_description === 'string' ? body.error_description
        : typeof body?.error === 'string' ? body.error
        : `Account request failed (${response.status}).`
      throw new Error(message.slice(0, 220))
    }
    return body as unknown as T
  }
}
