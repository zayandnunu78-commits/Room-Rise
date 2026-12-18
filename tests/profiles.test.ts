import { describe, expect, it } from 'vitest'
import { ProfileStore, PROFILE_KEY, randomUsername, normalizeUsername, usernameError } from '../src/engine/profiles'

function memoryStorage(seed?: Record<string, string>) {
  const data = new Map(Object.entries(seed ?? {}))
  return { data, getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => { data.set(key, value) } }
}

describe('local profiles', () => {
  it('normalizes handles and rejects empty, short, or profane names', () => {
    expect(normalizeUsername('  @@Sizzling Mouse  ')).toBe('SizzlingMouse')
    expect(usernameError('@@')).toBe('required')
    expect(usernameError('@ab')).toBe('length')
    expect(usernameError('@Bad_fuck_Name')).toBe('profanity')
    expect(usernameError('@NeonOtter')).toBeNull()
    expect(randomUsername()).toMatch(/^[A-Za-z]+[A-Za-z]+$/)
  })

  it('persists profiles in its own key and never overwrites the legacy save', async () => {
    const storage = memoryStorage({ 'game3d.save': '{"legacy":true}' })
    const store = new ProfileStore(storage)
    const { profile, persisted } = await store.save('@SizzlingMouse', '9-12')
    expect(persisted).toBe(true)
    expect(profile.username).toBe('SizzlingMouse')
    expect(storage.data.get('game3d.save')).toBe('{"legacy":true}')
    expect(JSON.parse(storage.data.get(PROFILE_KEY)!).activeId).toBe(profile.id)
    expect(new ProfileStore(storage).active?.tier).toBe('9-12')
  })

  it('stores only a salted PIN verifier and requires the correct PIN to switch profiles', async () => {
    const storage = memoryStorage()
    const store = new ProfileStore(storage)
    const first = await store.save('@SizzlingMouse', 'under-9', '1234')
    const raw = storage.data.get(PROFILE_KEY)!
    expect(raw).not.toContain('1234')
    expect(first.profile.pin?.salt).toMatch(/^[0-9a-f]{32}$/)
    expect(first.profile.pin?.hash).toMatch(/^[0-9a-f]{64}$/)
    const second = await store.save('@NeonOtter', '13+')
    expect(await store.activate(first.profile.id, '0000')).toBe(false)
    expect(store.active?.id).toBe(second.profile.id)
    expect(await store.activate(first.profile.id, '1234')).toBe(true)
    expect(store.active?.id).toBe(first.profile.id)
  })

  it('rejects duplicate usernames on the same device', async () => {
    const store = new ProfileStore(memoryStorage())
    await store.save('@SizzlingMouse', '13+')
    await expect(store.save('@sizzlingmouse', '13+')).rejects.toThrow('duplicate')
  })
})
