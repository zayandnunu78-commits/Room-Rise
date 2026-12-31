import type { AgeTier } from './profiles'

/**
 * Social rules per age tier. Pure functions so the same decisions can be tested and, later, enforced on the server.
 * Principle: protect without isolating. Under-9 is parent-managed; 9-12 manages their own social life inside guardrails.
 * The player's age tier is a self-selected label on this device, not verified age.
 */
export type PrivacyKey = 'presence' | 'requests' | 'invites'
export type PresenceSetting = 'nobody' | 'friends' | 'friends-of-friends'
export type RequestSetting = 'nobody' | 'friend-code' | 'recent-players' | 'anyone'
export type InviteSetting = 'nobody' | 'friends' | 'friends-of-friends'
export type PrivacySettings = { presence: PresenceSetting; requests: RequestSetting; invites: InviteSetting }
export type Discovery = 'friend-code' | 'recent-players' | 'search'

type Range = { presence: PresenceSetting[]; requests: RequestSetting[]; invites: InviteSetting[] }
type TierRules = { friendRequests: 'parent-approved' | 'self'; discovery: Discovery[]; maxFriends: number; maxPending: number; privacyRange: Range }

export const SOCIAL: Record<AgeTier, TierRules> = {
  'under-9': { friendRequests: 'parent-approved', discovery: [], maxFriends: 20, maxPending: 5, privacyRange: { presence: ['nobody', 'friends'], requests: ['nobody'], invites: ['nobody', 'friends'] } },
  '9-12': { friendRequests: 'self', discovery: ['friend-code', 'recent-players'], maxFriends: 100, maxPending: 20, privacyRange: { presence: ['nobody', 'friends'], requests: ['nobody', 'recent-players', 'friend-code'], invites: ['nobody', 'friends'] } },
  '13+': { friendRequests: 'self', discovery: ['friend-code', 'recent-players', 'search'], maxFriends: 300, maxPending: 40, privacyRange: { presence: ['nobody', 'friends', 'friends-of-friends'], requests: ['nobody', 'recent-players', 'friend-code', 'anyone'], invites: ['nobody', 'friends', 'friends-of-friends'] } },
}

export const PRIVACY_DEFAULTS: Record<AgeTier, PrivacySettings> = {
  'under-9': { presence: 'nobody', requests: 'nobody', invites: 'friends' },
  '9-12': { presence: 'friends', requests: 'friend-code', invites: 'friends' },
  '13+': { presence: 'friends', requests: 'recent-players', invites: 'friends' },
}

const WHY: Record<string, { tier?: Partial<Record<AgeTier, string>>; text: string }> = {
  'needs-parent': { text: 'A parent or guardian has to say yes to this one. They can sign in to the parent account to change it.', tier: { 'under-9': 'A grown-up needs to say yes first. Ask them to sign in to the parent account.' } },
  'locked-by-parent': { text: 'A parent set this one, so it can’t be changed here.' },
  'out-of-range': { text: 'That option isn’t available for your age group. It helps keep everyone safe.', tier: { 'under-9': 'That setting isn’t available on your account.' } },
  'not-discoverable': { text: 'You can only add people you’ve played with, or who share their friend code with you.' },
  'they-closed-requests': { text: 'This player isn’t taking friend requests right now.' },
  blocked: { text: 'You can’t send a request to this player.' },
  'friend-limit': { text: 'Your friends list is full. Remove someone to add a new friend.' },
  'target-friend-limit': { text: 'This player’s friends list is full.' },
  'too-many-pending': { text: 'You have a lot of pending requests. Wait for some answers first.' },
  'already-friends': { text: 'You’re already friends.' },
  'already-pending': { text: 'A request is already waiting.' },
  self: { text: 'That’s you!' },
  'not-friends': { text: 'You can only invite friends.' },
  'invites-closed': { text: 'This player isn’t taking invites right now.' },
}
export function explain(code: string, tier?: AgeTier): string {
  const entry = WHY[code]
  return (tier && entry?.tier?.[tier]) ?? entry?.text ?? 'That isn’t available right now.'
}

export function isPrivacySettings(value: unknown): value is PrivacySettings {
  if (!value || typeof value !== 'object') return false
  const v = value as Record<string, unknown>
  const ok = <T extends string>(x: unknown, list: readonly T[]) => typeof x === 'string' && (list as readonly string[]).includes(x)
  return ok(v.presence, ['nobody', 'friends', 'friends-of-friends']) && ok(v.requests, ['nobody', 'friend-code', 'recent-players', 'anyone']) && ok(v.invites, ['nobody', 'friends', 'friends-of-friends'])
}

export type PrivacyUpdate = { applied: PrivacySettings; refused: { key: PrivacyKey; code: string; text: string }[] }

