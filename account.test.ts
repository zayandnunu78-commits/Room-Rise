import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { AccountClient, friendlyAuthError, validateEmail, validatePassword, type AccountEvent } from '../src/engine/account'

type Call = { url: string; method: string; headers: Record<string, string>; body: unknown }
function memoryStore(seed?: Record<string, string>) {
  const data = new Map(Object.entries(seed ?? {}))
  return { data, getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => { data.set(k, v) }, removeItem: (k: string) => { data.delete(k) } }
}
const user = { id: 'u1', email: 'parent@example.com' }
const session = (extra: Record<string, unknown> = {}) => ({ access_token: 'acc', refresh_token: 'ref', token_type: 'bearer', expires_in: 3600, user, ...extra })

let calls: Call[] = []
let respond: (call: Call) => { status?: number; body: unknown } = () => ({ body: {} })
const realFetch = globalThis.fetch
beforeEach(() => {
  calls = []
  respond = () => ({ body: {} })
  globalThis.fetch = (async (url: string, init: RequestInit = {}) => {
    const call: Call = { url: String(url), method: init.method ?? 'GET', headers: (init.headers ?? {}) as Record<string, string>, body: init.body ? JSON.parse(String(init.body)) : undefined }
    calls.push(call)
    const out = respond(call)
    const status = out.status ?? 200
    return { ok: status >= 200 && status < 300, status, json: async () => out.body } as Response
  }) as typeof fetch
})
afterEach(() => { globalThis.fetch = realFetch; delete (globalThis as Record<string, unknown>).location; delete (globalThis as Record<string, unknown>).history; delete (globalThis as Record<string, unknown>).document })

const client = (tab = memoryStore(), device = memoryStore()) => ({ tab, device, account: new AccountClient('https://proj.supabase.co', 'sb_publishable_test', tab, device) })

describe('validation', () => {
  it('checks email shape', () => {
    expect(validateEmail('')).toContain('Enter')
    expect(validateEmail('nope')).toContain('email')
    expect(validateEmail('a@b')).toContain('email')
    expect(validateEmail(' parent@example.com ')).toBeNull()
  })
  it('rejects short, huge, guessable and email-derived passwords', () => {
    expect(validatePassword('short')).toContain('10')
    expect(validatePassword('x'.repeat(129))).toContain('128')
    expect(validatePassword('1234567890')).toContain('easy')
    expect(validatePassword('aaaaaaaaaaaa')).toContain('easy')
    expect(validatePassword('Password123')).toContain('easy')
    expect(validatePassword('sunnyparent-2026', 'sunnyparent@example.com')).toContain('email')
    expect(validatePassword('river-lamp-orbit-seven')).toBeNull()
  })
  it('turns Supabase errors into plain language without revealing which emails exist', () => {
    expect(friendlyAuthError(400, { error_code: 'invalid_credentials' })).toContain('don’t match')
    expect(friendlyAuthError(400, { msg: 'Invalid login credentials' })).toContain('don’t match')
    expect(friendlyAuthError(400, { error_code: 'email_not_confirmed' })).toContain('Confirm the email')
    expect(friendlyAuthError(429, {})).toContain('Too many')
    expect(friendlyAuthError(422, { error_code: 'same_password' })).toContain('haven’t used')
    expect(friendlyAuthError(500, null)).toContain('500')
  })
})

