/**
 * Local-only player profiles. Nothing here is an identity or age-verification service: profiles and
 * age brackets live in this browser's localStorage and are never sent anywhere.
 */
export type AgeTier = 'junior' | 'youth' | 'standard'
export const AGE_TIERS: readonly AgeTier[] = ['junior', 'youth', 'standard']

export type Profile = {
  id: string
  username: string
  tier: AgeTier
  /** Salted digest of the optional local 4-digit lock. This is a convenience lock, not authentication. */
  pin?: string
  createdAt: number
  updatedAt: number
}

export type ProfileData = {
  version: 1
  profiles: Profile[]
  activeId: string
}

export type UsernameIssue = 'empty' | 'length' | 'charset' | 'profanity' | 'duplicate'
export type ProfileIssue = UsernameIssue | 'pin' | 'tier' | 'limit'

export type ProfileDraft = {
  username: string
  tier: AgeTier
  /** A 4-digit string sets a new PIN, null removes it, and undefined keeps the existing one. */
  pin?: string | null
}

export type SaveProfileResult = { ok: true; profile: Profile } | { ok: false; issue: ProfileIssue }

export const PROFILES_KEY = 'roomrise.profiles.v1'
export const MAX_PROFILES = 8
export const USERNAME_MIN = 3
export const USERNAME_MAX = 16

const USERNAME_RE = /^[A-Za-z][A-Za-z0-9_]*$/
const PIN_RE = /^\d{4}$/
const PIN_HASH_RE = /^(sha256|fnv1a):[a-z0-9-]+:[a-f0-9]+$/

const LEET: Record<string, string> = { '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't', '8': 'b', '@': 'a', '$': 's' }
// Deliberately short list for a first-pass local filter; server-side moderation is still required later.
const BLOCKED = ['fuck', 'shit', 'bitch', 'asshole', 'dick', 'cunt', 'nazi', 'rape', 'slut', 'whore', 'fag', 'nigg', 'retard', 'porn']

const ADJECTIVES = ['Sizzling', 'Neon', 'Bouncy', 'Cosmic', 'Sunny', 'Zippy', 'Rainbow', 'Fuzzy', 'Turbo', 'Glowing', 'Wobbly', 'Swift', 'Jolly', 'Pixel', 'Velvet', 'Electric', 'Bubbly', 'Daring']
const NOUNS = ['Mouse', 'Comet', 'Otter', 'Penguin', 'Toaster', 'Rocket', 'Panda', 'Falcon', 'Muffin', 'Llama', 'Dragon', 'Sparrow', 'Tiger', 'Noodle', 'Robot', 'Unicorn', 'Gecko', 'Meteor']

export function normalizeUsername(raw: string): string {
  return raw.trim().replace(/^@+/, '')
}

/** Fold leetspeak and separators so "F_u_C_k" is caught by the same basic list. */
export function containsProfanity(username: string): boolean {
  const folded = username.toLowerCase().replace(/[0134578@$]/g, char => LEET[char] ?? char).replace(/[^a-z0-9]/g, '')
  return BLOCKED.some(word => folded.includes(word))
}

export function checkUsername(raw: string, profiles: readonly Profile[] = [], ignoreId?: string): { ok: true; value: string } | { ok: false; issue: UsernameIssue } {
  const value = normalizeUsername(raw)
  if (!value) return { ok: false, issue: 'empty' }
  if (value.length < USERNAME_MIN || value.length > USERNAME_MAX) return { ok: false, issue: 'length' }
  if (!USERNAME_RE.test(value)) return { ok: false, issue: 'charset' }
  if (containsProfanity(value)) return { ok: false, issue: 'profanity' }
  if (profiles.some(profile => profile.id !== ignoreId && profile.username.toLowerCase() === value.toLowerCase())) return { ok: false, issue: 'duplicate' }
  return { ok: true, value }
}

export function randomUsername(existing: readonly string[] = [], random: () => number = Math.random): string {
  const taken = new Set(existing.map(name => normalizeUsername(name).toLowerCase()))
  for (let attempt = 0; attempt < 48; attempt += 1) {
    const adjective = ADJECTIVES[Math.floor(random() * ADJECTIVES.length)] ?? ADJECTIVES[0]
    const noun = NOUNS[Math.floor(random() * NOUNS.length)] ?? NOUNS[0]
    const suffix = attempt > 0 && random() < 0.45 ? String(2 + Math.floor(random() * 97)) : ''
    const name = `${adjective}${noun}${suffix}`.slice(0, USERNAME_MAX)
    if (!taken.has(name.toLowerCase()) && checkUsername(name).ok) return name
  }
  return `Riser${Math.floor(random() * 900 + 100)}`
}

export function isAgeTier(value: unknown): value is AgeTier {
  return value === 'junior' || value === 'youth' || value === 'standard'
}

export function randomId(random: () => number = Math.random): string {
  const uuid = globalThis.crypto?.randomUUID?.()
  if (uuid) return uuid
  return `p-${Math.floor(random() * 1e9).toString(36)}-${Date.now().toString(36)}`
}

function fallbackDigest(input: string): string {
  let hash = 0x811c9dc5
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return hash.toString(16).padStart(8, '0')
}

async function digestPin(pin: string, salt: string, algorithm: 'sha256' | 'fnv1a'): Promise<string> {
  if (algorithm === 'sha256') {
    const subtle = globalThis.crypto?.subtle
    if (subtle) {
      const bytes = new TextEncoder().encode(`${salt}:${pin}`)
      const digest = new Uint8Array(await subtle.digest('SHA-256', bytes))
      return `sha256:${salt}:${Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('')}`
    }
    return `fnv1a:${salt}:${fallbackDigest(`${salt}:${pin}`)}`
  }
  return `fnv1a:${salt}:${fallbackDigest(`${salt}:${pin}`)}`
}

export async function hashPin(pin: string, salt: string = randomId()): Promise<string> {
  const algorithm = globalThis.crypto?.subtle ? 'sha256' : 'fnv1a'
  return digestPin(pin, salt, algorithm)
}

export async function verifyPin(pin: string, stored: string | undefined): Promise<boolean> {
  if (!stored) return true
  const [algorithm, salt] = stored.split(':')
  if ((algorithm !== 'sha256' && algorithm !== 'fnv1a') || !salt) return false
  const candidate = await digestPin(pin, salt, algorithm)
  if (candidate.length !== stored.length) return false
  let mismatch = 0
  for (let i = 0; i < stored.length; i += 1) mismatch |= candidate.charCodeAt(i) ^ stored.charCodeAt(i)
  return mismatch === 0
}

function parseProfile(value: unknown): Profile | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const data = value as Record<string, unknown>
  if (typeof data.id !== 'string' || !data.id || data.id.length > 80) return null
  if (typeof data.username !== 'string') return null
  const username = normalizeUsername(data.username)
  if (!USERNAME_RE.test(username) || username.length < USERNAME_MIN || username.length > USERNAME_MAX) return null
  if (containsProfanity(username)) return null
  if (!isAgeTier(data.tier)) return null
  if (data.pin !== undefined && (typeof data.pin !== 'string' || !PIN_HASH_RE.test(data.pin))) return null
  const createdAt = typeof data.createdAt === 'number' && Number.isFinite(data.createdAt) ? data.createdAt : 0
  const updatedAt = typeof data.updatedAt === 'number' && Number.isFinite(data.updatedAt) ? data.updatedAt : createdAt
  return {
    id: data.id,
    username,
    tier: data.tier,
    ...(typeof data.pin === 'string' ? { pin: data.pin } : {}),
    createdAt,
    updatedAt,
  }
}

