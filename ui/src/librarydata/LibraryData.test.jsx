import * as React from 'react'
import { render, cleanup } from '@testing-library/react'
import LibraryData from './LibraryData'
import { useGetList } from 'react-admin'
import { describe, it, expect, afterEach, vi } from 'vitest'

vi.mock('react-admin', () => ({
  Title: () => null,
  useGetList: vi.fn(() => ({ ids: [], data: {}, loaded: true })),
}))

vi.mock('@material-ui/core', () => ({
  Button: ({ children }) => <button>{children}</button>,
  Card: ({ children }) => <div>{children}</div>,
  CardContent: ({ children }) => <div>{children}</div>,
  CardHeader: () => null,
  Checkbox: () => null,
  Chip: () => null,
  Divider: () => null,
  FormControlLabel: () => null,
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
  TextField: ({ label }) => <input aria-label={label} />,
}))

vi.mock('../dataProvider/httpClient', () => ({ default: vi.fn() }))

describe('LibraryData', () => {
  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
  })

  it('queries album songs with the react-admin v3 positional useGetList signature', () => {
    render(<LibraryData />)
    expect(useGetList).toHaveBeenCalledWith(
      'song',
      { page: 1, perPage: 2000 },
      { field: 'album', order: 'ASC' },
      { album_id: '-' },
    )
  })
})