/**
 * A player changes what their tier allows. Under-9 players can make things stricter on their own;
 * loosening, and locking settings, needs a parent present (signed in to the parent account).
 */
export function updatePrivacy(input: { tier: AgeTier; current: PrivacySettings; patch: Partial<PrivacySettings>; parentPresent: boolean; locks?: PrivacyKey[] }): PrivacyUpdate {
  const { tier, current, patch, parentPresent, locks = [] } = input
  const applied: PrivacySettings = { ...current }
  const refused: PrivacyUpdate['refused'] = []
  const range = SOCIAL[tier].privacyRange
  for (const key of ['presence', 'requests', 'invites'] as const) {
    const value = patch[key]
    if (value === undefined || value === current[key]) continue
    const refuse = (code: string) => refused.push({ key, code, text: explain(code, tier) })
    if (locks.includes(key) && !parentPresent) { refuse('locked-by-parent'); continue }
    const allowed = range[key] as string[]
    if (!allowed.includes(value)) { refuse('out-of-range'); continue }
    if (tier === 'under-9' && !parentPresent) {
      const strictness = (v: string) => allowed.indexOf(v) // earlier in the list = stricter
      if (strictness(value) > strictness(current[key])) { refuse('needs-parent'); continue }
    }
    ;(applied as Record<string, string>)[key] = value
  }
  return { applied, refused }
}

/** What the person on the other end of a request/invite has chosen, and what this tier may do. */
export type SocialStore = {
  accountTier(id: string): AgeTier | undefined
  friends(id: string): Set<string>
  pendingOut(id: string): number
  hasPending(from: string, to: string): boolean
  blocks(id: string): Set<string>
  privacy(id: string): PrivacySettings
  recent(id: string): Set<string>
}
export type Decision = { ok: true; status: 'sent' | 'needs-parent-of-target' | 'needs-parent-of-sender' } | { ok: false; code: string; text: string }

export function canSendFriendRequest(from: string, to: string, store: SocialStore, via: Discovery): Decision {
  const a = store.accountTier(from), b = store.accountTier(to)
  const no = (code: string): Decision => ({ ok: false, code, text: explain(code, a) })
  if (!a || !b) return no('not-discoverable')
  if (from === to) return no('self')
  if (store.blocks(to).has(from) || store.blocks(from).has(to)) return no('blocked')
  if (store.friends(from).has(to)) return no('already-friends')
  if (store.hasPending(from, to)) return no('already-pending')
  if (store.friends(from).size >= SOCIAL[a].maxFriends) return no('friend-limit')
  if (store.friends(to).size >= SOCIAL[b].maxFriends) return no('target-friend-limit')
  if (store.pendingOut(from) >= SOCIAL[a].maxPending) return no('too-many-pending')
  if (!SOCIAL[a].discovery.includes(via)) return no('not-discoverable')
  if (via === 'recent-players' && !store.recent(from).has(to)) return no('not-discoverable')
  const rule = store.privacy(to).requests
  const accepted = rule === 'anyone' || (rule === 'recent-players' && (via === 'recent-players' || via === 'friend-code')) || (rule === 'friend-code' && via === 'friend-code')
  if (!accepted) return no('they-closed-requests')
  if (SOCIAL[b].friendRequests === 'parent-approved') return { ok: true, status: 'needs-parent-of-target' }
  if (SOCIAL[a].friendRequests === 'parent-approved') return { ok: true, status: 'needs-parent-of-sender' }
  return { ok: true, status: 'sent' }
}

export function presenceVisible(viewer: string, target: string, store: SocialStore): 'none' | 'online' | 'online+room' {
  if (viewer === target) return 'online+room'
  if (store.blocks(target).has(viewer) || store.blocks(viewer).has(target)) return 'none'
  const rule = store.privacy(target).presence
  if (rule === 'nobody') return 'none'
  const theirs = store.friends(target)
  if (theirs.has(viewer)) return 'online+room'
  if (rule === 'friends-of-friends' && [...theirs].some(id => store.friends(viewer).has(id))) return 'online'
  return 'none'
}

export function canInvite(from: string, to: string, store: SocialStore): Decision {
  const tier = store.accountTier(from)
  const no = (code: string): Decision => ({ ok: false, code, text: explain(code, tier) })
  if (store.blocks(to).has(from) || store.blocks(from).has(to)) return no('blocked')
  const rule = store.privacy(to).invites
  if (rule === 'nobody') return no('invites-closed')
  const friend = store.friends(from).has(to)
  if (rule === 'friends' && !friend) return no('not-friends')
  if (rule === 'friends-of-friends' && !friend && ![...store.friends(to)].some(id => store.friends(from).has(id))) return no('not-friends')
  return { ok: true, status: 'sent' }
}
