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
vi.mock('./VoiceEditor', () => ({ default: () => null }))

describe('SceneEditor conflicts', () => {
  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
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
