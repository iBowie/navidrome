import { describe, expect, it } from 'vitest'
import {
  emptyScene,
  newVoice,
  range,
  rangeMax,
  rangeMin,
  validateScene,
} from './model'

describe('soundscape editor model', () => {
  it('normalizes fixed and random ranges', () => {
    expect(range(0.5, 0.5)).toBe(0.5)
    expect(range(0.2, 0.8)).toEqual([0.2, 0.8])
    expect(rangeMin([0.2, 0.8])).toBe(0.2)
    expect(rangeMax([0.2, 0.8])).toBe(0.8)
  })

  it('requires unique stable voice keys and kind-specific content', () => {
    const scene = emptyScene()
    scene.name = 'Forest'
    const first = newVoice('ambient')
    const second = { ...newVoice('oneShot'), key: first.key }
    scene.voices = [first, second, newVoice('music')]
    const errors = validateScene(scene)
    expect(errors['voice-0-sound']).toMatch('Choose')
    expect(errors['voice-1-key']).toMatch('unique')
    expect(errors['voice-2-tracks']).toMatch('at least one')
  })

  it('rejects descending ranges and play steps without sounds', () => {
    const scene = emptyScene()
    scene.name = 'Storm'
    const voice = newVoice('script')
    voice.gain = [0.8, 0.2]
    voice.scenarios[0].steps = [{ type: 'play', waitUntilEnded: true }]
    scene.voices = [voice]
    const errors = validateScene(scene)
    expect(errors['voice-0']).toMatch('minimum exceeds')
    expect(errors['voice-0-scenario-0-step-0']).toMatch('Choose')
  })
})