/** Parse untrusted stored JSON; malformed profiles are dropped rather than crashing the menu. */
export function parseProfiles(raw: string | null): ProfileData {
  if (!raw) return { version: 1, profiles: [], activeId: '' }
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return { version: 1, profiles: [], activeId: '' }
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return { version: 1, profiles: [], activeId: '' }
  const data = parsed as Record<string, unknown>
  if (data.version !== 1 || !Array.isArray(data.profiles)) return { version: 1, profiles: [], activeId: '' }
  const ids = new Set<string>()
  const names = new Set<string>()
  const profiles: Profile[] = []
  for (const value of data.profiles.slice(0, MAX_PROFILES)) {
    const profile = parseProfile(value)
    if (!profile || ids.has(profile.id) || names.has(profile.username.toLowerCase())) continue
    ids.add(profile.id)
    names.add(profile.username.toLowerCase())
    profiles.push(profile)
  }
  const activeId = typeof data.activeId === 'string' && profiles.some(profile => profile.id === data.activeId)
    ? data.activeId
    : profiles[0]?.id ?? ''
  return { version: 1, profiles, activeId }
}

export class ProfileStore {
  data: ProfileData

  constructor(private readonly storage: Pick<Storage, 'getItem' | 'setItem'> | undefined = globalThis.localStorage) {
    let raw: string | null = null
    try {
      raw = this.storage?.getItem(PROFILES_KEY) ?? null
    } catch {
      raw = null
    }
    this.data = parseProfiles(raw)
  }

  get profiles(): readonly Profile[] {
    return this.data.profiles
  }

  get active(): Profile | undefined {
    return this.data.profiles.find(profile => profile.id === this.data.activeId)
  }

  select(id: string): Profile | undefined {
    const profile = this.data.profiles.find(item => item.id === id)
    if (!profile) return undefined
    this.data.activeId = id
    this.persist()
    return profile
  }

  async save(draft: ProfileDraft, now = Date.now()): Promise<SaveProfileResult> {
    const check = checkUsername(draft.username, this.data.profiles)
    if (!check.ok) return { ok: false, issue: check.issue }
    if (!isAgeTier(draft.tier)) return { ok: false, issue: 'tier' }
    if (typeof draft.pin === 'string' && !PIN_RE.test(draft.pin)) return { ok: false, issue: 'pin' }
    if (this.data.profiles.length >= MAX_PROFILES) return { ok: false, issue: 'limit' }

    const pin = typeof draft.pin === 'string' ? await hashPin(draft.pin) : undefined
    const profile: Profile = {
      id: randomId(),
      username: check.value,
      tier: draft.tier,
      ...(pin ? { pin } : {}),
      createdAt: now,
      updatedAt: now,
    }
    this.data = { version: 1, profiles: [...this.data.profiles, profile], activeId: profile.id }
    this.persist()
    return { ok: true, profile }
  }

  async verify(id: string, pin: string): Promise<boolean> {
    const profile = this.data.profiles.find(item => item.id === id)
    if (!profile) return false
    return verifyPin(pin, profile.pin)
  }

  remove(id: string): void {
    const profiles = this.data.profiles.filter(profile => profile.id !== id)
    const activeId = this.data.activeId === id ? profiles[0]?.id ?? '' : this.data.activeId
    this.data = { version: 1, profiles, activeId }
    this.persist()
  }

  private persist(): void {
    try {
      this.storage?.setItem(PROFILES_KEY, JSON.stringify(this.data))
    } catch {
      // Storage can be unavailable in private browsing; the in-memory menu still works.
    }
  }
}
