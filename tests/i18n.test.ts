import { describe, expect, it } from 'vitest'
import en from '../src/i18n/en.json'
import zh from '../src/i18n/zh-CN.json'
import { detectLocale, resolveLocale } from '../src/engine/i18n'

describe('i18n', () => {
  it('detects Chinese browsers and defaults to English', () => {
    expect(detectLocale(['zh-CN', 'en'])).toBe('zh-CN')
    expect(detectLocale(['zh-TW'])).toBe('zh-CN')
    expect(detectLocale(['ZH'])).toBe('zh-CN')
    expect(detectLocale(['en-US', 'zh-CN'])).toBe('en')
    expect(detectLocale([])).toBe('en')
    expect(detectLocale(undefined)).toBe('en')
  })

  it('lets a saved choice win over detection', () => {
    expect(resolveLocale('en', ['zh-CN'])).toBe('en')
    expect(resolveLocale('zh-CN', ['en-US'])).toBe('zh-CN')
    expect(resolveLocale('', ['zh-CN'])).toBe('zh-CN')
  })

  it('has the same keys and placeholders in every language', () => {
    expect(Object.keys(zh).sort()).toEqual(Object.keys(en).sort())
    const vars = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort()
    for (const [key, value] of Object.entries(en)) expect(vars((zh as Record<string, string>)[key]), key).toEqual(vars(value))
  })

  it('describes all three age brackets, local-only profiles, and the Step 3 lobby placeholder', () => {
    expect(en['menu.tier.junior']).toBe('Under-9')
    expect(en['menu.tier.youth']).toBe('9–12')
    expect(en['menu.tier.standard']).toBe('13+')
    expect(en['create.age.junior.desc']).toMatch(/Junior Safe Mode/)
    expect(en['create.age.youth.desc']).toMatch(/Youth Cross-Play.*Quick-Chat\/Emotes/)
    expect(en['create.age.standard.desc']).toMatch(/Standard Cross-Play/)
    expect(en['create.note']).toMatch(/not verification/i)
    expect(en['menu.localOnly']).toMatch(/stay on this device/i)
    expect(en['modal.lobbyTitle']).toBe('Lobby Ready')
    expect(en['modal.lobbyBody']).toBe('Step 3 Coming Soon')
    expect(en['startup.copyright']).toBe('© 2026 Room Rise')
  })
})
