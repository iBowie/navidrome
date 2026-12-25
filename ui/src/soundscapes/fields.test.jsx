import React, { useState } from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { RangeField } from './fields'

vi.mock('./api', () => ({
  useSoundscapeApi: () => ({
    listAssets: vi.fn().mockResolvedValue({ items: [] }),
    listPools: vi.fn().mockResolvedValue({ items: [] }),
  }),
}))

const Field = ({ onChange }) => {
  const [value, setValue] = useState(0)
  return (
    <RangeField
      label="Pan"
      min={-1}
      max={1}
      value={value}
      onChange={(next) => {
        setValue(next)
        onChange(next)
      }}
    />
  )
}

describe('RangeField numeric input', () => {
  afterEach(cleanup)

  it('keeps a negative zero while it is being edited', () => {
    const onChange = vi.fn()
    render(<Field onChange={onChange} />)
    const input = screen.getByDisplayValue('0')

    fireEvent.focus(input)
    fireEvent.change(input, { target: { value: '-0' } })

    expect(input.value).toBe('-0')
    expect(onChange).toHaveBeenLastCalledWith(-0)
  })

  it('preserves an incomplete minus sign during editing', () => {
    const onChange = vi.fn()
    render(<Field onChange={onChange} />)
    const input = screen.getByDisplayValue('0')

    fireEvent.focus(input)
    fireEvent.change(input, { target: { value: '-' } })
    expect(input.value).toBe('-')
    fireEvent.change(input, { target: { value: '-0.5' } })

    expect(input.value).toBe('-0.5')
    expect(onChange).toHaveBeenLastCalledWith(-0.5)
  })

  it.each(['0.5', '0,5'])('accepts %s as a decimal fraction', (text) => {
    const onChange = vi.fn()
    render(<Field onChange={onChange} />)
    const input = screen.getByDisplayValue('0')

    fireEvent.focus(input)
    fireEvent.change(input, { target: { value: text } })

    expect(input.value).toBe(text)
    expect(onChange).toHaveBeenLastCalledWith(0.5)
  })
})
