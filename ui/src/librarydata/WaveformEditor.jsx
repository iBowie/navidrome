import React, { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslate } from 'react-admin'
import {
  Box,
  Button,
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  TextField,
  Typography,
} from '@material-ui/core'
import subsonic from '../subsonic'
import { JoinWaveform, rate } from './JoinWaveform'

const zero = { start: 0, end: 0 }

function waveform(buffer, time) {
  return [0, 1].map((channel) => {
    const data = buffer.getChannelData(
      Math.min(channel, buffer.numberOfChannels - 1),
    )
    return Array.from({ length: 2881 }, (_, i) => {
      const index = Math.round((time + (i - 1440) / rate) * buffer.sampleRate)
      return (data[index] || 0) * 32768
    })
  })
}

function fade(context, from, to, end, start, done) {
  const before = Math.min(2, end, start)
  const after = Math.min(2, from.duration - end, to.duration - start)
  const duration = before + after
  const when = context.currentTime + 0.03
  for (const incoming of [false, true]) {
    const source = context.createBufferSource()
    source.buffer = incoming ? to : from
    const gain = context.createGain()
    gain.gain.setValueAtTime(incoming ? 0 : 1, when + before * 0.5)
    gain.gain.linearRampToValueAtTime(
      incoming ? 1 : 0,
      when + before + after * 0.5,
    )
    source.connect(gain)
    gain.connect(context.destination)
    if (incoming) source.onended = done
    source.start(when, (incoming ? start : end) - before, duration)
  }
}

function mono(buffer) {
  const data = buffer.getChannelData(0).slice()
  if (buffer.numberOfChannels > 1) {
    const right = buffer.getChannelData(1)
    for (let i = 0; i < data.length; i++) data[i] = (data[i] + right[i]) / 2
  }
  return data
}