describe('sign up and sign in', () => {
  it('asks for email confirmation when Supabase returns only a user', async () => {
    respond = () => ({ body: { id: 'u1', email: 'parent@example.com' } })
    const { account } = client()
    const result = await account.signUp('Parent@Example.com', 'river-lamp-orbit-seven')
    expect(result.confirmationRequired).toBe(true)
    expect(account.signedIn).toBe(false)
    expect(calls[0].url).toContain('/auth/v1/signup')
    expect(calls[0].body).toEqual({ email: 'parent@example.com', password: 'river-lamp-orbit-seven', data: { account_role: 'parent_or_guardian' } })
  })
  it('signs in straight away when confirmation is switched off (session at the top level or nested)', async () => {
    respond = () => ({ body: session() })
    const a = client(); const r1 = await a.account.signUp('parent@example.com', 'river-lamp-orbit-seven')
    expect(r1.confirmationRequired).toBe(false); expect(a.account.signedIn).toBe(true)
    respond = () => ({ body: { user, session: session() } })
    const b = client(); const r2 = await b.account.signUp('parent@example.com', 'river-lamp-orbit-seven')
    expect(r2.confirmationRequired).toBe(false); expect(b.account.signedIn).toBe(true)
  })
  it('never sends a request for an invalid email or weak password', async () => {
    const { account } = client()
    await expect(account.signUp('nope', 'river-lamp-orbit-seven')).rejects.toThrow(/email/)
    await expect(account.signUp('parent@example.com', 'short')).rejects.toThrow(/10/)
    await expect(account.signIn('parent@example.com', '')).rejects.toThrow(/password/)
    expect(calls).toHaveLength(0)
  })
  it('keeps the session per tab by default and on the device only when asked', async () => {
    respond = () => ({ body: session() })
    const a = client(); await a.account.signIn('parent@example.com', 'x-pass-word-1')
    expect(a.tab.data.has('roomrise.parent-session.v1')).toBe(true); expect(a.device.data.size).toBe(0)
    const b = client(); await b.account.signIn('parent@example.com', 'x-pass-word-1', true)
    expect(b.device.data.has('roomrise.parent-session.v1')).toBe(true); expect(b.tab.data.size).toBe(0)
    const restored = new AccountClient('https://proj.supabase.co', 'k', memoryStore(), b.device)
    expect(restored.signedIn).toBe(true); expect(restored.keepSignedIn).toBe(true); expect(restored.email).toBe('parent@example.com')
  })
  it('shows a friendly message for wrong credentials and stores nothing', async () => {
    respond = () => ({ status: 400, body: { error_code: 'invalid_credentials', msg: 'Invalid login credentials' } })
    const a = client()
    await expect(a.account.signIn('parent@example.com', 'wrong-password-1')).rejects.toThrow(/don’t match/)
    expect(a.account.signedIn).toBe(false); expect(a.tab.data.size + a.device.data.size).toBe(0)
  })
  it('explains network failures', async () => {
    globalThis.fetch = (async () => { throw new TypeError('fetch failed') }) as typeof fetch
    await expect(client().account.signIn('parent@example.com', 'x-pass-word-1')).rejects.toThrow(/Can’t reach/)
  })
  it('resends the confirmation email', async () => {
    const { account } = client(); await account.resendConfirmation('parent@example.com')
    expect(calls[0].url).toContain('/auth/v1/resend'); expect(calls[0].body).toEqual({ type: 'signup', email: 'parent@example.com' })
  })
})

