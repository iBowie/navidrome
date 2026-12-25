import { describe, expect, it } from 'vitest'
import {
  emptyScene,
  newVoice,
  range,
  rangeMax,
  rangeMin,
  sceneForApi,
  validateScene,
} from './model'

describe('soundscape editor model', () => {
  it('normalizes fixed and random ranges', () => {
    expect(range(0.5, 0.5)).toBe(0.5)
    expect(range(0.2, 0.8)).toEqual([0.2, 0.8])
    expect(rangeMin([0.2, 0.8])).toBe(0.2)
    expect(rangeMax([0.2, 0.8])).toBe(0.8)
  })

  it('leaves inheritable settings unset on new voices', () => {
    for (const kind of ['ambient', 'oneShot', 'script', 'music']) {
      const voice = newVoice(kind)
      expect(voice.gain).toBeUndefined()
      expect(voice.pitch).toBeUndefined()
      expect(voice.trigger).toBeUndefined()
      expect(voice.spatial).toBeUndefined()
    }
  })

  it('omits pan from omni voices at the save and preview boundary', () => {
    const ambient = newVoice('ambient')
    const scene = {
      ...emptyScene(),
      voices: [{ ...ambient, spatial: { mode: 'omni', pan: 0 } }],
    }
    const outgoing = sceneForApi(scene)
    expect(outgoing.voices[0].spatial).toEqual({ mode: 'omni' })
    expect(scene.voices[0].spatial).toEqual({ mode: 'omni', pan: 0 })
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
