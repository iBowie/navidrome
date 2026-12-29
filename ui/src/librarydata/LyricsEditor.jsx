import React, { useEffect, useRef, useState } from 'react'
import { useTranslate } from 'react-admin'
import {
  Box,
  Button,
  ButtonGroup,
  MenuItem,
  LinearProgress,
  TextField,
  Typography,
} from '@material-ui/core'
import subsonic from '../subsonic'
import { originalRows, pairedRows, referenceRows } from './lyricsTiming'

export default function LyricsEditor({
  songId,
  song = {},
  language,
  value = '',
  onChange,
  disabled = false,
}) {
  const translate = useTranslate()
  const t = (key, args) => translate('lyricsEditor.' + key, args)
  const [local, setOriginal] = useState([])
  const [localStatus, setStatus] = useState('loading')
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    let current = true
    setOriginal([])
    setStatus('loading')
    async function load() {
      const rows = originalRows(await subsonic.getLyricsBySongId(songId))
      if (current) {
        setOriginal(rows)
        setStatus(rows.length ? 'ready' : 'empty')
      }
    }
    load().catch(() => {
      if (current) setStatus('failed')
    })
    return () => {
      current = false
    }
  }, [songId, retry])

  const [external, setExternal] = useState(false)
  const [title, setTitle] = useState(song.title || '')
  const [artist, setArtist] = useState(song.artist || '')
  const [matches, setMatches] = useState([])
  const [selected, setSelected] = useState(0)
  const [searchStatus, setSearchStatus] = useState('idle')
  const pending = useRef(null)
  useEffect(() => () => pending.current?.abort(), [])
  const resetSearch = () => {
    pending.current?.abort()
    setMatches([])
    setSelected(0)
    setSearchStatus('idle')
  }
  const search = async () => {
    resetSearch()
    const controller = new AbortController()
    pending.current = controller
    setSearchStatus('searching')
    const params = new URLSearchParams({ track_name: title.trim() })
    if (artist.trim()) params.set('artist_name', artist.trim())
    const timer = setTimeout(() => {
      controller.abort()
      setSearchStatus('searchError')
    }, 15000)
    try {
      const response = await fetch('https://lrclib.net/api/search?' + params, {
        signal: controller.signal,
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
      })
      if (!response.ok) throw new Error()
      const hits = await response.json()
      if (controller.signal.aborted) return
      const results = hits
        .filter((hit) => !hit.instrumental)
        .map((hit) => ({ ...hit, rows: referenceRows(hit) }))
        .filter((hit) => hit.rows.length)
        .sort((a, b) =>
          song.duration
            ? Math.abs(a.duration - song.duration) -
              Math.abs(b.duration - song.duration)
            : 0,
        )
      setMatches(results)
      setSearchStatus(results.length ? 'ready' : 'noMatches')
    } catch {
      if (!controller.signal.aborted) setSearchStatus('searchError')
    } finally {
      clearTimeout(timer)
    }
  }
  const original = external ? matches[selected]?.rows || [] : local
  const status = external ? searchStatus : localStatus
  const { rows, lines, canTime } = pairedRows(original, value)
  const name = (() => {
    if (!language.trim()) return ''
    try {
      return new Intl.DisplayNames(undefined, { type: 'language' }).of(
        language.trim(),
      )
    } catch {
      return language.trim()
    }
  })()
  return (
    <Box mt={2}>
      <Box
        mb={2}
        display="flex"
        alignItems="center"
        gridGap={12}
        flexWrap="wrap"
      >
        <Typography variant="subtitle2">{t('reference')}</Typography>
        <ButtonGroup size="small" color="primary">
          <Button
            aria-pressed={!external}
            variant={!external ? 'contained' : 'outlined'}
            onClick={() => setExternal(false)}
          >
            Navidrome
          </Button>
          <Button
            aria-pressed={external}
            variant={external ? 'contained' : 'outlined'}
            onClick={() => setExternal(true)}
          >
            LRCLIB
          </Button>
        </ButtonGroup>
      </Box>
      {external && (
        <>
          <Box
            mb={2}
            display="flex"
            flexWrap="wrap"
            alignItems="center"
            gridGap={12}
          >
            <TextField
              label={t('track')}
              value={title}
              onChange={(e) => {
                resetSearch()
                setTitle(e.target.value)
              }}
            />
            <TextField
              label={t('artist')}
              value={artist}
              onChange={(e) => {
                resetSearch()
                setArtist(e.target.value)
              }}
            />
            <Button
              color="primary"
              variant="outlined"
              disabled={!title.trim() || searchStatus === 'searching'}
              onClick={search}
            >
              {t('search')}
            </Button>
          </Box>
          {matches.length > 0 && (
            <Box mb={2}>
              <TextField
                fullWidth
                select
                label={t('match')}
                value={selected}
                onChange={(e) => setSelected(e.target.value)}
              >
                {matches.map((hit, i) => (
                  <MenuItem key={hit.id} value={i}>
                    {[
                      hit.trackName,
                      hit.artistName,
                      hit.albumName,
                      hit.duration &&
                        Math.floor(hit.duration / 60) +
                          ':' +
                          String(Math.floor(hit.duration % 60)).padStart(
                            2,
                            '0',
                          ),
                      t(hit.rows[0].time ? 'synced' : 'plain'),
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </MenuItem>
                ))}
              </TextField>
            </Box>
          )}
        </>
      )}

      <Box
        display="grid"
        gridGap={16}
        gridTemplateColumns="repeat(auto-fit, minmax(min(100%, 280px), 1fr))"
      >
        <div>
          {status === 'ready' ? (
            <TextField
              fullWidth
              multiline
              variant="outlined"
              minRows={10}
              maxRows={10}
              label={t('original')}
              InputProps={{ readOnly: true }}
              inputProps={{ dir: 'auto' }}
              value={original
                .map((r) => [r.time, r.text].filter(Boolean).join(' '))
                .join('\n')}
              helperText={t('count', { count: original.length })}
            />
          ) : (
            <Box p={2}>
              {(status === 'loading' || status === 'searching') && (
                <LinearProgress />
              )}
              <Typography role="status" color="textSecondary">
                {t(status)}
              </Typography>
              {status === 'failed' && (
                <Button onClick={() => setRetry(retry + 1)}>
                  {t('retry')}
                </Button>
              )}
            </Box>
          )}
        </div>
        <TextField
          fullWidth
          multiline
          variant="outlined"
          minRows={10}
          maxRows={10}
          label={[t('translation'), name].filter(Boolean).join(' · ')}
          disabled={disabled}
          placeholder={t('paste')}
          InputLabelProps={{ shrink: true }}
          inputProps={{ dir: 'auto' }}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          helperText={t('count', { count: lines.length })}
        />
      </Box>
      {original.some((row) => row.time) && (
        <Box display="flex" flexWrap="wrap" alignItems="center" mt={1}>
          <Button
            color="primary"
            variant="outlined"
            disabled={disabled || !canTime}
            onClick={() =>
              onChange(rows.map((row, i) => row.time + lines[i]).join('\n'))
            }
          >
            {t('timing')}
          </Button>
          <Box ml={1}>
            <Typography variant="caption" color="textSecondary">
              {t('hint')}
            </Typography>
          </Box>
        </Box>
      )}
    </Box>
  )
}