describe('password recovery', () => {
  it('requests a reset email and treats an unknown address exactly like a known one', async () => {
    const { account } = client()
    await account.requestPasswordReset('parent@example.com')
    expect(calls[0].url).toContain('/auth/v1/recover'); expect(calls[0].body).toEqual({ email: 'parent@example.com' })
    respond = () => ({ status: 400, body: { msg: 'User not found' } })
    await expect(account.requestPasswordReset('nobody@example.com')).resolves.toBeUndefined()
  })
  it('still reports rate limits and being offline', async () => {
    respond = () => ({ status: 429, body: {} })
    await expect(client().account.requestPasswordReset('parent@example.com')).rejects.toThrow(/Too many/)
  })
  it('opens a recovery link, then lets the parent choose a new password', async () => {
    ;(globalThis as Record<string, unknown>).location = { hash: '#access_token=acc&refresh_token=ref&expires_in=3600&token_type=bearer&type=recovery', origin: 'https://game.example', pathname: '/', search: '' }
    ;(globalThis as Record<string, unknown>).history = { replaceState: () => undefined }
    ;(globalThis as Record<string, unknown>).document = { title: 'Room Rise' }
    respond = call => ({ body: call.url.endsWith('/auth/v1/user') ? user : {} })
    const { account } = client(); const events: AccountEvent[] = []; account.onChange(e => events.push(e))
    const result = await account.restoreFromUrl()
    expect(result.kind).toBe('recovery'); expect(account.recoveryPending).toBe(true); expect(account.signedIn).toBe(true)
    await expect(account.updatePassword('short')).rejects.toThrow(/10/)
    await account.updatePassword('river-lamp-orbit-seven')
    const put = calls.find(c => c.method === 'PUT')!
    expect(put.url).toContain('/auth/v1/user'); expect(put.headers.Authorization).toBe('Bearer acc'); expect(put.body).toEqual({ password: 'river-lamp-orbit-seven' })
    expect(account.recoveryPending).toBe(false); expect(events).toContain('password-updated')
  })
  it('reports an expired or used link instead of failing silently', async () => {
    ;(globalThis as Record<string, unknown>).location = { hash: '#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired', origin: 'https://game.example', pathname: '/', search: '' }
    ;(globalThis as Record<string, unknown>).history = { replaceState: () => undefined }
    ;(globalThis as Record<string, unknown>).document = { title: 'Room Rise' }
    const { account } = client(); const result = await account.restoreFromUrl()
    expect(result.kind).toBe('error'); expect(account.signedIn).toBe(false)
    if (result.kind === 'error') expect(result.message).toContain('expired')
  })
  it('re-checks the parent password without replacing the session', async () => {
    respond = () => ({ body: session({ access_token: 'other' }) })
    const a = client(); await a.account.signIn('parent@example.com', 'x-pass-word-1')
    respond = () => ({ body: session({ access_token: 'new' }) })
    expect(await a.account.confirmPassword('x-pass-word-1')).toBe(true)
    expect(await a.account.accessToken()).toBe('other')
    respond = () => ({ status: 400, body: { error_code: 'invalid_credentials' } })
    expect(await a.account.confirmPassword('nope')).toBe(false)
    expect(await client().account.confirmPassword('anything')).toBe(false)
  })
})

describe('session lifecycle', () => {
  it('refreshes an expiring token and keeps the same storage choice', async () => {
    const soon = JSON.stringify({ ...session(), expires_at: Math.floor(Date.now() / 1000) + 5 })
    const device = memoryStore({ 'roomrise.parent-session.v1': soon })
    respond = () => ({ body: session({ access_token: 'fresh' }) })
    const account = new AccountClient('https://proj.supabase.co', 'k', memoryStore(), device)
    expect(await account.accessToken()).toBe('fresh')
    expect(calls[0].url).toContain('grant_type=refresh_token'); expect(device.data.get('roomrise.parent-session.v1')).toContain('fresh')
  })
  it('signs out cleanly when the refresh token is no longer valid and says so', async () => {
    const stale = JSON.stringify({ ...session(), expires_at: Math.floor(Date.now() / 1000) - 100 })
    const tab = memoryStore({ 'roomrise.parent-session.v1': stale }); const events: AccountEvent[] = []
    respond = () => ({ status: 400, body: { error_code: 'refresh_token_not_found' } })
    const account = new AccountClient('https://proj.supabase.co', 'k', tab, memoryStore()); account.onChange(e => events.push(e))
    expect(await account.accessToken()).toBeNull(); expect(account.signedIn).toBe(false)
    expect(events).toContain('expired'); expect(tab.data.size).toBe(0)
  })
  it('signs out locally even if the server call fails', async () => {
    respond = () => ({ body: session() })
    const a = client(); await a.account.signIn('parent@example.com', 'x-pass-word-1', true)
    respond = () => ({ status: 500, body: {} })
    await expect(a.account.signOut()).rejects.toThrow()
    expect(a.account.signedIn).toBe(false); expect(a.device.data.size + a.tab.data.size).toBe(0)
  })
  it('ignores corrupt stored sessions', () => {
    const account = new AccountClient('https://proj.supabase.co', 'k', memoryStore({ 'roomrise.parent-session.v1': '{oops' }), memoryStore())
    expect(account.signedIn).toBe(false)
  })
})
