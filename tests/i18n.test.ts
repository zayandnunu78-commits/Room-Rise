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

  it('keeps cross-play branding exact and describes all planned tiers without claiming live services', () => {
    expect(en['startup.badge']).toBe('CROSS-PLAY REVIVAL • XBOX • iOS • ANDROID')
    expect(en['age.tierJunior']).toMatch(/UNDER 9.*OFFLINE-SAFE/)
    expect(en['age.tierYouth']).toMatch(/9–12.*QUICK-CHAT.*EMOTES/)
    expect(en['age.tierStandard']).toMatch(/13\+.*STANDARD/)
    expect(en['age.note']).toMatch(/not official age ratings.*not connected yet/)
    expect(en['startup.status.ready']).toMatch(/next step is yours/i)
  })
})
