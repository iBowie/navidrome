import React from 'react'
import { expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import LyricsEditor from './LyricsEditor'
import subsonic from '../subsonic'

vi.mock('react-admin', () => ({ useTranslate: () => (key) => key }))
vi.mock('../subsonic', () => ({ default: { getLyricsBySongId: vi.fn() } }))

it('aligns pasted lines with the original vocals and protects existing timing', async () => {
  subsonic.getLyricsBySongId.mockResolvedValue([
    { kind: 'translation', synced: true, line: [{ start: 0, value: 'other' }] },
    {
      kind: 'main',
      synced: true,
      offset: 100,
      line: [
        { start: 100, value: 'first' },
        { start: 2000, value: '' },
        { start: 62345, value: 'last' },
      ],
    },
  ])
  const onChange = vi.fn()
  const editor = (value) => (
    <LyricsEditor
      songId="one"
      language="fr"
      value={value}
      onChange={onChange}
    />
  )
  const { rerender } = render(editor('un'))
  const timing = await screen.findByRole('button', {
    name: 'lyricsEditor.timing',
  })
  expect(timing.disabled).toBe(true)
  rerender(editor('un\r\ndeux\n'))
  fireEvent.click(timing)
  expect(onChange).toHaveBeenCalledWith('[00:00.000]un\n[01:02.245]deux')
  rerender(editor('[00:01.00]un\ndeux'))
  expect(timing.disabled).toBe(true)
})

it('uses LRCLIB timing only on request and keeps the translation when switching back', async () => {
  subsonic.getLyricsBySongId.mockResolvedValue([])
  const request = vi.fn().mockResolvedValue({
    ok: true,
    json: async () => [
      {
        id: 1,
        trackName: 'Sample',
        artistName: 'Example',
        syncedLyrics: '[00:02.30]one\n[01:03.456]two',
      },
    ],
  })
  vi.stubGlobal('fetch', request)
  const onChange = vi.fn()
  const { unmount } = render(
    <LyricsEditor
      songId="two"
      song={{ title: 'Sample', artist: 'Example' }}
      language="fr"
      value={'a\nb'}
      onChange={onChange}
    />,
  )
  try {
    await screen.findByText('lyricsEditor.empty')
    expect(request).not.toHaveBeenCalled()
    fireEvent.click(screen.getByText('LRCLIB'))
    fireEvent.click(screen.getByText('lyricsEditor.search'))
    await screen.findByDisplayValue('[00:02.300] one [01:03.456] two')
    expect(request).toHaveBeenCalledWith(
      'https://lrclib.net/api/search?track_name=Sample&artist_name=Example',
      expect.objectContaining({
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
      }),
    )
    expect(onChange).not.toHaveBeenCalled()
    fireEvent.click(screen.getByText('lyricsEditor.timing'))
    expect(onChange).toHaveBeenCalledWith('[00:02.300]a\n[01:03.456]b')
    fireEvent.click(screen.getByText('Navidrome'))
    expect(screen.queryByText('lyricsEditor.timing')).toBeNull()
    expect(screen.getByDisplayValue('a b')).toBeTruthy()
  } finally {
    unmount()
    vi.unstubAllGlobals()
  }
})

it('keeps the draft through a failed search and plain-text retry', async () => {
  subsonic.getLyricsBySongId.mockResolvedValue([])
  vi.stubGlobal(
    'fetch',
    vi
      .fn()
      .mockRejectedValueOnce(new Error())
      .mockResolvedValueOnce({
        ok: true,
        json: async () => [
          { id: 2, trackName: 'Sample', plainLyrics: 'Reference text' },
        ],
      }),
  )
  const { unmount } = render(
    <LyricsEditor
      songId="three"
      song={{ title: 'Sample' }}
      language="fr"
      value="Draft"
      onChange={vi.fn()}
    />,
  )
  try {
    await screen.findByText('lyricsEditor.empty')
    fireEvent.click(screen.getByText('LRCLIB'))
    fireEvent.click(screen.getByText('lyricsEditor.search'))
    await screen.findByText('lyricsEditor.searchError')
    fireEvent.click(screen.getByText('lyricsEditor.search'))
    await screen.findByDisplayValue('Reference text')
    expect(screen.getByDisplayValue('Draft')).toBeTruthy()
    expect(screen.queryByText('lyricsEditor.timing')).toBeNull()
  } finally {
    unmount()
    vi.unstubAllGlobals()
  }
})
