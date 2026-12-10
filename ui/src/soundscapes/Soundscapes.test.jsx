import React from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import Soundscapes, { ImportDialog } from './Soundscapes'
import { importArchive } from './api'

const { api } = vi.hoisted(() => ({
  api: {
    listAssets: vi.fn().mockResolvedValue({ items: [] }),
    listPools: vi.fn().mockResolvedValue({ items: [] }),
    listScenes: vi.fn().mockResolvedValue({ items: [] }),
    getJob: vi.fn(),
    commitImport: vi.fn(),
    relinkImport: vi.fn(),
  },
}))

vi.mock('./api', () => ({
  useSoundscapeApi: () => api,
  importArchive: vi.fn(),
  exportSoundscape: vi.fn(),
}))
vi.mock('react-admin', () => ({ Title: () => null }))
vi.mock('../librarydata/EntityPicker', () => ({
  EntityPicker: ({ onPick }) => (
    <button onClick={() => onPick({ id: 'replacement-song' })}>
      Pick replacement
    </button>
  ),
}))

const renderDialog = () =>
  render(
    <ImportDialog
      open
      onClose={vi.fn()}
      onImported={vi.fn()}
      onNotice={vi.fn()}
    />,
  )

const chooseArchive = async () => {
  importArchive.mockResolvedValue({ job: { id: 'job-1', progress: 0 } })
  const input = document.querySelector('input[type=file]')
  fireEvent.change(input, {
    target: {
      files: [new File(['zip'], 'pack.zip', { type: 'application/zip' })],
    },
  })
  fireEvent.click(screen.getByRole('button', { name: 'Import' }))
}

describe('soundscape pages', () => {
  afterEach(cleanup)

  it('links to a separate sound library instead of using a section dropdown', () => {
    render(
      <MemoryRouter>
        <Soundscapes />
      </MemoryRouter>,
    )

    expect(screen.getByRole('button', { name: 'Sound library' })).toBeTruthy()
    expect(screen.queryByText('Soundscapes section')).toBeNull()
  })
})

describe('soundscape import wizard', () => {
  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
  })

  it('reviews converted legacy scenes before committing them', async () => {
    api.getJob.mockResolvedValue({
      id: 'job-1',
      state: 'waitingForReview',
      progress: 90,
      scenes: [{ name: 'Basalt Deltas', voiceCount: 4, totalAssetBytes: 1024 }],
    })
    api.commitImport.mockResolvedValue({
      id: 'job-1',
      state: 'complete',
      progress: 100,
      sceneIds: ['scene-1'],
    })
    renderDialog()
    await chooseArchive()
    expect(await screen.findByText('Basalt Deltas')).toBeTruthy()
    fireEvent.click(
      screen.getByRole('button', { name: 'Commit converted scenes' }),
    )
    expect(api.commitImport).toHaveBeenCalledWith('job-1')
    expect(await screen.findByText(/Imported scene ids: scene-1/)).toBeTruthy()
  })

  it('requires and sends an explicit replacement for unavailable music', async () => {
    api.getJob.mockResolvedValue({
      id: 'job-1',
      state: 'waitingForRelink',
      progress: 90,
      unresolvedSongs: ['missing-song'],
    })
    api.relinkImport.mockResolvedValue({
      id: 'job-1',
      state: 'complete',
      progress: 100,
      sceneIds: ['scene-1'],
    })
    renderDialog()
    await chooseArchive()
    expect(await screen.findByText('Relink music')).toBeTruthy()
    const save = screen.getByRole('button', { name: 'Relink and save' })
    expect(save.disabled).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Pick replacement' }))
    fireEvent.click(save)
    expect(api.relinkImport).toHaveBeenCalledWith('job-1', {
      'missing-song': 'replacement-song',
    })
  })
})
