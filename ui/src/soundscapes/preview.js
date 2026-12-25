import subsonic from '../subsonic'
import { fetchSoundscapeBlob } from './api'
import { rangeMax, rangeMin, sceneForApi } from './model'

const randomValue = (value, unit = Math.random()) => {
  const min = rangeMin(value)
  return min + unit * (rangeMax(value) - min)
}

const restartRequired = (current, next) => {
  if (current.kind !== next.kind) return true
  if (current.spatial?.mode !== next.spatial?.mode) return true
  if (current.kind === 'ambient') {
    return JSON.stringify(current.sound) !== JSON.stringify(next.sound)
  }
  if (current.kind === 'music') {
    return (
      JSON.stringify(current.tracks) !== JSON.stringify(next.tracks) ||
      current.order !== next.order
    )
  }
  return false
}

export class ScenePreview {
  constructor() {
    this.generation = 0
    this.request = 0
    this.elements = new Set()
    this.records = new Map()
    this.timers = new Map()
    this.urls = new Map()
    this.runtimes = new Map()
    this.context = null
    this.manifest = null
    this.voiceKey = null
    this.api = null
  }

  async start(scene, voiceKey, api) {
    this.stop()
    this.api = api
    const generation = this.generation
    const request = this.request
    this.voiceKey = voiceKey
    const response = await api.previewScene(sceneForApi(scene))
    if (generation !== this.generation || request !== this.request) return
    this.manifest = response.soundscape
    const AudioContext = window.AudioContext || window.webkitAudioContext
    if (AudioContext) {
      const context = new AudioContext()
      this.context = context
      await context.resume()
      if (generation !== this.generation || request !== this.request) {
        await context.close().catch(() => {})
        return
      }
    }
    await this.syncVoices(generation)
  }

  async update(scene) {
    if (!this.manifest || !this.api) return false
    const generation = this.generation
    const request = ++this.request
    const response = await this.api.previewScene(sceneForApi(scene))
    if (generation !== this.generation || request !== this.request) return false
    this.manifest = response.soundscape
    await this.syncVoices(generation)
    return true
  }

  async syncVoices(generation) {
    const voices = this.manifest.voices.filter(
      (voice) => !this.voiceKey || voice.key === this.voiceKey,
    )
    const keys = new Set(voices.map((voice) => voice.key))
    for (const runtime of [...this.runtimes.values()]) {
      if (!keys.has(runtime.voice.key)) this.stopVoice(runtime)
    }
    await Promise.all(
      voices.map(async (voice) => {
        const current = this.runtimes.get(voice.key)
        if (current && restartRequired(current.voice, voice)) {
          this.stopVoice(current)
        }
        const runtime = this.runtimes.get(voice.key)
        if (runtime) {
          if (JSON.stringify(runtime.voice) !== JSON.stringify(voice)) {
            runtime.voice = voice
            this.applyVoiceSettings(runtime)
          }
          return
        }
        const next = {
          voice,
          generation,
          cancelled: false,
          elements: new Set(),
          timers: new Set(),
          musicIndex: 0,
        }
        this.runtimes.set(voice.key, next)
        await this.startVoice(next)
      }),
    )
  }

  async assetUrl(id, generation) {
    if (!this.urls.has(id)) {
      const blob = await fetchSoundscapeBlob(
        `/api/soundscape-assets/${id}/content`,
      )
      if (generation !== this.generation) return null
      this.urls.set(id, URL.createObjectURL(blob))
    }
    return this.urls.get(id)
  }

  soundId(sound) {
    if (sound?.asset) return sound.asset
    const pool = this.manifest.pools[sound?.pool]
    if (!pool?.assets?.length)
      throw new Error('The selected pool has no variants')
    const total = pool.assets.reduce((sum, item) => sum + item.weight, 0)
    let choice = Math.random() * total
    for (const item of pool.assets) {
      choice -= item.weight
      if (choice <= 0) return item.asset
    }
    return pool.assets[0].asset
  }

