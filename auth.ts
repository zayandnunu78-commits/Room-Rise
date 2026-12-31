import { createClient, type SupabaseClient, type User } from '@supabase/supabase-js'

export type AuthUser = Pick<User, 'id' | 'email' | 'email_confirmed_at'>
export type AuthSession = { access_token: string; user: AuthUser; expires_at?: number }
export type AuthState = { session: AuthSession | null; user: AuthUser | null; configured: boolean; recovery: boolean; error?: string }
type AuthListener = (state: AuthState) => void

type MockStoredSession = { access_token: string; user: AuthUser; expires_at: number }
const env = (import.meta.env as Record<string, string | undefined> | undefined) ?? {}
const SUPABASE_URL = env.VITE_SUPABASE_URL || 'https://ctptaluforcucpqlvfdo.supabase.co'
const SUPABASE_ANON_KEY = env.VITE_SUPABASE_ANON_KEY || ''
const AUTH_REDIRECT_URL = env.VITE_SUPABASE_AUTH_REDIRECT_URL || (globalThis.location?.origin ?? '')
const MOCK_ENABLED = env.VITE_ROOMRISE_MOCK_AUTH === 'true'
const MOCK_SECRET = env.VITE_ROOMRISE_MOCK_AUTH_SECRET || ''
const MOCK_ISSUER = env.VITE_ROOMRISE_MOCK_AUTH_ISSUER || 'http://roomrise.local/auth/v1'
const MOCK_AUDIENCE = env.VITE_ROOMRISE_MOCK_AUTH_AUDIENCE || 'authenticated'
const SESSION_KEY = 'roomrise.auth-session.v1'

function base64Url(bytes: Uint8Array): string { return btoa(String.fromCharCode(...bytes)).replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_') }
function encodeJson(value: unknown): string { return base64Url(new TextEncoder().encode(JSON.stringify(value))) }
function validEmail(email: string): boolean { return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) }
function validStored(value: unknown): value is MockStoredSession {
  if (!value || typeof value !== 'object') return false
  const item = value as Partial<MockStoredSession>
  return typeof item.access_token === 'string' && typeof item.expires_at === 'number' && typeof item.user?.id === 'string'
}

