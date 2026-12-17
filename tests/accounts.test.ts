import { describe, expect, it } from 'vitest'
import {
  checkUsername,
  containsProfanity,
  hashPin,
  MAX_PROFILES,
  parseProfiles,
  ProfileStore,
  PROFILES_KEY,
  randomUsername,
  verifyPin,
  type Profile,
} from '../src/engine/accounts'

const profile = (overrides: Partial<Profile> = {}): Profile => ({
  id: 'profile-a',
  username: 'Riser',
  tier: 'youth',
  createdAt: 1,
  updatedAt: 1,
  ...overrides,
})

function memory() {
  const map = new Map<string, string>()
  return { map, storage: { getItem: (key: string) => map.get(key) ?? null, setItem: (key: string, value: string) => void map.set(key, value) } }
}

describe('username rules', () => {
  it('normalizes the @ prefix and accepts safe names', () => {
    expect(checkUsername('@SizzlingMouse')).toEqual({ ok: true, value: 'SizzlingMouse' })
    expect(checkUsername('  Neon_Otter7 ')).toEqual({ ok: true, value: 'Neon_Otter7' })
  })

  it('rejects empty, short, long, and non-username text', () => {
    expect(checkUsername('')).toEqual({ ok: false, issue: 'empty' })
    expect(checkUsername('@')).toEqual({ ok: false, issue: 'empty' })
    expect(checkUsername('ab')).toEqual({ ok: false, issue: 'length' })
    expect(checkUsername('a'.repeat(17))).toEqual({ ok: false, issue: 'length' })
    expect(checkUsername('7Riser')).toEqual({ ok: false, issue: 'charset' })
    expect(checkUsername('Riser Cat')).toEqual({ ok: false, issue: 'charset' })
    expect(checkUsername('Riser-Cat')).toEqual({ ok: false, issue: 'charset' })
  })

  it('catches basic profanity including separators and leetspeak', () => {
    expect(containsProfanity('SizzlingMouse')).toBe(false)
    expect(containsProfanity('F_u_C_k')).toBe(true)
    expect(containsProfanity('Sh1tHead')).toBe(true)
    expect(containsProfanity('@$$hole')).toBe(true)
    expect(checkUsername('fuck')).toEqual({ ok: false, issue: 'profanity' })
  })

  it('rejects duplicate names case-insensitively but allows the edited profile', () => {
    const existing = [profile({ id: 'one', username: 'Riser' })]
    expect(checkUsername('riser', existing)).toEqual({ ok: false, issue: 'duplicate' })
    expect(checkUsername('Riser', existing, 'one')).toEqual({ ok: true, value: 'Riser' })
  })

  it('generates unique readable names', () => {
    expect(randomUsername([], () => 0)).toBe('SizzlingMouse')
    expect(randomUsername(['SizzlingMouse'], () => 0)).toBe('SizzlingMouse2')
    const generated = randomUsername(['SizzlingMouse'], () => 0.99)
    expect(generated.length).toBeLessThanOrEqual(16)
    expect(checkUsername(generated).ok).toBe(true)
  })
})

describe('local PIN digest', () => {
  it('stores a salted digest and verifies the four digits', async () => {
    const digest = await hashPin('1234', 'salt-a')
    expect(digest).toMatch(/^sha256:salt-a:[a-f0-9]{64}$/)
    expect(digest).not.toContain('1234')
    expect(await verifyPin('1234', digest)).toBe(true)
    expect(await verifyPin('9999', digest)).toBe(false)
    expect(await verifyPin('1234', undefined)).toBe(true)
    expect(await verifyPin('1234', 'sha256:salt-a:deadbeef')).toBe(false)
    expect(await verifyPin('1234', 'bogus')).toBe(false)
  })
})

