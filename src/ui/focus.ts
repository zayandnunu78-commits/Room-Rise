export type Rect = { x: number; y: number; width: number; height: number }

function overlap(aStart: number, aSize: number, bStart: number, bSize: number): number {
  return Math.max(0, Math.min(aStart + aSize, bStart + bSize) - Math.max(aStart, bStart))
}

/**
 * Pick the next item in a screen-space direction. `dx`/`dy` use screen coordinates
 * (+1 right, +1 down). Returns `current` when no candidate lies in that direction.
 */
export function pickNext(rects: readonly Rect[], current: number, dx: number, dy: number): number {
  const from = rects[current]
  if (!from) return current
  const fromX = from.x + from.width / 2
  const fromY = from.y + from.height / 2
  let best = current
  let bestScore = Infinity
  for (let index = 0; index < rects.length; index += 1) {
    if (index === current) continue
    const rect = rects[index]
    if (!rect || rect.width <= 0 || rect.height <= 0) continue
    const x = rect.x + rect.width / 2
    const y = rect.y + rect.height / 2
    const primary = dx ? (x - fromX) * dx : (y - fromY) * dy
    if (primary <= 1) continue
    const cross = dx ? Math.abs(y - fromY) : Math.abs(x - fromX)
    const aligned = dx ? overlap(from.y, from.height, rect.y, rect.height) : overlap(from.x, from.width, rect.x, rect.width)
    // Distance dominates; off-axis drift is penalised, alignment is rewarded.
    const score = primary + cross * 1.8 - aligned * 0.9
    if (score < bestScore) {
      bestScore = score
      best = index
    }
  }
  return best
}
