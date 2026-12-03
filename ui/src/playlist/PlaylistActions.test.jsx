import * as React from 'react'
import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { TestContext } from 'ra-test'
import { ThemeProvider, createTheme } from '@material-ui/core/styles'
import PlaylistActions from './PlaylistActions'

const { mockPermissions } = vi.hoisted(() => ({
  mockPermissions: { value: 'admin' },
}))

vi.mock('react-admin', async (importOriginal) => {
  const actual = await importOriginal()
  return {
    ...actual,
    usePermissions: () => ({ permissions: mockPermissions.value }),
  }
})

vi.mock('../config', () => ({
  default: {
    enableSharing: false,
    enableDownloads: false,
    losslessFormats: 'ape,flac,wav,aiff,aif,shn,wv',
  },
}))

const renderActions = () =>
  render(
    <TestContext>
      <ThemeProvider theme={createTheme()}>
        <PlaylistActions
          record={{ id: 'pl-1', name: 'P', songCount: 0, size: 0 }}
          ids={[]}
          data={{}}
        />
      </ThemeProvider>
    </TestContext>,
  )

describe('<PlaylistActions />', () => {
  it('shows the library-data buttons for admins', () => {
    renderActions()
    expect(screen.getByText('Edit type')).toBeInTheDocument()
    expect(screen.getByText('Link songs')).toBeInTheDocument()
    expect(screen.getByText('Edit localization')).toBeInTheDocument()
  })

  it('hides them for regular users', () => {
    mockPermissions.value = 'regular'
    renderActions()
    expect(screen.queryByText('Edit type')).not.toBeInTheDocument()
    expect(screen.queryByText('Link songs')).not.toBeInTheDocument()
  })
})
