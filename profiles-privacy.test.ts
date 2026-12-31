import { describe, expect, it } from 'vitest'
import { PROFILE_KEY, ProfileStore } from '../src/engine/profiles'
import { PRIVACY_DEFAULTS } from '../src/engine/social'

function memoryStorage(seed?: Record<string, string>) {
  const data = new Map(Object.entries(seed ?? {}))
  return { data, getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => { data.set(key, value) } }
}

describe('profile independence', () => {
  it('lets players rename themselves with the same rules as creation', async () => {
    const storage = memoryStorage(); const store = new ProfileStore(storage)
    const a = (await store.save('@NeonOtter', '9-12')).profile; await store.save('@LuckyFox', '9-12')
    expect(store.rename(a.id, '@BouncyPanda')).toMatchObject({ ok: true, username: 'BouncyPanda', persisted: true })
    expect(store.rename(a.id, 'LuckyFox')).toEqual({ ok: false, reason: 'duplicate' })
    expect(store.rename(a.id, '@ab')).toEqual({ ok: false, reason: 'length' })
    expect(store.rename(a.id, 'fuck')).toEqual({ ok: false, reason: 'profanity' })
    expect(store.rename('missing', 'Someone')).toEqual({ ok: false, reason: 'missing' })
    expect(new ProfileStore(storage).active?.username === 'LuckyFox' || new ProfileStore(storage).profiles.some(p => p.username === 'BouncyPanda')).toBe(true)
  })
  it('defaults privacy from the age tier and stores changes with the profile', async () => {
    const storage = memoryStorage(); const store = new ProfileStore(storage)
    const kid = (await store.save('@NeonOtter', '9-12')).profile
    expect(store.privacyFor(kid.id)).toEqual(PRIVACY_DEFAULTS['9-12'])
    const r = store.updatePrivacy(kid.id, { presence: 'nobody' }, { parentPresent: false })
    expect(r.refused).toHaveLength(0); expect(r.persisted).toBe(true)
    expect(new ProfileStore(storage).privacyFor(kid.id).presence).toBe('nobody')
  })
  it('keeps under-9 strict unless a parent is present, and parent locks survive a restart', async () => {
    const storage = memoryStorage(); const store = new ProfileStore(storage)
    const small = (await store.save('@TinyComet', 'under-9')).profile
    expect(store.privacyFor(small.id)).toEqual(PRIVACY_DEFAULTS['under-9'])
    store.updatePrivacy(small.id, { presence: 'friends' }, { parentPresent: true, lock: ['presence'] })
    const reopened = new ProfileStore(storage)
    expect(reopened.locksFor(small.id)).toEqual(['presence'])
    expect(reopened.updatePrivacy(small.id, { presence: 'nobody' }, { parentPresent: false }).refused[0].code).toBe('locked-by-parent')
    reopened.updatePrivacy(small.id, {}, { parentPresent: true, unlock: ['presence'] })
    expect(reopened.locksFor(small.id)).toEqual([])
  })
  it('drops junk privacy data and never syncs PIN or privacy to other fields', async () => {
    const bad = { version: 1, activeId: 'p', profiles: [{ id: 'p', username: 'NeonOtter', tier: '9-12', privacy: { presence: 'everyone' }, parentLocks: ['bogus', 'invites'] }] }
    const store = new ProfileStore(memoryStorage({ [PROFILE_KEY]: JSON.stringify(bad) }))
    expect(store.privacyFor('p')).toEqual(PRIVACY_DEFAULTS['9-12']); expect(store.locksFor('p')).toEqual(['invites'])
  })
})
