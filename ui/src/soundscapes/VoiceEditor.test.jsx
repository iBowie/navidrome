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

  const pool = {
    id: 'pool-1',
    name: 'Birds',
    assets: [],
    gain: 0.35,
    pitch: 1.2,
    trigger: { initialDelaySeconds: 2, intervalSeconds: 30 },
    spatial: { mode: 'stereo', pan: [-0.8, 0.8] },
  }
  const renderVoice = (voice) => {
    const onChange = vi.fn()
    render(
      <VoiceEditor
        voice={voice}
        index={0}
        onChange={onChange}
        onRemove={vi.fn()}
        catalog={{ assets: [], pools: [pool] }}
        onPreview={vi.fn()}
        errors={{}}
      />,
    )
    return onChange
  }

  it('removes explicit voice values to inherit pool defaults', () => {
    const onChange = renderVoice({
      ...newVoice('oneShot'),
      sound: { pool: 'pool-1' },
      gain: 0.25,
      pitch: 1.1,
      trigger: { initialDelaySeconds: 1, intervalSeconds: 10 },
      spatial: { mode: 'stereo', pan: 0.5 },
    })

    fireEvent.click(screen.getByLabelText('Gain: Use pool default'))
    expect(onChange.mock.calls[0][1].gain).toBeUndefined()
    fireEvent.click(screen.getByLabelText('Pitch: Use pool default'))
    expect(onChange.mock.calls[1][1].pitch).toBeUndefined()
    fireEvent.click(screen.getByLabelText('Timing: Use pool default'))
    expect(onChange.mock.calls[2][1].trigger).toBeUndefined()
    fireEvent.click(screen.getByLabelText('Positioning: Use pool default'))
    expect(onChange.mock.calls[3][1].spatial).toBeUndefined()
  })

  it('shows inherited values as read-only and creates overrides on demand', () => {
    const onChange = renderVoice({
      ...newVoice('oneShot'),
      sound: { pool: 'pool-1' },
    })
    const gain = screen.getByLabelText('Gain')
    expect(gain.disabled).toBe(true)
    expect(gain.value).toBe('0.35')

    fireEvent.click(screen.getByLabelText('Gain: Use pool default'))
    expect(onChange.mock.calls[0][1].gain).toBe(0.35)
    fireEvent.click(screen.getByLabelText('Timing: Use pool default'))
    expect(onChange.mock.calls[1][1].trigger).toEqual(pool.trigger)
    fireEvent.click(screen.getByLabelText('Positioning: Use pool default'))
    expect(onChange.mock.calls[2][1].spatial).toEqual(pool.spatial)
  })

  it('keeps script step overrides unset when using pool defaults', () => {
    const voice = {
      ...newVoice('script'),
      gain: 0.4,
      scenarios: [
        {
          name: 'Calls',
          weight: 1,
          steps: [
            {
              type: 'play',
              sound: { pool: 'pool-1' },
              waitUntilEnded: true,
            },
          ],
        },
      ],
    }
    const onChange = renderVoice(voice)
    const gain = screen.getByLabelText('Gain override')
    expect(gain.disabled).toBe(true)
    expect(gain.value).toBe('0.35')

    fireEvent.click(screen.getByLabelText('Gain override: Use pool default'))
    expect(onChange.mock.calls[0][1].scenarios[0].steps[0].gain).toBe(0.35)
  })
})
