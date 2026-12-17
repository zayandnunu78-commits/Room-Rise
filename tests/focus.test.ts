import { describe, expect, it } from 'vitest'
import { pickNext, type Rect } from '../src/ui/focus'

const rect = (x: number, y: number, width = 100, height = 40): Rect => ({ x, y, width, height })

describe('spatial focus navigation', () => {
  it('moves to the nearest control in the requested direction', () => {
    const rects = [rect(0, 0), rect(0, 80), rect(0, 160), rect(240, 0)]
    expect(pickNext(rects, 0, 0, 1)).toBe(1)
    expect(pickNext(rects, 1, 0, 1)).toBe(2)
    expect(pickNext(rects, 1, 0, -1)).toBe(0)
    expect(pickNext(rects, 0, 1, 0)).toBe(3)
    expect(pickNext(rects, 2, 1, 0)).toBe(3)
  })

  it('stays put at the edge of the group', () => {
    const rects = [rect(0, 0), rect(0, 80)]
    expect(pickNext(rects, 0, 0, -1)).toBe(0)
    expect(pickNext(rects, 1, 0, 1)).toBe(1)
    expect(pickNext(rects, 0, -1, 0)).toBe(0)
  })

  it('prefers a horizontally aligned target over a diagonal one', () => {
    const rects = [rect(0, 0), rect(110, 120), rect(110, 10)]
    expect(pickNext(rects, 0, 1, 0)).toBe(2)
  })

  it('ignores zero-sized or hidden controls and keeps the current index valid', () => {
    const rects = [rect(0, 0), rect(0, 0, 0, 0), rect(0, 90)]
    expect(pickNext(rects, 0, 0, 1)).toBe(2)
    expect(pickNext(rects, 5, 0, 1)).toBe(5)
  })
})
