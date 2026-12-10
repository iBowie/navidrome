export const voiceKinds = [
  ['ambient', 'Ambient'],
  ['oneShot', 'One-shots'],
  ['script', 'Scripts'],
  ['music', 'Music'],
]

export const range = (min, max = min) => (min === max ? min : [min, max])
export const rangeMin = (value, fallback = 0) =>
  Array.isArray(value) ? value[0] : (value ?? fallback)
export const rangeMax = (value, fallback = 0) =>
  Array.isArray(value) ? value[1] : (value ?? fallback)

export const emptyScene = () => ({
  formatVersion: 1,
  name: '',
  author: '',
  description: '',
  tags: [],
  published: false,
  voices: [],
})

const voiceKey = (kind) =>
  `${kind}.${window.crypto?.randomUUID?.() || Date.now().toString(36)}`

export const newVoice = (kind) => {
  const voice = { key: voiceKey(kind), kind, gain: 1 }
  if (kind === 'ambient') voice.spatial = { mode: 'omni' }
  if (kind === 'oneShot') {
    Object.assign(voice, {
      trigger: { initialDelaySeconds: 0, intervalSeconds: 60 },
      pitch: 1,
      spatial: { mode: 'stereo', pan: 0 },
      maxConcurrent: 1,
      overlap: 'skip',
      avoidImmediateRepeat: true,
    })
  }
  if (kind === 'script') {
    Object.assign(voice, {
      trigger: { initialDelaySeconds: 0, intervalSeconds: 60 },
      pitch: 1,
      spatial: { mode: 'stereo', pan: 0 },
      positionScope: 'sequence',
      scenarios: [
        {
          name: 'Scenario 1',
          weight: 1,
          steps: [{ type: 'delay', seconds: 1 }],
        },
      ],
    })
  }
  if (kind === 'music') {
    Object.assign(voice, {
      tracks: [],
      order: 'sequential',
      avoidImmediateRepeat: true,
      gapSeconds: 0,
      fadeSeconds: 0,
    })
  }
  return voice
}

export const sceneForApi = (scene) => ({
  ...scene,
  voices: (scene.voices || []).map((voice) =>
    voice.spatial?.mode === 'omni'
      ? { ...voice, spatial: { mode: 'omni' } }
      : voice,
  ),
})

export const moveItem = (items, index, direction) => {
  const target = index + direction
  if (target < 0 || target >= items.length) return items
  const result = [...items]
  ;[result[index], result[target]] = [result[target], result[index]]
  return result
}

export const validateScene = (scene) => {
  const errors = {}
  if (!scene.name?.trim()) errors.name = 'Name is required'
  const keys = new Set()
  scene.voices.forEach((voice, index) => {
    const prefix = `voice-${index}`
    if (!voice.key?.trim()) errors[`${prefix}-key`] = 'Voice key is required'
    if (keys.has(voice.key))
      errors[`${prefix}-key`] = 'Voice keys must be unique'
    keys.add(voice.key)
    if (['ambient', 'oneShot'].includes(voice.kind) && !voice.sound) {
      errors[`${prefix}-sound`] = 'Choose an asset or pool'
    }
    if (voice.kind === 'music' && !voice.tracks?.length) {
      errors[`${prefix}-tracks`] = 'Add at least one track'
    }
    if (voice.kind === 'script') {
      if (!voice.scenarios?.length) {
        errors[`${prefix}-scenarios`] = 'Add at least one scenario'
      }
      voice.scenarios?.forEach((scenario, scenarioIndex) => {
        if (!scenario.steps?.length) {
          errors[`${prefix}-scenario-${scenarioIndex}`] =
            'Add at least one step'
        }
        scenario.steps?.forEach((step, stepIndex) => {
          if (step.type === 'play' && !step.sound) {
            errors[`${prefix}-scenario-${scenarioIndex}-step-${stepIndex}`] =
              'Choose an asset or pool'
          }
        })
      })
    }
    const ranges = [voice.gain, voice.pitch, voice.trigger?.intervalSeconds]
    ranges.filter(Array.isArray).forEach((value) => {
      if (value[0] > value[1]) errors[prefix] = 'Range minimum exceeds maximum'
    })
  })
  return errors
}

export const formatBytes = (bytes) => {
  if (!bytes) return '0 B'
  const units = ['B', 'KiB', 'MiB', 'GiB']
  const index = Math.min(
    Math.floor(Math.log(bytes) / Math.log(1024)),
    units.length - 1,
  )
  return `${(bytes / 1024 ** index).toFixed(index ? 1 : 0)} ${units[index]}`
}

export const formatDuration = (milliseconds) => {
  const seconds = Math.round((milliseconds || 0) / 1000)
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}
