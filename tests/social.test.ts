import { describe, expect, it } from 'vitest'
import { PRIVACY_DEFAULTS, SOCIAL, canInvite, canSendFriendRequest, explain, isPrivacySettings, presenceVisible, updatePrivacy, type PrivacySettings, type SocialStore } from '../src/engine/social'
import type { AgeTier } from '../src/engine/profiles'

function world(tiers: Record<string, AgeTier>) {
  const friends: Record<string, Set<string>> = {}, blocks: Record<string, Set<string>> = {}, recent: Record<string, Set<string>> = {}, priv: Record<string, PrivacySettings> = {}, pending: Record<string, Set<string>> = {}
  const get = <T,>(m: Record<string, T>, k: string, d: () => T) => (m[k] ??= d())
  const store: SocialStore = {
    accountTier: id => tiers[id], friends: id => get(friends, id, () => new Set()), blocks: id => get(blocks, id, () => new Set()), recent: id => get(recent, id, () => new Set()),
    privacy: id => (priv[id] ??= { ...PRIVACY_DEFAULTS[tiers[id]] }), pendingOut: id => get(pending, id, () => new Set()).size, hasPending: (a, b) => get(pending, a, () => new Set()).has(b),
  }
  return { store, priv, pending: (id: string) => get(pending, id, () => new Set<string>()), friends: store.friends, blocks: store.blocks, recent: store.recent }
}

describe('9-12 independence', () => {
  it('can add friends themselves by friend code or from players they have met, but never by searching strangers', () => {
    const w = world({ k: '9-12', j: '9-12', t: '13+' }); w.priv.j = { presence: 'friends', requests: 'recent-players', invites: 'friends' }; w.recent('k').add('j')
    expect(canSendFriendRequest('k', 'j', w.store, 'friend-code')).toMatchObject({ ok: true, status: 'sent' })
    expect(canSendFriendRequest('k', 'j', w.store, 'recent-players')).toMatchObject({ ok: true })
    w.priv.t = { presence: 'friends', requests: 'anyone', invites: 'friends' }
    expect(canSendFriendRequest('k', 't', w.store, 'search')).toMatchObject({ ok: false, code: 'not-discoverable' })
    expect(canSendFriendRequest('k', 't', w.store, 'recent-players')).toMatchObject({ ok: false, code: 'not-discoverable' })
  })
  it('respects the other player’s privacy, blocks, limits and duplicates, with plain-language reasons', () => {
    const w = world({ k: '9-12', j: '9-12' })
    expect(canSendFriendRequest('k', 'j', w.store, 'recent-players')).toMatchObject({ ok: false })
    expect(canSendFriendRequest('k', 'j', w.store, 'friend-code')).toMatchObject({ ok: true })
    w.blocks('j').add('k'); const blocked = canSendFriendRequest('k', 'j', w.store, 'friend-code')
    expect(blocked).toMatchObject({ ok: false, code: 'blocked' }); if (!blocked.ok) expect(blocked.text.length).toBeGreaterThan(10); w.blocks('j').delete('k')
    w.friends('k').add('j'); expect(canSendFriendRequest('k', 'j', w.store, 'friend-code')).toMatchObject({ code: 'already-friends' }); w.friends('k').delete('j')
    for (let i = 0; i < SOCIAL['9-12'].maxPending; i++) w.pending('k').add(`x${i}`)
    expect(canSendFriendRequest('k', 'j', w.store, 'friend-code')).toMatchObject({ code: 'too-many-pending' })
  })
  it('changes their own privacy choices within the 9-12 range, never to “anyone”', () => {
    const cur = PRIVACY_DEFAULTS['9-12']
    const ok = updatePrivacy({ tier: '9-12', current: cur, patch: { presence: 'nobody', requests: 'recent-players' }, parentPresent: false })
    expect(ok.applied).toMatchObject({ presence: 'nobody', requests: 'recent-players' }); expect(ok.refused).toHaveLength(0)
    const bad = updatePrivacy({ tier: '9-12', current: cur, patch: { requests: 'anyone', presence: 'friends-of-friends' }, parentPresent: false })
    expect(bad.refused).toHaveLength(2); expect(bad.applied).toEqual(cur)
  })
})