/** Supabase is the production authentication path. Mock mode is only for local multiplayer tests. */
export class AuthService {
  readonly client: SupabaseClient | undefined = !MOCK_ENABLED && SUPABASE_ANON_KEY
    ? createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: 'pkce' } })
    : undefined
  readonly configured = Boolean(this.client) || (MOCK_ENABLED && Boolean(MOCK_SECRET))
  private mockSession: MockStoredSession | null = null
  private state: AuthState = { session: null, user: null, configured: this.configured, recovery: false }
  private listeners = new Set<AuthListener>()
  private unsubscribe?: () => void

  constructor() {
    if (!MOCK_ENABLED) return
    try {
      const raw = globalThis.sessionStorage?.getItem(SESSION_KEY)
      if (raw) { const parsed: unknown = JSON.parse(raw); if (validStored(parsed) && parsed.expires_at > Math.floor(Date.now() / 1000)) this.mockSession = parsed }
    } catch { this.mockSession = null }
    this.updateMockState()
  }

  async initialize(): Promise<AuthState> {
    if (MOCK_ENABLED) { this.updateMockState(); this.emit(); return this.state }
    if (!this.client) return this.state
    let error: string | undefined
    const code = new URL(globalThis.location?.href ?? 'http://roomrise.local/').searchParams.get('code')
    if (code) {
      const exchanged = await this.client.auth.exchangeCodeForSession(code)
      error = exchanged.error?.message
      if (!error) history.replaceState({}, document.title, `${location.pathname}${location.hash}`)
    }
    const { data, error: sessionError } = await this.client.auth.getSession()
    error ??= sessionError?.message
    this.state = { session: data.session, user: data.session?.user ?? null, configured: true, recovery: false, ...(error ? { error } : {}) }
    const subscription = this.client.auth.onAuthStateChange((event, session) => {
      this.state = { session, user: session?.user ?? null, configured: true, recovery: event === 'PASSWORD_RECOVERY', ...(event === 'SIGNED_OUT' ? { recovery: false } : {}) }
      this.emit()
    }).data.subscription
    this.unsubscribe = () => subscription.unsubscribe()
    this.emit()
    return this.state
  }

  onChange(listener: AuthListener): () => void { this.listeners.add(listener); listener(this.state); return () => this.listeners.delete(listener) }

  async signIn(email: string, password: string): Promise<void> {
    if (MOCK_ENABLED) { await this.mockSignIn(email, password); return }
    if (!this.client) throw new Error('Supabase Auth is not configured. Set VITE_SUPABASE_ANON_KEY.')
    const { error } = await this.client.auth.signInWithPassword({ email: email.trim(), password })
    if (error) throw error
  }

  async signUp(email: string, password: string): Promise<{ needsEmailConfirmation: boolean }> {
    if (MOCK_ENABLED) throw new Error('Local mock auth does not simulate email confirmation. Disable mock mode for real Supabase sign-up.')
    if (!this.client) throw new Error('Supabase Auth is not configured. Set VITE_SUPABASE_ANON_KEY.')
    const { data, error } = await this.client.auth.signUp({ email: email.trim(), password, options: { emailRedirectTo: AUTH_REDIRECT_URL } })
    if (error) throw error
    return { needsEmailConfirmation: !data.session || !data.user?.email_confirmed_at }
  }

  async resendConfirmation(email: string): Promise<void> {
    if (MOCK_ENABLED) throw new Error('Local mock auth does not send confirmation emails.')
    if (!this.client) throw new Error('Supabase Auth is not configured. Set VITE_SUPABASE_ANON_KEY.')
    const { error } = await this.client.auth.resend({ type: 'signup', email: email.trim(), options: { emailRedirectTo: AUTH_REDIRECT_URL } })
    if (error) throw error
  }

  async requestPasswordReset(email: string): Promise<void> {
    if (MOCK_ENABLED) throw new Error('Local mock auth does not send recovery emails.')
    if (!this.client) throw new Error('Supabase Auth is not configured. Set VITE_SUPABASE_ANON_KEY.')
    const { error } = await this.client.auth.resetPasswordForEmail(email.trim(), { redirectTo: AUTH_REDIRECT_URL })
    if (error) throw error
  }

  async updatePassword(password: string): Promise<void> {
    if (MOCK_ENABLED) throw new Error('Local mock auth does not update Supabase passwords.')
    if (!this.client) throw new Error('Supabase Auth is not configured. Set VITE_SUPABASE_ANON_KEY.')
    if (password.length < 10) throw new Error('Use a password with at least 10 characters.')
    const { error } = await this.client.auth.updateUser({ password })
    if (error) throw error
    this.state = { ...this.state, recovery: false }
    this.emit()
  }

  async signOut(): Promise<void> {
    if (MOCK_ENABLED) { this.mockSession = null; this.persistMock(); this.updateMockState(); this.emit(); return }
    if (!this.client) return
    const { error } = await this.client.auth.signOut()
    if (error) throw error
  }

  async accessToken(): Promise<string | null> {
    if (MOCK_ENABLED) return this.mockSession && this.mockSession.expires_at > Math.floor(Date.now() / 1000) ? this.mockSession.access_token : null
    if (!this.client) return null
    const { data, error } = await this.client.auth.getSession()
    if (error) throw error
    const user = data.session?.user
    if (!user || !user.email_confirmed_at) return null
    return data.session?.access_token ?? null
  }

  dispose(): void { this.unsubscribe?.(); this.unsubscribe = undefined; this.listeners.clear() }

  private async mockSignIn(emailInput: string, password: string): Promise<void> {
    if (!MOCK_SECRET) throw new Error('Local mock auth requires VITE_ROOMRISE_MOCK_AUTH_SECRET.')
    const email = emailInput.trim().toLowerCase()
    if (!validEmail(email)) throw new Error('Enter a valid test email address.')
    if (password.length < 8) throw new Error('Use a test password with at least 8 characters.')
    this.mockSession = await this.createMockSession(email)
    this.persistMock(); this.updateMockState(); this.emit()
  }

  private async createMockSession(email: string): Promise<MockStoredSession> {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(email))
    const subject = `mock-${base64Url(new Uint8Array(digest)).slice(0, 24)}`
    const now = Math.floor(Date.now() / 1000)
    const header = encodeJson({ alg: 'HS256', typ: 'JWT' })
    const claims = encodeJson({ sub: subject, email, iss: MOCK_ISSUER, aud: MOCK_AUDIENCE, iat: now, exp: now + 3600 })
    const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(MOCK_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
    const signature = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${header}.${claims}`))
    return { access_token: `${header}.${claims}.${base64Url(new Uint8Array(signature))}`, user: { id: subject, email, email_confirmed_at: new Date().toISOString() }, expires_at: now + 3600 }
  }

  private persistMock(): void { try { if (this.mockSession) globalThis.sessionStorage?.setItem(SESSION_KEY, JSON.stringify(this.mockSession)); else globalThis.sessionStorage?.removeItem(SESSION_KEY) } catch { /* in-memory fallback */ } }
  private updateMockState(): void { this.state = { session: this.mockSession, user: this.mockSession?.user ?? null, configured: this.configured, recovery: false } }
  private emit(): void { for (const listener of this.listeners) listener(this.state) }
}
