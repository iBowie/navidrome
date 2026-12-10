import React from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import PoolEditor from './PoolEditor'

vi.mock('./fields', () => ({
  NumberField: () => null,
  RangeField: () => null,
  TagsField: () => null,
  SoundPicker: ({ onChange }) => (
    <button onClick={() => onChange({ asset: 'asset-1' })}>Choose sound</button>
  ),
}))

const emptyPool = { name: 'New pool', description: '', tags: [], assets: [] }
const renderEditor = (pool, onChange = vi.fn(), onSave = vi.fn()) =>
  render(
    <PoolEditor
      pool={pool}
      assets={[{ id: 'asset-1', name: 'Rain' }]}
      onChange={onChange}
      onSave={onSave}
      onPreview={vi.fn()}
      saving={false}
    />,
  )

describe('PoolEditor', () => {
  afterEach(cleanup)

  it('lets a new empty pool add its first variant', () => {
    const onChange = vi.fn()
    renderEditor(emptyPool, onChange)
    expect(screen.getByRole('button', { name: 'Save pool' }).disabled).toBe(
      true,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Choose sound' }))
    fireEvent.click(screen.getByRole('button', { name: 'Add variant' }))
    expect(onChange).toHaveBeenCalledWith({
      ...emptyPool,
      assets: [{ asset: 'asset-1', weight: 1 }],
    })
  })

  it('enables saving once the pool has a variant', () => {
    const onSave = vi.fn()
    renderEditor(
      { ...emptyPool, assets: [{ asset: 'asset-1', weight: 1 }] },
      vi.fn(),
      onSave,
    )
    const save = screen.getByRole('button', { name: 'Save pool' })
    expect(save.disabled).toBe(false)
    fireEvent.click(save)
    expect(onSave).toHaveBeenCalled()
  })

  it('shows server validation errors inside the editor', () => {
    render(
      <PoolEditor
        pool={emptyPool}
        assets={[]}
        onChange={vi.fn()}
        onSave={vi.fn()}
        onPreview={vi.fn()}
        saving={false}
        error="a pool requires at least one asset"
      />,
    )
    expect(screen.getByRole('alert').textContent).toContain(
      'requires at least one',
    )
  })
})
