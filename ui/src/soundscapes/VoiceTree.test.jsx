import React from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import VoiceTree from './VoiceTree'

const voices = [
  { key: 'weather.wind', name: 'Gentle wind', kind: 'ambient' },
  { key: 'wildlife.birds', kind: 'oneShot' },
  { key: 'rain', kind: 'ambient' },
]

describe('VoiceTree', () => {
  afterEach(cleanup)

  it('groups voices by kind and key while preserving their scene indexes', () => {
    const onSelect = vi.fn()
    render(
      <VoiceTree
        voices={voices}
        selectedIndex={null}
        onSelect={onSelect}
        onAdd={vi.fn()}
      />,
    )

    expect(screen.getByText('weather')).toBeTruthy()
    expect(screen.getByText('Gentle wind')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Edit Gentle wind' }))
    expect(onSelect).toHaveBeenLastCalledWith(0)
    fireEvent.click(screen.getByRole('button', { name: 'Edit rain' }))
    expect(onSelect).toHaveBeenLastCalledWith(2)
  })
})
