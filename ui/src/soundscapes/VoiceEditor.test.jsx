import React from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import VoiceEditor from './VoiceEditor'
import { newVoice } from './model'

vi.mock('react-admin', () => ({
  useGetMany: () => ({
    data: [undefined, { id: 'other-song', title: 'Other' }],
  }),
}))
vi.mock('./api', () => ({
  useSoundscapeApi: () => ({
    listAssets: vi.fn().mockResolvedValue({ items: [] }),
    listPools: vi.fn().mockResolvedValue({ items: [] }),
  }),
}))
vi.mock('../librarydata/EntityPicker', () => ({ EntityPicker: () => null }))

describe('VoiceEditor script rows', () => {
  afterEach(cleanup)

  it('adds ordered visual steps to the selected scenario', () => {
    const voice = newVoice('script')
    const onChange = vi.fn()
    render(
      <VoiceEditor
        voice={voice}
        index={0}
        onChange={onChange}
        onRemove={vi.fn()}
        catalog={{ assets: [], pools: [] }}
        onPreview={vi.fn()}
        errors={{}}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Add step' }))
    expect(onChange).toHaveBeenCalledWith(
      0,
      expect.objectContaining({
        scenarios: [
          expect.objectContaining({
            steps: [
              { type: 'delay', seconds: 1 },
              { type: 'play', waitUntilEnded: true },
            ],
          }),
        ],
      }),
    )
  })

  it('adds named, weighted scenarios', () => {
    const voice = newVoice('script')
    const onChange = vi.fn()
    render(
      <VoiceEditor
        voice={voice}
        index={0}
        onChange={onChange}
        onRemove={vi.fn()}
        catalog={{ assets: [], pools: [] }}
        onPreview={vi.fn()}
        errors={{}}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Add scenario' }))
    const changed = onChange.mock.calls[0][1]
    expect(changed.scenarios).toHaveLength(2)
    expect(changed.scenarios[1]).toMatchObject({
      name: 'Scenario 2',
      weight: 1,
    })
  })

  it('removes pan when an ambient voice switches to omni', () => {
    const voice = {
      ...newVoice('ambient'),
      sound: { asset: 'asset-1' },
      spatial: { mode: 'stereo', pan: 0.4 },
    }
    const onChange = vi.fn()
    render(
      <VoiceEditor
        voice={voice}
        index={0}
        onChange={onChange}
        onRemove={vi.fn()}
        catalog={{ assets: [], pools: [] }}
        onPreview={vi.fn()}
        errors={{}}
      />,
    )
    fireEvent.change(screen.getByDisplayValue('stereo'), {
      target: { value: 'omni' },
    })
    expect(onChange.mock.calls[0][1].spatial).toEqual({ mode: 'omni' })
  })

  it('renders saved music when the song query contains missing records', () => {
    const voice = { ...newVoice('music'), tracks: [{ song: 'missing-song' }] }
    render(
      <VoiceEditor
        voice={voice}
        index={0}
        onChange={vi.fn()}
        onRemove={vi.fn()}
        catalog={{ assets: [], pools: [] }}
        onPreview={vi.fn()}
        errors={{}}
      />,
    )
    expect(screen.getByText(/Navidrome song: missing-song/)).toBeTruthy()
  })
})
