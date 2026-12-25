import React from 'react'
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import SceneEditor from './SceneEditor'
import { ScenePreview } from './preview'

const { api } = vi.hoisted(() => ({
  api: {
    getScene: vi.fn(),
    updateScene: vi.fn(),
    createScene: vi.fn(),
    deleteCover: vi.fn(),
  },
}))

vi.mock('./api', () => ({
  useSoundscapeApi: () => api,
  fetchSoundscapeBlob: vi.fn(),
  uploadCover: vi.fn(),
}))
vi.mock('react-admin', () => ({ Title: () => null }))
vi.mock('./VoiceEditor', () => ({
  default: ({ voice }) => <div>Editing {voice.key}</div>,
}))

describe('SceneEditor conflicts', () => {
  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
    vi.clearAllMocks()
  })

  const sceneWithVoices = {
    id: 'scene-1',
    revision: 'revision-1',
    name: 'Forest',
    formatVersion: 1,
    published: false,
    voices: [
      {
        key: 'wind',
        kind: 'ambient',
        sound: { asset: 'asset-1' },
        gain: 1,
        spatial: { mode: 'omni' },
      },
      {
        key: 'rain',
        kind: 'ambient',
        sound: { asset: 'asset-2' },
        gain: 0.5,
        spatial: { mode: 'omni' },
      },
    ],
  }

  it('opens only the voice selected in the tree', async () => {
    api.getScene.mockResolvedValue(sceneWithVoices)
    render(
      <MemoryRouter>
        <SceneEditor
          id="scene-1"
          catalog={{ assets: [], pools: [] }}
          onNotice={vi.fn()}
          onSaved={vi.fn()}
        />
      </MemoryRouter>,
    )

    await screen.findByDisplayValue('Forest')
    expect(screen.queryByText('Editing wind')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Edit wind' }))
    expect(screen.getByText('Editing wind')).toBeTruthy()
    expect(screen.queryByText('Editing rain')).toBeNull()
  })

  it('updates a running preview on edits and keeps it running after save', async () => {
    const start = vi
      .spyOn(ScenePreview.prototype, 'start')
      .mockResolvedValue(undefined)
    const update = vi
      .spyOn(ScenePreview.prototype, 'update')
      .mockResolvedValue(true)
    const stop = vi
      .spyOn(ScenePreview.prototype, 'stop')
      .mockImplementation(() => {})
    const onNotice = vi.fn()
    api.getScene.mockResolvedValue(sceneWithVoices)
    api.updateScene.mockResolvedValue({
      ...sceneWithVoices,
      name: 'Live edits',
      revision: 'revision-2',
    })
    render(
      <MemoryRouter>
        <SceneEditor
          id="scene-1"
          catalog={{ assets: [], pools: [] }}
          onNotice={onNotice}
          onSaved={vi.fn()}
        />
      </MemoryRouter>,
    )
    const name = await screen.findByDisplayValue('Forest')
    fireEvent.click(screen.getByRole('button', { name: 'Preview whole scene' }))
    await waitFor(() => expect(start).toHaveBeenCalledTimes(1))
    fireEvent.change(name, { target: { value: 'Live edits' } })

    await waitFor(() =>
      expect(update).toHaveBeenCalledWith(
        expect.objectContaining({ name: 'Live edits' }),
      ),
    )
    expect(start).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByRole('button', { name: 'Save soundscape' }))
    await waitFor(() =>
      expect(onNotice).toHaveBeenCalledWith('Soundscape saved'),
    )
    expect(stop).not.toHaveBeenCalled()
  })

  it('offers the current server document for comparison after a 409', async () => {
    const edited = {
      id: 'scene-1',
      revision: 'revision-1',
      name: 'Forest',
      formatVersion: 1,
      published: false,
      voices: [
        {
          key: 'wind',
          kind: 'ambient',
          sound: { asset: 'asset-1' },
          gain: 1,
          spatial: { mode: 'omni', pan: 0 },
        },
      ],
    }
    const current = {
      ...edited,
      revision: 'revision-2',
      name: 'Forest from another tab',
    }
    api.getScene.mockResolvedValueOnce(edited).mockResolvedValueOnce(current)
    api.updateScene.mockRejectedValue({ status: 409 })
    render(
      <MemoryRouter>
        <SceneEditor
          id="scene-1"
          catalog={{ assets: [], pools: [] }}
          onNotice={vi.fn()}
          onSaved={vi.fn()}
        />
      </MemoryRouter>,
    )
    const name = await screen.findByDisplayValue('Forest')
    fireEvent.change(name, { target: { value: 'My edits' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save soundscape' }))
    expect(await screen.findByText('Revision conflict')).toBeTruthy()
    expect(api.updateScene).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'My edits' }),
      'revision-1',
    )
    expect(api.updateScene.mock.calls[0][0].voices[0].spatial).toEqual({
      mode: 'omni',
    })
    expect(
      [...document.querySelectorAll('textarea')].some((field) =>
        field.value.includes('Forest from another tab'),
      ),
    ).toBe(true)
    fireEvent.click(
      screen.getByRole('button', { name: 'Reload server version' }),
    )
    await waitFor(() =>
      expect(screen.getByDisplayValue('Forest from another tab')).toBeTruthy(),
    )
  })
})
