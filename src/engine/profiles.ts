import { PRIVACY_DEFAULTS, isPrivacySettings, updatePrivacy, type PrivacyKey, type PrivacySettings, type PrivacyUpdate } from './social'

export type AgeTier = 'under-9' | '9-12' | '13+'

export type LocalProfile = {
  id: string
  username: string
  tier: AgeTier
  pin?: { salt: string; hash: string }
  /** The player's own privacy choices (device-local). Defaults come from the age tier. */
  privacy?: PrivacySettings
  /** Settings a parent locked while signed in to the parent account. */
  parentLocks?: PrivacyKey[]
}

type ProfileRecord = { version: 1; activeId: string | null; profiles: LocalProfile[] }

export const PROFILE_KEY = 'roomrise.local-profiles.v1'
const EMPTY: ProfileRecord = { version: 1, activeId: null, profiles: [] }
const BAD_WORDS = ['asshole', 'bastard', 'bitch', 'cock', 'cunt', 'fuck', 'nigger', 'piss', 'shit', 'slut', 'whore']
const BLOCKED = new Set(BAD_WORDS)
const TIERS = new Set<AgeTier>(['under-9', '9-12', '13+'])

export function normalizeUsername(value: string): string {
  return value.trim().replace(/^@+/, '').replace(/[^a-zA-Z0-9_]/g, '').slice(0, 16)
}

export function usernameError(value: string): 'required' | 'length' | 'profanity' | null {
  const username = normalizeUsername(value)
  if (!username) return 'required'
  if (username.length < 3 || username.length > 16) return 'length'
  const words = username.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean)
  if (words.some(word => BLOCKED.has(word))) return 'profanity'
  return null
}

function validPin(pin: string): boolean {
  return /^\d{4}$/.test(pin)
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')
}

function hexToBytes(hex: string): Uint8Array {
  return Uint8Array.from(hex.match(/.{2}/g) ?? [], byte => Number.parseInt(byte, 16))
}

async function derivePinHash(pin: string, salt: Uint8Array): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits'])
  const saltBuffer = new ArrayBuffer(salt.byteLength)
  new Uint8Array(saltBuffer).set(salt)
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt: saltBuffer, iterations: 120_000, hash: 'SHA-256' }, key, 256)
  return bytesToHex(new Uint8Array(bits))
}

export async function makePinVerifier(pin: string): Promise<{ salt: string; hash: string }> {
  if (!validPin(pin)) throw new Error('PIN must contain exactly four digits.')
  const salt = crypto.getRandomValues(new Uint8Array(16))
  return { salt: bytesToHex(salt), hash: await derivePinHash(pin, salt) }
}

export async function checkPin(pin: string, verifier: { salt: string; hash: string }): Promise<boolean> {
  if (!validPin(pin)) return false
  const actual = await derivePinHash(pin, hexToBytes(verifier.salt))
  return actual.length === verifier.hash.length && actual === verifier.hash
}

function parseRecord(raw: string | null): ProfileRecord {
  if (!raw) return { ...EMPTY, profiles: [] }
  try {
    const value = JSON.parse(raw) as Record<string, unknown>
    if (value.version !== 1 || !Array.isArray(value.profiles)) return { ...EMPTY, profiles: [] }
    const profiles = value.profiles.flatMap((entry): LocalProfile[] => {
      if (!entry || typeof entry !== 'object') return []
      const item = entry as Record<string, unknown>
      if (typeof item.id !== 'string' || typeof item.username !== 'string' || !TIERS.has(item.tier as AgeTier)) return []
      const username = normalizeUsername(item.username)
      if (!username || usernameError(username)) return []
      let pin: LocalProfile['pin']
      if (item.pin && typeof item.pin === 'object') {
        const stored = item.pin as Record<string, unknown>
        if (typeof stored.salt === 'string' && /^[0-9a-f]{32}$/.test(stored.salt) && typeof stored.hash === 'string' && /^[0-9a-f]{64}$/.test(stored.hash)) {
          pin = { salt: stored.salt, hash: stored.hash }
        }
      }
      const privacy = isPrivacySettings(item.privacy) ? { ...item.privacy } : undefined
      const parentLocks = Array.isArray(item.parentLocks) ? item.parentLocks.filter((key): key is PrivacyKey => key === 'presence' || key === 'requests' || key === 'invites') : []
      return [{ id: item.id, username, tier: item.tier as AgeTier, ...(pin ? { pin } : {}), ...(privacy ? { privacy } : {}), ...(parentLocks.length ? { parentLocks } : {}) }]
    })
    const requestedActive = typeof value.activeId === 'string' ? value.activeId : null
    return { version: 1, profiles, activeId: profiles.some(profile => profile.id === requestedActive) ? requestedActive : null }
  } catch {
    return { ...EMPTY, profiles: [] }
  }
}

export class ProfileStore {
  private record: ProfileRecord
  private persistenceFailed = false

  constructor(private readonly storage: Pick<Storage, 'getItem' | 'setItem'> | undefined = globalThis.localStorage) {
    let raw: string | null = null
    try { raw = this.storage?.getItem(PROFILE_KEY) ?? null } catch { this.persistenceFailed = true }
    this.record = parseRecord(raw)
  }

