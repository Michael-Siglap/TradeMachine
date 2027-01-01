/** Round numbers strictly between `low` and `high`, about `count` of them. */
export function roundTicks(low: number, high: number, count: number): number[] {
  const rough = (high - low) / count
  const size = 10 ** Math.floor(Math.log10(rough))
  const step = size * ([1, 2, 5, 10].find((m) => m * size >= rough) ?? 10)
  const ticks: number[] = []
  for (let i = Math.ceil(low / step); i * step <= high; i++) {
    ticks.push(Number((i * step).toPrecision(12)))
  }
  return ticks
}

/** Ticks for a log scale: plain round numbers, or 1, 2, 5, 10... if it's wide. */
export function logTicks(low: number, high: number): number[] {
  if (high / low < 3) return roundTicks(low, high, 4)
  const multiples = high / low < 20 ? [1, 1.5, 2, 3, 5, 7] : high / low < 1000 ? [1, 2, 5] : [1]
  const ticks: number[] = []
  for (let power = Math.floor(Math.log10(low)); 10 ** power <= high; power++) {
    for (const m of multiples) {
      const tick = Number((m * 10 ** power).toPrecision(12))
      if (tick >= low && tick <= high) ticks.push(tick)
    }
  }
  return ticks
}

export const clamp = (value: number, low: number, high: number) =>
  Math.min(high, Math.max(low, value))
