import { describe, expect, it } from 'vitest'
import { rateLoop } from './loopRating'

const buffer = (samples) => ({
  sampleRate: 44100,
  getChannelData: () => samples,
})
const sine = (length, frequency, amplitude = 0.5) =>
  Float32Array.from(
    { length },
    (_, i) => amplitude * Math.sin((2 * Math.PI * frequency * i) / 44100),
  )

describe('rateLoop', () => {
  it('gives an identical waveform and volume a perfect score', () => {
    expect(rateLoop(buffer(sine(48510, 997)), 0.1, 1.1)).toBe(100)
  })

  it('penalizes a frequency change at the join', () => {
    const samples = sine(44100, 997)
    samples.set(sine(22050, 431), 22050)
    expect(rateLoop(buffer(samples), 0.1, 0.9)).toBeLessThan(60)
  })

  it('penalizes a volume step at the join', () => {
    const samples = sine(44100, 997, 0.1)
    const loud = sine(22050, 997, 0.8)
    const combined = new Float32Array(44100)
    combined.set(samples.subarray(0, 22050))
    combined.set(loud, 22050)
    expect(rateLoop(buffer(combined), 0.1, 0.9)).toBeLessThan(90)
  })
})