function Editor({
  sourceId,
  targetId,
  title,
  loop,
  offsetMs,
  onApply,
  close,
  t,
}) {
  const linked = !!targetId
  const [buffers, setBuffers] = useState(null)
  const [error, setError] = useState(false)
  const [base, setBase] = useState(null)
  const [offsets, setOffsets] = useState(zero)
  const [playing, setPlaying] = useState(false)
  const audio = useRef(null)
  const original = useRef(null)
  const worker = useRef(null)
  const [search, setSearch] = useState(null)
  const stop = () => {
    audio.current?.close()
    audio.current = null
    setPlaying(false)
  }
  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    async function load() {
      const context = new AudioContext()
      try {
        const decode = async (id) => {
          const response = await fetch(subsonic.streamUrl(id), { signal })
          if (!response.ok) throw new Error()
          return context.decodeAudioData(await response.arrayBuffer())
        }
        const from = await decode(sourceId)
        const to = linked ? await decode(targetId) : from
        if (signal.aborted) return
        const delta = offsetMs / 1000
        const earliest = Math.max(0, -delta)
        const latest = Math.min(from.duration, to.duration - delta)
        const anchor = Math.min(earliest + 30, (earliest + latest) / 2)
        original.current = linked
          ? { end: anchor, start: anchor + delta }
          : { start: loop.start, end: loop.end }
        setBase(original.current)
        setBuffers({ from, to })
      } finally {
        context.close()
      }
    }
    load().catch(() => {
      if (!signal.aborted) setError(true)
    })
    return () => {
      worker.current?.terminate()
      controller.abort()
      audio.current?.close()
      audio.current = null
    }
  }, [sourceId, targetId, linked, loop, offsetMs])

  const waves = useMemo(
    () =>
      buffers && {
        endWave: waveform(buffers.from, Number(base.end)),
        startWave: waveform(buffers.to, Number(base.start)),
      },
    [buffers, base],
  )
  const start = Number(base?.start) + offsets.start / rate
  const end = Number(base?.end) + offsets.end / rate
  const delta = Math.round((start - end) * 1e6) / 1000
  const valid =
    buffers &&
    base.start !== '' &&
    base.end !== '' &&
    start >= 0 &&
    end >= 0 &&
    start <= buffers.to.duration &&
    end <= buffers.from.duration &&
    (linked
      ? Math.min(start, end) +
          Math.min(buffers.to.duration - start, buffers.from.duration - end) >
        0
      : end > start)
  const change = (points, shift = zero) => {
    stop()
    worker.current?.terminate()
    worker.current = null
    setSearch(null)
    setBase(points)
    setOffsets(shift)
    setError(false)
  }
  const suggest = () => {
    stop()
    setError(false)
    if (worker.current) {
      worker.current.terminate()
      worker.current = null
      setSearch(null)
      return
    }
    const finish = (status) => {
      worker.current?.terminate()
      worker.current = null
      setSearch(status)
    }
    try {
      setSearch({ key: 'finding' })
      const task = new Worker(new URL('./offset.worker.js', import.meta.url), {
        type: 'module',
      })
      worker.current = task
      task.onerror = () => {
        if (worker.current === task) finish({ key: 'searchError' })
      }
      task.onmessage = ({ data }) => {
        if (worker.current !== task) return
        if (!data) return finish({ key: 'noOffset' })
        change({ start: data.start, end: data.end })
        finish({ key: 'found', votes: data.votes, total: data.total })
      }
      const from = mono(buffers.from),
        to = mono(buffers.to)
      task.postMessage({ from, to, rate: buffers.from.sampleRate }, [
        from.buffer,
        to.buffer,
      ])
    } catch {
      finish({ key: 'searchError' })
    }
  }
  const preview = async () => {
    if (playing) return stop()
    setError(false)
    setPlaying(true)
    try {
      const ctx = new AudioContext()
      audio.current = ctx
      await ctx.resume()
      if (audio.current !== ctx) return
      const done = () => {
        if (audio.current === ctx) stop()
      }
      if (linked) return fade(ctx, buffers.from, buffers.to, end, start, done)
      const source = ctx.createBufferSource()
      source.buffer = buffers.from
      source.loop = true
      source.loopStart = start
      source.loopEnd = end
      source.connect(ctx.destination)
      source.onended = done
      source.start(0, Math.max(start, end - 2), 4)
    } catch {
      stop()
      setError(true)
    }
  }
  const field = (key) => (
    <TextField
      type="number"
      label={t(linked ? (key === 'end' ? 'fromTime' : 'toTime') : key + 'Time')}
      value={
        offsets[key] ? (key === 'end' ? end : start).toFixed(6) : base[key]
      }
      inputProps={{ step: 0.001, min: 0 }}
      onChange={(e) =>
        change({ ...base, [key]: e.target.value }, { ...offsets, [key]: 0 })
      }
    />
  )
  return (
    <Dialog open fullWidth onClose={close}>
      <DialogTitle>
        {t(linked ? 'alignLink' : 'edit')} · {title}
      </DialogTitle>
      <DialogContent dividers>
        {error && (
          <Typography role="alert" color="error">
            {t('failed')}
          </Typography>
        )}
        {!buffers && !error && <Typography>{t('loading')}</Typography>}
        {buffers && (
          <>
            <Typography>{t(linked ? 'alignHelp' : 'loopHelp')}</Typography>
            <Box
              display="flex"
              flexWrap="wrap"
              justifyContent="space-between"
              mt={2}
            >
              {field(linked ? 'end' : 'start')}
              {field(linked ? 'start' : 'end')}
            </Box>
            {linked && (
              <>
                <Box mt={1}>
                  <Button color="primary" variant="outlined" onClick={suggest}>
                    {t(
                      search?.key === 'finding' ? 'cancelSearch' : 'findOffset',
                    )}
                  </Button>
                  {search && (
                    <Typography role="status">
                      {t(search.key, search)}
                    </Typography>
                  )}
                </Box>
                <Box mt={1}>
                  {t('offset')} {delta > 0 ? '+' : ''}
                  {delta} ms
                </Box>
                <label>
                  {t('moveBoth')}
                  <input
                    type="range"
                    style={{ width: '100%' }}
                    min={Math.max(0, end - start)}
                    max={Math.max(
                      0,
                      Math.min(
                        buffers.from.duration,
                        buffers.to.duration - start + end,
                      ),
                    )}
                    step="0.001"
                    value={end}
                    onChange={(e) => {
                      const at = Number(e.target.value)
                      change({ end: at, start: at + (start - end) })
                    }}
                  />
                </label>
              </>
            )}
            <JoinWaveform
              item={{ ...waves, offsets }}
              linked={linked}
              t={t}
              onChange={(shift) => change(base, shift)}
            />
            {!valid && <Typography color="error">{t('invalid')}</Typography>}
            <Button onClick={() => change(original.current)}>
              {t('restore')}
            </Button>
            <Button
              disabled={!valid || search?.key === 'finding'}
              color="primary"
              onClick={preview}
            >
              {t(playing ? 'stop' : linked ? 'previewFade' : 'preview')}
            </Button>
          </>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={close}>{t('close')}</Button>
        <Button
          disabled={!valid || search?.key === 'finding'}
          color="primary"
          variant="contained"
          onClick={() => {
            onApply(linked ? delta : { start, end })
            close()
          }}
        >
          {t('apply')}
        </Button>
      </DialogActions>
    </Dialog>
  )
}

export default function WaveformEditor(props) {
  const [open, setOpen] = useState(false)
  const translate = useTranslate()
  const t = (key, args) => translate('loopSearch.' + key, args)
  return (
    <>
      <Button
        size="small"
        disabled={props.disabled}
        onClick={() => setOpen(true)}
      >
        {t(props.targetId ? 'alignLink' : 'edit')}
        {!!props.offsetMs && ' (' + props.offsetMs + ' ms)'}
      </Button>
      {open && <Editor {...props} t={t} close={() => setOpen(false)} />}
    </>
  )
}
