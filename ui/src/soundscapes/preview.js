import subsonic from '../subsonic'
import { fetchSoundscapeBlob } from './api'
import { rangeMax, rangeMin, sceneForApi } from './model'

const randomValue = (value) => {
  const min = rangeMin(value)
  return min + Math.random() * (rangeMax(value) - min)
}

export class ScenePreview {
  constructor() {
    this.generation = 0
    this.elements = new Set()
    this.timers = new Map()
    this.urls = new Map()
    this.context = null
  }

  async start(scene, voiceKey, api) {
    this.stop()
    const generation = this.generation
    const response = await api.previewScene(sceneForApi(scene))
    if (generation !== this.generation) return
    this.manifest = response.soundscape
    const AudioContext = window.AudioContext || window.webkitAudioContext
    if (AudioContext) {
      this.context = new AudioContext()
      await this.context.resume()
    }
    const voices = this.manifest.voices.filter(
      (voice) => !voiceKey || voice.key === voiceKey,
    )
    await Promise.all(voices.map((voice) => this.startVoice(voice, generation)))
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

  async playSound(sound, voice, step, loop, generation) {
    if (generation !== this.generation) return null
    const asset = this.soundId(sound)
    const url = await this.assetUrl(asset, generation)
    if (!url || generation !== this.generation) return null
    const element = new Audio(url)
    element.loop = loop
    element.playbackRate = randomValue(step?.pitch ?? voice.pitch ?? 1)
    const gain = randomValue(step?.gain ?? voice.gain ?? 1)
    if (this.context) {
      const source = this.context.createMediaElementSource(element)
      const gainNode = this.context.createGain()
      gainNode.gain.value = gain
      source.connect(gainNode)
      if (voice.spatial?.mode === 'stereo' && this.context.createStereoPanner) {
        const panner = this.context.createStereoPanner()
        panner.pan.value = randomValue(step?.pan ?? voice.spatial.pan)
        gainNode.connect(panner)
        panner.connect(this.context.destination)
      } else {
        gainNode.connect(this.context.destination)
      }
    } else {
      element.volume = Math.min(1, gain)
    }
    this.elements.add(element)
    element.onended = () => this.elements.delete(element)
    await element.play()
    return element
  }

  schedule(callback, milliseconds, generation) {
    const timer = setTimeout(() => {
      this.timers.delete(timer)
      if (generation === this.generation) callback()
    }, milliseconds)
    this.timers.set(timer, callback)
  }

  async startVoice(voice, generation) {
    if (voice.kind === 'ambient') {
      await this.playSound(voice.sound, voice, null, true, generation)
      return
    }
    if (voice.kind === 'oneShot') {
      const trigger = async () => {
        if (generation !== this.generation) return
        await this.playSound(voice.sound, voice, null, false, generation)
        this.schedule(
          trigger,
          randomValue(voice.trigger.intervalSeconds) * 1000,
          generation,
        )
      }
      this.schedule(
        trigger,
        randomValue(voice.trigger.initialDelaySeconds) * 1000,
        generation,
      )
      return
    }
    if (voice.kind === 'script') {
      const run = async () => {
        const scenarios = voice.scenarios
        const scenario = scenarios[Math.floor(Math.random() * scenarios.length)]
        for (const step of scenario.steps) {
          if (generation !== this.generation) return
          if (step.type === 'delay') {
            await new Promise((resolve) =>
              this.schedule(
                resolve,
                randomValue(step.seconds) * 1000,
                generation,
              ),
            )
          } else {
            const element = await this.playSound(
              step.sound,
              voice,
              step,
              false,
              generation,
            )
            if (step.waitUntilEnded && element) {
              await new Promise((resolve) => {
                element.onended = resolve
              })
            }
          }
        }
        this.schedule(
          run,
          randomValue(voice.trigger.intervalSeconds) * 1000,
          generation,
        )
      }
      this.schedule(
        run,
        randomValue(voice.trigger.initialDelaySeconds) * 1000,
        generation,
      )
      return
    }
    if (voice.kind === 'music') {
      let index = 0
      const next = async () => {
        if (generation !== this.generation || !voice.tracks.length) return
        const track = voice.tracks[index % voice.tracks.length]
        index += 1
        let element
        if (track.asset) {
          element = await this.playSound(
            { asset: track.asset },
            voice,
            null,
            false,
            generation,
          )
        } else {
          element = new Audio(subsonic.streamUrl(track.song, { format: 'raw' }))
          element.volume = Math.min(1, randomValue(voice.gain))
          this.elements.add(element)
          await element.play()
        }
        if (element) {
          element.onended = () =>
            this.schedule(
              next,
              randomValue(voice.gapSeconds) * 1000,
              generation,
            )
        }
      }
      await next()
    }
  }

  stop() {
    this.generation += 1
    this.timers.forEach((callback, timer) => {
      clearTimeout(timer)
      const result = callback()
      result?.catch(() => {})
    })
    this.timers.clear()
    this.elements.forEach((element) => {
      element.onended = null
      element.pause()
    })
    this.elements.clear()
    this.urls.forEach((url) => URL.revokeObjectURL(url))
    this.urls.clear()
    if (this.context) {
      this.context.close().catch(() => {})
      this.context = null
    }
  }
}