  get profiles(): LocalProfile[] { return this.record.profiles.map(profile => ({ ...profile, pin: profile.pin ? { ...profile.pin } : undefined, privacy: profile.privacy ? { ...profile.privacy } : undefined, parentLocks: profile.parentLocks ? [...profile.parentLocks] : undefined })) }
  get active(): LocalProfile | undefined { return this.record.profiles.find(profile => profile.id === this.record.activeId) }
  get activeId(): string | null { return this.record.activeId }
  get persistenceUnavailable(): boolean { return this.persistenceFailed }

  async save(usernameInput: string, tier: AgeTier, pin?: string): Promise<{ profile: LocalProfile; persisted: boolean }> {
    const error = usernameError(usernameInput)
    if (error) throw new Error(error)
    if (!TIERS.has(tier)) throw new Error('Choose one of the listed local age tiers.')
    const username = normalizeUsername(usernameInput)
    const duplicate = this.record.profiles.find(profile => profile.username.toLowerCase() === username.toLowerCase())
    if (duplicate) throw new Error('duplicate')
    const profile: LocalProfile = { id: crypto.randomUUID(), username, tier, ...(pin ? { pin: await makePinVerifier(pin) } : {}) }
    this.record.profiles.push(profile)
    this.record.activeId = profile.id
    return { profile: { ...profile }, persisted: this.persist() }
  }

  /** Merge a profile restored from the signed-in parent account without syncing local PIN verifiers. */
  importCloud(profile: { id: string; username: string; tier: AgeTier }): boolean {
    if (typeof profile.id !== 'string' || !profile.id || !TIERS.has(profile.tier)) return false
    const username = normalizeUsername(profile.username)
    if (usernameError(username)) return false
    const byId = this.record.profiles.find(item => item.id === profile.id)
    if (byId) return false
    const duplicate = this.record.profiles.find(item => item.username.toLowerCase() === username.toLowerCase())
    if (duplicate) return false
    this.record.profiles.push({ id: profile.id, username, tier: profile.tier })
    if (!this.record.activeId) this.record.activeId = profile.id
    this.persist()
    return true
  }

  /** The player's privacy settings, falling back to the safe default for their age tier. */
  privacyFor(id: string): PrivacySettings {
    const profile = this.record.profiles.find(item => item.id === id)
    return profile ? { ...(profile.privacy ?? PRIVACY_DEFAULTS[profile.tier]) } : { ...PRIVACY_DEFAULTS['under-9'] }
  }

  locksFor(id: string): PrivacyKey[] { return [...(this.record.profiles.find(item => item.id === id)?.parentLocks ?? [])] }

  /** Apply the player's privacy choices. Rules (tier ranges, parent locks, under-9 tightening only) live in social.ts. */
  updatePrivacy(id: string, patch: Partial<PrivacySettings>, options: { parentPresent: boolean; lock?: PrivacyKey[]; unlock?: PrivacyKey[] }): PrivacyUpdate & { persisted: boolean } {
    const profile = this.record.profiles.find(item => item.id === id)
    if (!profile) return { applied: { ...PRIVACY_DEFAULTS['under-9'] }, refused: [], persisted: false }
    const result = updatePrivacy({ tier: profile.tier, current: this.privacyFor(id), patch, parentPresent: options.parentPresent, locks: profile.parentLocks })
    profile.privacy = result.applied
    if (options.parentPresent) {
      const locks = new Set(profile.parentLocks ?? [])
      for (const key of options.lock ?? []) locks.add(key)
      for (const key of options.unlock ?? []) locks.delete(key)
      profile.parentLocks = locks.size ? [...locks] : undefined
    }
    return { ...result, persisted: this.persist() }
  }

  /** Players choose and change their own handle. Same rules as creation. */
  rename(id: string, usernameInput: string): { ok: true; username: string; persisted: boolean } | { ok: false; reason: 'required' | 'length' | 'profanity' | 'duplicate' | 'missing' } {
    const profile = this.record.profiles.find(item => item.id === id)
    if (!profile) return { ok: false, reason: 'missing' }
    const error = usernameError(usernameInput)
    if (error) return { ok: false, reason: error }
    const username = normalizeUsername(usernameInput)
    if (this.record.profiles.some(item => item.id !== id && item.username.toLowerCase() === username.toLowerCase())) return { ok: false, reason: 'duplicate' }
    profile.username = username
    return { ok: true, username, persisted: this.persist() }
  }

  async activate(id: string, pin?: string): Promise<boolean> {
    const profile = this.record.profiles.find(item => item.id === id)
    if (!profile) return false
    if (profile.pin && (!pin || !(await checkPin(pin, profile.pin)))) return false
    this.record.activeId = id
    this.persist()
    return true
  }

  private persist(): boolean {
    try {
      this.storage?.setItem(PROFILE_KEY, JSON.stringify(this.record))
      this.persistenceFailed = !this.storage
      return !this.persistenceFailed
    } catch {
      this.persistenceFailed = true
      return false
    }
  }
}

export function randomUsername(random = Math.random): string {
  const first = ['Sizzling', 'Neon', 'Lucky', 'Bouncy', 'Cosmic', 'Mellow', 'Sunny', 'Turbo']
  const second = ['Mouse', 'Comet', 'Panda', 'Otter', 'Fox', 'Koala', 'Raccoon', 'Penguin']
  return `${first[Math.floor(random() * first.length)]}${second[Math.floor(random() * second.length)]}`
}