  active(runtime) {
    return !runtime.cancelled && runtime.generation === this.generation
  }

  async startElement(element, runtime, step, loop) {
    if (!this.active(runtime)) return null
    const voice = runtime.voice
    const record = {
      element,
      runtime,
      step,
      gainUnit: Math.random(),
      pitchUnit: Math.random(),
      panUnit: Math.random(),
      waiters: new Set(),
      source: null,
      gainNode: null,
      panner: null,
    }
    element.loop = loop
    this.elements.add(element)
    runtime.elements.add(element)
    this.records.set(element, record)
    if (this.context) {
      record.source = this.context.createMediaElementSource(element)
      record.gainNode = this.context.createGain()
      record.source.connect(record.gainNode)
      if (voice.spatial?.mode === 'stereo' && this.context.createStereoPanner) {
        record.panner = this.context.createStereoPanner()
        record.gainNode.connect(record.panner)
        record.panner.connect(this.context.destination)
      } else {
        record.gainNode.connect(this.context.destination)
      }
    }
    element.onended = () => this.handleEnded(element)
    this.applyElementSettings(record)
    try {
      await element.play()
    } catch (error) {
      this.releaseElement(element)
      throw error
    }
    return this.active(runtime) ? element : null
  }

  async playSound(sound, runtime, step, loop) {
    if (!this.active(runtime)) return null
    const asset = this.soundId(sound)
    const url = await this.assetUrl(asset, runtime.generation)
    if (!url || !this.active(runtime)) return null
    return this.startElement(new Audio(url), runtime, step, loop)
  }

  applyElementSettings(record) {
    const { element, runtime, step } = record
    const voice = runtime.voice
    const gain = randomValue(step?.gain ?? voice.gain ?? 1, record.gainUnit)
    const pitch = randomValue(step?.pitch ?? voice.pitch ?? 1, record.pitchUnit)
    element.playbackRate = pitch
    if (record.gainNode) {
      if (record.gainNode.gain.setTargetAtTime) {
        record.gainNode.gain.setTargetAtTime(
          gain,
          this.context.currentTime,
          0.015,
        )
      } else {
        record.gainNode.gain.value = gain
      }
    } else {
      element.volume = Math.min(1, gain)
    }
    if (record.panner) {
      const pan = randomValue(
        step?.pan ?? voice.spatial?.pan ?? 0,
        record.panUnit,
      )
      if (record.panner.pan.setTargetAtTime) {
        record.panner.pan.setTargetAtTime(pan, this.context.currentTime, 0.015)
      } else {
        record.panner.pan.value = pan
      }
    }
  }

  applyVoiceSettings(runtime) {
    runtime.elements.forEach((element) => {
      const record = this.records.get(element)
      if (record) this.applyElementSettings(record)
    })
  }

  handleEnded(element) {
    const record = this.records.get(element)
    if (!record) return
    this.releaseElement(element, false)
    record.waiters.forEach((resolve) => resolve())
  }

  waitForEnd(element) {
    const record = this.records.get(element)
    if (!record) return Promise.resolve()
    return new Promise((resolve) => record.waiters.add(resolve))
  }

  releaseElement(element, pause = true) {
    const record = this.records.get(element)
    if (!record) return
    element.onended = null
    if (pause) element.pause()
    record.source?.disconnect()
    record.gainNode?.disconnect()
    record.panner?.disconnect()
    record.runtime.elements.delete(element)
    this.elements.delete(element)
    this.records.delete(element)
  }

  schedule(callback, milliseconds, runtime) {
    const timer = setTimeout(() => {
      this.timers.delete(timer)
      runtime.timers.delete(timer)
      if (this.active(runtime)) callback()
    }, milliseconds)
    this.timers.set(timer, { callback, runtime })
    runtime.timers.add(timer)
  }

