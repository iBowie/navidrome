import React, { useEffect, useRef, useState } from 'react'
import { useTranslate } from 'react-admin'
import {
  Button,
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  Typography,
  Box,
} from '@material-ui/core'
import httpClient from '../dataProvider/httpClient'
import subsonic from '../subsonic'

import { JoinWaveform, rate } from './JoinWaveform'

export default function LoopSearch({ song, loops, disabled, onAdd }) {
  const translate = useTranslate()
  const t = (key, args) => translate('loopSearch.' + key, args)
  const [open, setOpen] = useState(false)
  const [results, setResults] = useState(null)
  const [error, setError] = useState('')
  const [playing, setPlaying] = useState(null)
  const audio = useRef(null)
  const decoded = useRef(null)

  useEffect(() => {
    if (!open) return
    const controller = new AbortController()
    const { signal } = controller
    httpClient(
      '/api/librarydata/loops/search?id=' + encodeURIComponent(song.id),
      {
        method: 'POST',
        signal,
      },
    )
      .then(({ json }) => {
        if (!signal.aborted)
          setResults(
            json.map((item) => ({ ...item, offsets: { start: 0, end: 0 } })),
          )
      })
      .catch(({ status }) => {
        if (!signal.aborted)
          setError({ 422: 'duration', 429: 'busy' }[status] || 'error')
      })
    return () => {
      controller.abort()
      audio.current?.abort()
      audio.current = null
      decoded.current = null
    }
  }, [open, song.id])

  const preview = async (item, start, end) => {
    audio.current?.abort()
    setPlaying(null)
    setError('')
    if (playing === item) return
    const controller = new AbortController()
    audio.current = controller
    const { signal } = controller
    setPlaying(item)
    try {
      const context = new AudioContext()
      signal.addEventListener('abort', () => context.close())
      await context.resume()
      if (!decoded.current) {
        const response = await fetch(subsonic.streamUrl(song.id), { signal })
        if (!response.ok) throw new Error()
        const buffer = await context.decodeAudioData(
          await response.arrayBuffer(),
        )
        if (signal.aborted) return
        decoded.current = buffer
      }
      const buffer = decoded.current
      if (signal.aborted) return
      if (buffer.duration < end) throw new Error()
      const source = context.createBufferSource()
      source.buffer = buffer
      source.loop = true
      source.loopStart = start
      source.loopEnd = end
      source.connect(context.destination)
      source.onended = () => {
        if (!signal.aborted) {
          controller.abort()
          setPlaying(null)
        }
      }
      source.start(0, end - 2, 4)
    } catch {
      if (!signal.aborted) {
        controller.abort()
        setPlaying(null)
        setError('failed')
      }
    }
  }

  return (
    <>
      <Button
        disabled={disabled}
        onClick={() => {
          setResults(null)
          setError('')
          setPlaying(null)
          setOpen(true)
        }}
      >
        {t('find')}
      </Button>
      <Dialog open={open} onClose={() => setOpen(false)} fullWidth>
        <DialogTitle>
          {t('find')} · {song.title}
        </DialogTitle>
        <DialogContent dividers>
          {error && (
            <Typography color="error" role="alert">
              {t(error)}
            </Typography>
          )}
          {!results && !error && (
            <Typography role="status">{t('searching')}</Typography>
          )}
          {results && (
            <Typography>{t(results.length ? 'help' : 'empty')}</Typography>
          )}
          {results?.map((item) => {
            const { similarity, matched, offsets } = item
            const start = item.start + offsets.start / rate
            const end = item.end + offsets.end / rate
            const added = loops.some(
              (l) =>
                Math.abs(l.start - start) < 0.5 / rate &&
                Math.abs(l.end - end) < 0.5 / rate,
            )
            return (
              <Box key={item.end} mt={2}>
                <Typography variant="subtitle1">
                  {start.toFixed(6)} – {end.toFixed(6)} s ·{' '}
                  {(end - start).toFixed(6)} s
                </Typography>
                <Typography color="textSecondary">
                  {item.kind === 'musical'
                    ? t(item.projected ? 'cadence' : 'musical', {
                        beats: item.beats,
                        bpm: item.bpm,
                      })
                    : item.kind === 'quiet'
                      ? t('quiet')
                      : t('match', {
                          percent: (similarity * 100).toFixed(1),
                          seconds: matched,
                        })}
                </Typography>
                {item.startWave && item.endWave && (
                  <JoinWaveform
                    item={item}
                    onChange={(next) => {
                      if (playing === item) {
                        audio.current?.abort()
                        setPlaying(null)
                      }
                      setResults((current) =>
                        current.map((row) =>
                          row.end === item.end
                            ? { ...row, offsets: next }
                            : row,
                        ),
                      )
                    }}
                    t={t}
                  />
                )}
                <Button onClick={() => preview(item, start, end)}>
                  {t(playing === item ? 'stop' : 'preview')}
                </Button>
                <Button
                  color="primary"
                  disabled={added}
                  onClick={() =>
                    onAdd({
                      start,
                      end,
                      name: t('name', { number: loops.length + 1 }),
                    })
                  }
                >
                  {t(added ? 'added' : 'add')}
                </Button>
              </Box>
            )
          })}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setOpen(false)}>{t('close')}</Button>
        </DialogActions>
      </Dialog>
    </>
  )
}