describe('under-9 stays parent-managed', () => {
  it('is closed to requests by default and has no discovery of its own', () => {
    const w = world({ s: 'under-9', k: '9-12' })
    expect(canSendFriendRequest('k', 's', w.store, 'friend-code')).toMatchObject({ ok: false, code: 'they-closed-requests' })
    expect(canSendFriendRequest('s', 'k', w.store, 'friend-code')).toMatchObject({ ok: false, code: 'not-discoverable' })
  })
  it('can tighten settings alone, but loosening or locking needs a parent', () => {
    const cur: PrivacySettings = { presence: 'friends', requests: 'nobody', invites: 'friends' }
    expect(updatePrivacy({ tier: 'under-9', current: cur, patch: { presence: 'nobody' }, parentPresent: false }).applied.presence).toBe('nobody')
    const loosen = updatePrivacy({ tier: 'under-9', current: { ...cur, presence: 'nobody' }, patch: { presence: 'friends' }, parentPresent: false })
    expect(loosen.refused[0].code).toBe('needs-parent'); expect(loosen.refused[0].text).toContain('grown-up')
    expect(updatePrivacy({ tier: 'under-9', current: { ...cur, presence: 'nobody' }, patch: { presence: 'friends' }, parentPresent: true }).applied.presence).toBe('friends')
    expect(updatePrivacy({ tier: 'under-9', current: cur, patch: { invites: 'nobody' }, parentPresent: false, locks: ['invites'] }).refused[0].code).toBe('locked-by-parent')
  })
  it('a parent still cannot push under-9 past the tier’s own limits', () => {
    const r = updatePrivacy({ tier: 'under-9', current: PRIVACY_DEFAULTS['under-9'], patch: { requests: 'anyone' }, parentPresent: true })
    expect(r.refused[0].code).toBe('out-of-range')
  })
})

describe('presence, invites and wording', () => {
  it('shows presence only as the owner allows', () => {
    const w = world({ a: '9-12', b: '9-12', c: '9-12' }); w.friends('a').add('b')
    expect(presenceVisible('b', 'a', w.store)).toBe('online+room'); expect(presenceVisible('c', 'a', w.store)).toBe('none')
    w.priv.a = { presence: 'nobody', requests: 'nobody', invites: 'friends' }; expect(presenceVisible('b', 'a', w.store)).toBe('none')
    w.priv.a = { presence: 'friends', requests: 'nobody', invites: 'friends' }; w.blocks('a').add('b'); expect(presenceVisible('b', 'a', w.store)).toBe('none')
  })
  it('invites follow friendship and the receiver’s setting', () => {
    const w = world({ a: '9-12', b: '9-12' })
    expect(canInvite('a', 'b', w.store)).toMatchObject({ ok: false, code: 'not-friends' }); w.friends('a').add('b'); expect(canInvite('a', 'b', w.store)).toMatchObject({ ok: true })
    w.priv.b = { presence: 'friends', requests: 'nobody', invites: 'nobody' }; expect(canInvite('a', 'b', w.store)).toMatchObject({ code: 'invites-closed' })
  })
  it('only 13+ can search; 9-12 never gets the open "anyone" setting; explanations exist', () => {
    expect(SOCIAL['13+'].discovery).toContain('search'); expect(SOCIAL['9-12'].discovery).not.toContain('search')
    expect(SOCIAL['9-12'].privacyRange.requests).not.toContain('anyone')
    expect(isPrivacySettings(PRIVACY_DEFAULTS['9-12'])).toBe(true); expect(isPrivacySettings({ presence: 'everyone' })).toBe(false)
    expect(explain('nope')).toContain('isn’t available')
  })
})
