import { expect, it } from 'vitest'
import { findOffset } from './findOffset'

const rate = 44100
function noise(seed) {
  return Float32Array.from({ length: rate * 14 }, () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed / 4294967296 - 0.5
  })
}
it('recovers a fractional millisecond shift in either direction despite level and intro changes', () => {
  const a = noise(1)
  const delay = rate + 123
  const b = new Float32Array(a.length + delay)
  b.set(
    a.map((v) => v * 0.25),
    delay,
  )
  b.fill(0, 0, rate * 3)
  for (const [from, to, sign] of [
    [a, b, 1],
    [b, a, -1],
  ]) {
    const result = findOffset(from, to, rate)
    expect((result.start - result.end) * rate).toBeCloseTo(sign * delay)
    expect(result.votes).toBeGreaterThan(5)
  }
})
it('rejects silence, unrelated recordings and ambiguous repeats', () => {
  const a = noise(1)
  expect(findOffset(a, new Float32Array(a.length), rate)).toBeNull()
  expect(findOffset(a, noise(7), rate)).toBeNull()
  const repeated = Float32Array.from(a, (_, i) => a[i % 4400])
  expect(findOffset(repeated, repeated, rate)).toBeNull()
})
it('accepts a zero offset', () => {
  const a = noise(12)
  const { start, end } = findOffset(a, a, rate)
  expect(start).toBe(end)
})
