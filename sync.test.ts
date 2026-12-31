import { describe, expect, it } from 'vitest'
import type { CloudProfile } from '../src/engine/account'
import type { LocalProfile } from '../src/engine/profiles'
import { defaultSave, type SaveData } from '../src/engine/save'
import { isPristineSave, mergeSaves, planSync } from '../src/engine/sync'

const local = (id: string, username = `Player${id}`): LocalProfile => ({ id, username, tier: '9-12' })
const row = (id: string, save: SaveData | null, username = `Player${id}`): CloudProfile => ({ id, username, age_tier: '9-12', save_data: save })
const played = (over: Partial<SaveData> = {}): SaveData => ({ ...defaultSave(), tutorialDone: true, leaderboard: [{ name: 'A', score: 10, seconds: 5, at: 1 }], ...over })

describe('cloud sync planning', () => {
  it('treats a brand-new save as pristine (language alone is not progress)', () => {
    expect(isPristineSave(defaultSave())).toBe(true)
    expect(isPristineSave({ ...defaultSave(), locale: 'en' })).toBe(true)
    expect(isPristineSave(played())).toBe(false)
  })
  it('never overwrites real cloud progress with a fresh local save', () => {
    const plan = planSync({ local: [local('1')], remote: [row('1', played())], save: defaultSave(), activeId: '1' })
    expect(plan.pushes).toHaveLength(0)
    expect(plan.nextLocalSave?.tutorialDone).toBe(true)
  })
  it('restores cloud progress onto a new device that has no profiles', () => {
    const plan = planSync({ local: [], remote: [row('9', played())], save: defaultSave(), activeId: null })
    expect(plan.imports).toHaveLength(1); expect(plan.nextLocalSave?.leaderboard).toHaveLength(1)
  })
  it('does not push empty defaults to the cloud, but does upload real progress', () => {
    expect(planSync({ local: [local('1')], remote: [row('1', null)], save: defaultSave(), activeId: '1' }).pushes).toHaveLength(0)
    expect(planSync({ local: [local('1')], remote: [row('1', null)], save: played(), activeId: '1' }).pushes).toHaveLength(1)
  })
  it('uploads profiles the cloud has never seen', () => {
    const plan = planSync({ local: [local('1'), local('2')], remote: [row('1', null)], save: defaultSave(), activeId: '1' })
    expect(plan.pushes.map(p => p.profile.id)).toEqual(['2'])
  })
  it('merges scores when both sides have progress instead of picking a winner', () => {
    const mine = played({ leaderboard: [{ name: 'Me', score: 50, seconds: 9, at: 2 }] })
    const theirs = played({ leaderboard: [{ name: 'Other', score: 80, seconds: 9, at: 3 }, { name: 'Me', score: 50, seconds: 9, at: 2 }] })
    const plan = planSync({ local: [local('1')], remote: [row('1', theirs)], save: mine, activeId: '1' })
    expect(plan.nextLocalSave?.leaderboard.map(e => e.name)).toEqual(['Other', 'Me'])
    expect(plan.pushes).toHaveLength(0) // the cloud already has every score, so nothing needs uploading
    const extra = played({ leaderboard: [{ name: 'New', score: 99, seconds: 1, at: 4 }] })
    const upload = planSync({ local: [local('1')], remote: [row('1', theirs)], save: extra, activeId: '1' })
    expect(upload.pushes[0].save.leaderboard.map(e => e.name)).toEqual(['New', 'Other', 'Me'])
  })
  it('does nothing when local and cloud already agree', () => {
    const s = played(); const plan = planSync({ local: [local('1')], remote: [row('1', s)], save: s, activeId: '1' })
    expect(plan.pushes).toHaveLength(0); expect(plan.nextLocalSave).toBeNull(); expect(plan.imports).toHaveLength(0)
  })
  it('merge keeps settings from the playing device and dedupes scores', () => {
    const a = played({ musicVolume: 0.2, leaderboard: [{ name: 'X', score: 1, seconds: 1, at: 1 }] })
    const b = played({ musicVolume: 0.9, leaderboard: [{ name: 'X', score: 1, seconds: 1, at: 1 }] })
    const m = mergeSaves(a, b); expect(m.musicVolume).toBe(0.2); expect(m.leaderboard).toHaveLength(1)
  })
})
