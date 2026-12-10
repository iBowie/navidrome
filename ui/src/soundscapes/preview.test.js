import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ScenePreview } from './preview'
import { fetchSoundscapeBlob } from './api'

vi.mock('./api', () => ({ fetchSoundscapeBlob: vi.fn() }))

class FakeAudio {
  static instances = []
  constructor(url) {
    this.url = url
    this.paused = true
    this.volume = 1
    this.playbackRate = 1
    FakeAudio.instances.push(this)
  }
  async play() {
    this.paused = false
  }
  pause() {
    this.paused = true
  }
}

describe('ScenePreview', () => {
  afterEach(() => vi.unstubAllGlobals())

  beforeEach(() => {
    FakeAudio.instances = []
    vi.stubGlobal('Audio', FakeAudio)
    vi.stubGlobal('URL', {
      createObjectURL: vi.fn(() => 'blob:preview'),
      revokeObjectURL: vi.fn(),
    })
    fetchSoundscapeBlob.mockResolvedValue(new Blob(['audio']))
  })

  it('plays a resolved ambient voice and releases it on stop', async () => {
    const preview = new ScenePreview()
    const api = {
      previewScene: vi.fn().mockResolvedValue({
        soundscape: {
          voices: [
            { key: 'wind', kind: 'ambient', sound: { asset: 'a1' }, gain: 0.4 },
          ],
          assets: { a1: { id: 'a1' } },
          pools: {},
        },
      }),
    }
    await preview.start(
      {
        name: 'Draft',
        voices: [{ kind: 'ambient', spatial: { mode: 'omni', pan: 0 } }],
      },
      null,
      api,
    )
    expect(api.previewScene).toHaveBeenCalledWith({
      name: 'Draft',
      voices: [{ kind: 'ambient', spatial: { mode: 'omni' } }],
    })
    expect(FakeAudio.instances).toHaveLength(1)
    expect(FakeAudio.instances[0].loop).toBe(true)
    expect(FakeAudio.instances[0].paused).toBe(false)
    expect(FakeAudio.instances[0].volume).toBe(0.4)

    preview.stop()
    expect(FakeAudio.instances[0].paused).toBe(true)
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:preview')
  })

  it('does not leak an object URL when cancelled during an asset fetch', async () => {
    let resolveBlob
    fetchSoundscapeBlob.mockReturnValue(
      new Promise((resolve) => {
        resolveBlob = resolve
      }),
    )
    const preview = new ScenePreview()
    const api = {
      previewScene: vi.fn().mockResolvedValue({
        soundscape: {
          voices: [{ key: 'wind', kind: 'ambient', sound: { asset: 'a1' } }],
          assets: { a1: { id: 'a1' } },
          pools: {},
        },
      }),
    }
    const starting = preview.start({ name: 'Draft' }, null, api)
    await vi.waitFor(() => expect(fetchSoundscapeBlob).toHaveBeenCalled())
    preview.stop()
    resolveBlob(new Blob(['audio']))
    await starting
    expect(FakeAudio.instances).toHaveLength(0)
    expect(URL.createObjectURL).not.toHaveBeenCalled()
  })

  it('does not start audio when a preview is cancelled during resolution', async () => {
    let resolveManifest
    const api = {
      previewScene: vi.fn(
        () =>
          new Promise((resolve) => {
            resolveManifest = resolve
          }),
      ),
    }
    const preview = new ScenePreview()
    const starting = preview.start({ name: 'Draft' }, null, api)
    preview.stop()
    resolveManifest({ soundscape: { voices: [], assets: {}, pools: {} } })
    await starting
    expect(FakeAudio.instances).toHaveLength(0)
  })
})
