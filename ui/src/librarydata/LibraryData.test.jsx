import * as React from 'react'
import { render, cleanup, fireEvent, screen } from '@testing-library/react'
import LibraryData, { LinksTable } from './LibraryData'
import { linkWarnings, lengthMismatch } from './checks'
import { useGetList, useGetMany } from 'react-admin'
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'

vi.mock('react-admin', () => ({
  Title: () => null,
  useTranslate: () => (key) => key,
  useGetList: vi.fn(() => ({ ids: [], data: {}, loaded: true })),
  useGetMany: vi.fn(() => ({ data: [] })),
}))

vi.mock('@material-ui/core', () => ({
  Button: ({ children }) => <button>{children}</button>,
  Card: ({ children }) => <div>{children}</div>,
  CardContent: ({ children }) => <div>{children}</div>,
  CardHeader: ({ title }) => <h2>{title}</h2>,
  Checkbox: () => null,
  Chip: () => null,
  Divider: () => null,
  FormControlLabel: () => null,
  IconButton: ({ children, onClick, ...props }) => (
    <button aria-label={props['aria-label']} onClick={onClick}>
      {children}
    </button>
  ),
  List: ({ children }) => <div>{children}</div>,
  ListItem: ({ children }) => <div>{children}</div>,
  ListItemText: () => null,
  makeStyles: () => () => ({}),
  MenuItem: ({ children }) => <option>{children}</option>,
  Paper: ({ children }) => <div>{children}</div>,
  Popper: ({ children }) => <div>{children}</div>,
  Table: ({ children }) => <div>{children}</div>,
  TableBody: ({ children }) => <div>{children}</div>,
  TableCell: ({ children }) => <div>{children}</div>,
  TableHead: ({ children }) => <div>{children}</div>,
  TableRow: ({ children }) => <div>{children}</div>,
  TextField: ({ label, value, onChange }) => (
    <input aria-label={label} value={value} onChange={onChange} />
  ),
}))

vi.mock('./WaveformEditor', () => ({
  default: ({ offsetMs, onApply }) => (
    <button onClick={() => onApply(-125.5)}>Align {offsetMs}</button>
  ),
}))

vi.mock('../dataProvider', () => {
  const provider = { getLibraryData: vi.fn(), putLibraryData: vi.fn() }
  return { useDirectDataProvider: () => provider }
})

describe('LibraryData', () => {
  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
  })

  it.each(['types', 'links', 'loops', 'localization'])(
    'renders only the %s editor',
    (page) => {
      render(<LibraryData page={page} />)
      expect(screen.getByRole('heading').textContent).toBe('libraryData.' + page)
      if (page !== 'localization') {
        expect(useGetList).not.toHaveBeenCalledWith(
          'song', expect.anything(), expect.anything(), { album_id: '-' },
        )
      }
    },
  )

  it('queries album songs with the react-admin v3 positional useGetList signature', () => {
    render(<LibraryData page="localization" />)
    expect(useGetList).toHaveBeenCalledWith(
      'song',
      { page: 1, perPage: 2000 },
      { field: 'album', order: 'ASC' },
      { album_id: '-' },
    )
  })
})

describe('LinksTable', () => {
  const links = [
    { a: 's1', b: 's2', kind: 'version', label: 'Remaster', crossfade: true },
    { a: 's1', b: 's3', kind: 'counterpart', context: ['pl1'], merge: true },
  ]
  const renderTable = (props) =>
    render(
      <LinksTable
        links={links}
        sourceId="s1"
        sourceDuration={200}
        onAdd={() => {}}
        onChange={() => {}}
        onDelete={() => {}}
        {...props}
      />,
    )

  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
  })

  beforeEach(() => {
    useGetMany.mockImplementation((resource, ids) => ({
      data:
        resource === 'song'
          ? [
              {
                id: 's2',
                title: 'Song Two',
                artist: 'Artist Two',
                duration: 210,
              },
              {
                id: 's3',
                title: 'Song Three',
                artist: 'Artist Three',
                duration: 200,
              },
            ].filter((s) => ids.includes(s.id))
          : [{ id: 'pl1', name: 'Evening mix' }],
    }))
  })

  it('shows resolved song and scope names instead of raw ids', () => {
    renderTable()
    expect(screen.queryByText('s2')).toBeNull()
    expect(screen.getByText('Song Two')).toBeTruthy()
    expect(screen.getByText('Evening mix')).toBeTruthy()
  })

  it('reverses the offset when editing from side B and saves it in A to B order', () => {
    const onChange = vi.fn()
    renderTable({
      onChange,
      links: [{ a: 's2', b: 's1', crossfade: true, offsetMs: 200 }],
    })
    fireEvent.click(screen.getByText('Align -200'))
    expect(onChange).toHaveBeenCalledWith(0, { offsetMs: 125.5 })
  })

  it('deletes the row its button belongs to', () => {
    const onDelete = vi.fn()
    renderTable({ onDelete })
    fireEvent.click(screen.getAllByLabelText('delete link')[1])
    expect(onDelete).toHaveBeenCalledWith(1)
  })

  it('edits a row field through onChange', () => {
    const onChange = vi.fn()
    renderTable({ onChange })
    // textbox order per row: kind select, label, back label — the label is the second one
    fireEvent.change(screen.getAllByRole('textbox')[1], {
      target: { value: 'Remaster 2' },
    })
    expect(onChange).toHaveBeenCalledWith(0, { label: 'Remaster 2' })
  })

  it('warns on a crossfade link whose songs differ in length by more than 3s', () => {
    renderTable()
    expect(screen.getByTitle(/differ in length by 10s/)).toBeTruthy()
  })

  it('does not warn when crossfade is off', () => {
    renderTable({ links: [{ a: 's1', b: 's2', kind: 'version' }] })
    expect(screen.queryByTitle(/differ in length/)).toBeNull()
  })
})

describe('linkWarnings', () => {
  it('warns when the target is already linked', () => {
    const warnings = linkWarnings([{ b: 's2' }], { id: 's2', title: 'Two' })
    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toContain('already linked')
  })

  it('stays quiet for a new target', () => {
    expect(
      linkWarnings([{ b: 's2' }], { id: 's3', title: 'Three' }),
    ).toHaveLength(0)
  })
})

describe('lengthMismatch', () => {
  it('returns the difference when crossfade is on and lengths differ by more than 3s', () => {
    expect(lengthMismatch(200, 210, true)).toBe(10)
  })

  it('is null when lengths are within 3s', () => {
    expect(lengthMismatch(200, 203, true)).toBeNull()
  })

  it('is null when crossfade is off', () => {
    expect(lengthMismatch(200, 500, false)).toBeNull()
  })
})