describe('profile parsing', () => {
  it('falls back to an empty store for missing, corrupt, or foreign data', () => {
    expect(parseProfiles(null)).toEqual({ version: 1, profiles: [], activeId: '' })
    expect(parseProfiles('{nope')).toEqual({ version: 1, profiles: [], activeId: '' })
    expect(parseProfiles('[]')).toEqual({ version: 1, profiles: [], activeId: '' })
    expect(parseProfiles(JSON.stringify({ version: 99, profiles: [] }))).toEqual({ version: 1, profiles: [], activeId: '' })
  })

  it('drops malformed profiles, duplicate names, and unknown tiers', () => {
    const parsed = parseProfiles(JSON.stringify({
      version: 1,
      activeId: 'missing',
      profiles: [
        profile(),
        profile({ id: 'dup', username: 'riser' }),
        profile({ id: 'bad-tier', username: 'NeonOtter', tier: 'toddler' as never }),
        profile({ id: 'bad-pin', username: 'PixelCat', pin: '1234' }),
        profile({ id: 'bad-name', username: 'fuck' }),
        'nope',
      ],
    }))
    expect(parsed.profiles.map(item => item.id)).toEqual(['profile-a'])
    expect(parsed.activeId).toBe('profile-a')
  })

  it('keeps a valid active profile and caps the list', () => {
    const profiles = Array.from({ length: MAX_PROFILES + 4 }, (_, index) => profile({ id: `p${index}`, username: `Riser${index}` }))
    const parsed = parseProfiles(JSON.stringify({ version: 1, activeId: 'p3', profiles }))
    expect(parsed.profiles).toHaveLength(MAX_PROFILES)
    expect(parsed.activeId).toBe('p3')
  })
})

describe('ProfileStore', () => {
  it('saves a local profile with a hashed PIN, persists it, and selects it', async () => {
    const { map, storage } = memory()
    const store = new ProfileStore(storage)
    expect(store.active).toBeUndefined()
    const result = await store.save({ username: '@SizzlingMouse', tier: 'youth', pin: '2468' }, 100)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(store.active?.username).toBe('SizzlingMouse')
    expect(store.active?.tier).toBe('youth')
    expect(store.active?.pin).toMatch(/^sha256:/)
    expect(store.active?.pin).not.toContain('2468')
    expect(map.has(PROFILES_KEY)).toBe(true)

    const reloaded = new ProfileStore(storage)
    expect(reloaded.profiles).toHaveLength(1)
    expect(reloaded.active?.id).toBe(result.profile.id)
    expect(await reloaded.verify(result.profile.id, '2468')).toBe(true)
    expect(await reloaded.verify(result.profile.id, '0000')).toBe(false)
  })

  it('validates the username, tier, PIN, duplicate names, and profile cap', async () => {
    const { storage } = memory()
    const store = new ProfileStore(storage)
    expect(await store.save({ username: '', tier: 'youth' })).toEqual({ ok: false, issue: 'empty' })
    expect(await store.save({ username: 'Riser', tier: 'youth', pin: '12' })).toEqual({ ok: false, issue: 'pin' })
    expect(await store.save({ username: 'Riser', tier: 'nope' as never })).toEqual({ ok: false, issue: 'tier' })
    expect((await store.save({ username: 'Riser', tier: 'junior' })).ok).toBe(true)
    expect(await store.save({ username: 'riser', tier: 'youth' })).toEqual({ ok: false, issue: 'duplicate' })
    for (let index = 1; index < MAX_PROFILES; index += 1) {
      expect((await store.save({ username: `Riser${index}`, tier: 'standard' })).ok).toBe(true)
    }
    expect(await store.save({ username: 'Overflow', tier: 'standard' })).toEqual({ ok: false, issue: 'limit' })
  })

  it('selects and removes profiles, falling back to the first remaining profile', async () => {
    const { storage } = memory()
    const store = new ProfileStore(storage)
    const first = await store.save({ username: 'FirstRiser', tier: 'junior' })
    const second = await store.save({ username: 'SecondRiser', tier: 'standard' })
    if (!first.ok || !second.ok) throw new Error('setup failed')
    expect(store.active?.id).toBe(second.profile.id)
    expect(store.select(first.profile.id)?.username).toBe('FirstRiser')
    expect(store.active?.id).toBe(first.profile.id)
    expect(store.select('missing')).toBeUndefined()
    store.remove(first.profile.id)
    expect(store.active?.id).toBe(second.profile.id)
    store.remove(second.profile.id)
    expect(store.active).toBeUndefined()
  })

  it('keeps working when storage is blocked', async () => {
    const broken = { getItem: () => { throw new Error('denied') }, setItem: () => { throw new Error('quota') } }
    const store = new ProfileStore(broken)
    expect(store.profiles).toEqual([])
    const result = await store.save({ username: 'OfflineRiser', tier: 'standard' })
    expect(result.ok).toBe(true)
    expect(store.active?.username).toBe('OfflineRiser')
  })
})
