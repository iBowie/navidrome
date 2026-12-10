import React from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import VoiceEditor from './VoiceEditor'
import { newVoice } from './model'

vi.mock('react-admin', () => ({ useGetMany: () => ({ data: [] }) }))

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
})