  async startVoice(runtime) {
    const voice = runtime.voice
    if (voice.kind === 'ambient') {
      await this.playSound(voice.sound, runtime, null, true)
      return
    }
    if (voice.kind === 'oneShot') {
      const trigger = async () => {
        if (!this.active(runtime)) return
        const current = runtime.voice
        await this.playSound(current.sound, runtime, null, false)
        if (this.active(runtime)) {
          this.schedule(
            trigger,
            randomValue(current.trigger.intervalSeconds) * 1000,
            runtime,
          )
        }
      }
      this.schedule(
        trigger,
        randomValue(voice.trigger.initialDelaySeconds) * 1000,
        runtime,
      )
      return
    }
    if (voice.kind === 'script') {
      const run = async () => {
        if (!this.active(runtime)) return
        const current = runtime.voice
        const scenarios = current.scenarios
        const scenario = scenarios[Math.floor(Math.random() * scenarios.length)]
        for (const step of scenario.steps) {
          if (!this.active(runtime)) return
          if (step.type === 'delay') {
            await new Promise((resolve) =>
              this.schedule(resolve, randomValue(step.seconds) * 1000, runtime),
            )
          } else {
            const element = await this.playSound(
              step.sound,
              runtime,
              step,
              false,
            )
            if (step.waitUntilEnded && element) {
              await this.waitForEnd(element)
            }
          }
        }
        if (this.active(runtime)) {
          this.schedule(
            run,
            randomValue(current.trigger.intervalSeconds) * 1000,
            runtime,
          )
        }
      }
      this.schedule(
        run,
        randomValue(voice.trigger.initialDelaySeconds) * 1000,
        runtime,
      )
      return
    }
    if (voice.kind === 'music') {
      const next = async () => {
        if (!this.active(runtime)) return
        const current = runtime.voice
        if (!current.tracks.length) return
        const track = current.tracks[runtime.musicIndex % current.tracks.length]
        runtime.musicIndex += 1
        let element
        if (track.asset) {
          element = await this.playSound(
            { asset: track.asset },
            runtime,
            null,
            false,
          )
        } else {
          element = await this.startElement(
            new Audio(subsonic.streamUrl(track.song, { format: 'raw' })),
            runtime,
            null,
            false,
          )
        }
        if (element) {
          this.waitForEnd(element).then(() => {
            if (this.active(runtime)) {
              this.schedule(
                next,
                randomValue(current.gapSeconds) * 1000,
                runtime,
              )
            }
          })
        }
      }
      await next()
    }
  }

  stopVoice(runtime) {
    runtime.cancelled = true
    if (this.runtimes.get(runtime.voice.key) === runtime) {
      this.runtimes.delete(runtime.voice.key)
    }
    runtime.timers.forEach((timer) => {
      clearTimeout(timer)
      const scheduled = this.timers.get(timer)
      this.timers.delete(timer)
      const result = scheduled?.callback()
      result?.catch(() => {})
    })
    runtime.timers.clear()
    runtime.elements.forEach((element) => {
      const record = this.records.get(element)
      this.releaseElement(element)
      record?.waiters.forEach((resolve) => resolve())
    })
    runtime.elements.clear()
  }

  stop() {
    this.generation += 1
    this.request += 1
    for (const runtime of [...this.runtimes.values()]) {
      this.stopVoice(runtime)
    }
    this.runtimes.clear()
    this.timers.forEach(({ callback }, timer) => {
      clearTimeout(timer)
      const result = callback()
      result?.catch(() => {})
    })
    this.timers.clear()
    this.elements.forEach((element) => this.releaseElement(element))
    this.elements.clear()
    this.urls.forEach((url) => URL.revokeObjectURL(url))
    this.urls.clear()
    if (this.context) {
      this.context.close().catch(() => {})
      this.context = null
    }
    this.manifest = null
    this.voiceKey = null
    this.api = null
  }
}
