import type { CloudProfile } from './account'
import type { LocalProfile } from './profiles'
import { LEADERBOARD_SIZE, defaultSave, parseSave, type SaveData, type ScoreEntry } from './save'

/**
 * Cloud-sync planning. Pure, so it can be tested without a network.
 * Rules: never replace real progress with defaults (in either direction); when both sides have progress,
 * merge instead of picking a winner; a failed upload never touches local data.
 */
export type SyncPlan = {
  /** Cloud profiles this device doesn't have yet. */
  imports: CloudProfile[]
  /** Rows to write to the cloud. */
  pushes: { profile: LocalProfile; save: SaveData }[]
  /** New device save to apply locally (restored or merged progress), or null to leave it alone. */
  nextLocalSave: SaveData | null
}

/** True when the save is what a brand-new install would have (the language choice doesn't count as progress). */
export function isPristineSave(data: SaveData): boolean {
  const base = defaultSave()
  return JSON.stringify({ ...data, locale: '' }) === JSON.stringify({ ...base, locale: '' })
}

const sameSave = (a: SaveData, b: SaveData) => JSON.stringify(a) === JSON.stringify(b)
const scoreKey = (e: ScoreEntry) => `${e.name}|${e.score}|${e.seconds}|${e.at}`

/** Settings follow the device that is playing; scores from both sides are kept. */
export function mergeSaves(preferred: SaveData, other: SaveData): SaveData {
  const seen = new Set<string>()
  const leaderboard = [...preferred.leaderboard, ...other.leaderboard]
    .filter(entry => { const key = scoreKey(entry); if (seen.has(key)) return false; seen.add(key); return true })
    .sort((a, b) => b.score - a.score || a.seconds - b.seconds || a.at - b.at)
    .slice(0, LEADERBOARD_SIZE)
  return {
    ...preferred,
    locale: preferred.locale || other.locale,
    tutorialDone: preferred.tutorialDone || other.tutorialDone,
    playerName: preferred.playerName !== defaultSave().playerName ? preferred.playerName : other.playerName,
    leaderboard,
  }
}

/** A cloud row's save, or null when it holds nothing worth keeping. */
function cloudSave(row: CloudProfile): SaveData | null {
  if (!row.save_data) return null
  const parsed = parseSave(JSON.stringify(row.save_data))
  return isPristineSave(parsed) ? null : parsed
}

export function planSync(input: { local: LocalProfile[]; remote: CloudProfile[]; save: SaveData; activeId: string | null }): SyncPlan {
  const { local, remote, save, activeId } = input
  const localIds = new Set(local.map(profile => profile.id))
  const remoteById = new Map(remote.map(row => [row.id, row]))
  const imports = remote.filter(row => !localIds.has(row.id))

  let nextLocalSave: SaveData | null = null
  if (isPristineSave(save)) {
    const source = remote.find(row => row.id === activeId && cloudSave(row)) ?? (local.length === 0 ? remote.find(row => cloudSave(row)) : undefined)
    if (source) nextLocalSave = cloudSave(source)
  }
  let effective = nextLocalSave ?? save

  const pushes: SyncPlan['pushes'] = []
  for (const profile of local) {
    const row = remoteById.get(profile.id)
    if (!row) { pushes.push({ profile, save: effective }); continue }
    const theirs = cloudSave(row)
    if (!theirs) { if (!isPristineSave(effective)) pushes.push({ profile, save: effective }); continue }
    if (isPristineSave(effective)) continue
    const merged = mergeSaves(effective, theirs)
    if (!sameSave(merged, theirs)) pushes.push({ profile, save: merged })
    if (profile.id === activeId && !sameSave(merged, effective)) { nextLocalSave = merged; effective = merged }
  }
  return { imports, pushes, nextLocalSave }
}
