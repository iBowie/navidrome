import React, { useRef, useState } from 'react'
import { Button, Box } from '@material-ui/core'

export const rate = 24000
const limit = rate / 20
const clamp = (value) => Math.max(-limit, Math.min(limit, value))

export function JoinWaveform({ item, onChange, t, linked = false }) {
  const { startWave, endWave, offsets } = item
  const [selected, select] = useState('start')
  const [zoom, setZoom] = useState(1)
  const drag = useRef(null)
  const radius = 240 / zoom
  const offset = offsets[selected]
  const move = (value) => onChange({ ...offsets, [selected]: clamp(value) })
  const windowFor = (wave, shift) =>
    wave.map((samples) => {
      const center = Math.floor(samples.length / 2) + shift
      return samples.slice(center - radius, center + radius + 1)
    })
  const starts = windowFor(startWave, offsets.start)
  const ends = windowFor(endWave, offsets.end)
  const peak = Math.max(1, ...[...starts, ...ends].flat().map(Math.abs))
  const points = (samples, y) =>
    samples
      .map((value, i) => i * zoom + ',' + (y - (31 * value) / peak).toFixed(2))
      .join(' ')
  const begin = (e) => {
    if (e.button !== 0 || drag.current) return
    e.currentTarget.setPointerCapture(e.pointerId)
    drag.current = {
      id: e.pointerId,
      x: e.clientX,
      offset,
      scale: 520 / (zoom * e.currentTarget.getBoundingClientRect().width),
    }
  }
  const slide = (e) => {
    const origin = drag.current
    if (!origin || origin.id !== e.pointerId) return
    move(origin.offset + Math.round((origin.x - e.clientX) * origin.scale))
  }
  const boundary = (key, color) => (
    <Button
      size="small"
      aria-pressed={selected === key}
      onClick={() => select(key)}
      style={{
        color,
        border: '1px solid ' + (selected === key ? color : 'transparent'),
      }}
    >
      {t(linked ? (key === 'end' ? 'from' : 'to') : key + 'Wave')}{' '}
      {offsets[key] > 0 ? '+' : ''}
      {(offsets[key] / 24).toFixed(3)} ms
    </Button>
  )
  const orange = '#ffb454'
  const blue = '#62d8ff'
  return (
    <Box mt={1} p={1} bgcolor="#111b29" color="#e1e9f2" borderRadius={6}>
      <Box
        display="flex"
        justifyContent="space-between"
        alignItems="center"
        flexWrap="wrap"
        fontSize={12}
      >
        {boundary('end', orange)}
        <span>{t(linked ? 'align' : 'join')}</span>
        {boundary('start', blue)}
      </Box>
      <svg
        viewBox="-20 0 520 163"
        width="100%"
        style={{ touchAction: 'none', cursor: 'grab', userSelect: 'none' }}
        onPointerDown={begin}
        onPointerMove={slide}
        onLostPointerCapture={() => {
          drag.current = null
        }}
        role="img"
        aria-label={t(linked ? 'linkedWaveform' : 'waveform')}
      >
        {starts.map((samples, channel) => {
          const y = 36 + channel * 72
          return (
            <g key={channel}>
              <text x="-16" y={y + 4} fill="currentColor" fontSize="12">
                {channel ? 'R' : 'L'}
              </text>
              <path d={'M0 ' + y + 'h480'} stroke="#405268" />
              <polyline
                points={points(ends[channel], y)}
                fill="none"
                stroke={orange}
                strokeWidth="2.4"
              />
              <polyline
                points={points(samples, y)}
                fill="none"
                stroke={blue}
                strokeWidth="1.3"
              />
            </g>
          )
        })}
        <path d="M240 0v144" stroke="white" strokeDasharray="3 3" />
        <g fill="currentColor" fontSize="12">
          <text y="158">-{10 / zoom} ms</text>
          <text x="240" y="158" textAnchor="middle">
            0
          </text>
          <text x="480" y="158" textAnchor="end">
            +{10 / zoom} ms
          </text>
        </g>
      </svg>
      <Box fontSize={12}>{t('drag')}</Box>
      <Box
        display="flex"
        alignItems="center"
        flexWrap="wrap"
        justifyContent="space-between"
      >
        <Box>
          <Button
            size="small"
            color="inherit"
            aria-label={t('zoomOut')}
            disabled={zoom === 1}
            onClick={() => setZoom(zoom / 2)}
          >
            -
          </Button>
          {zoom}x
          <Button
            size="small"
            color="inherit"
            aria-label={t('zoomIn')}
            disabled={zoom === 16}
            onClick={() => setZoom(zoom * 2)}
          >
            +
          </Button>
        </Box>
        <Box>
          <Button
            size="small"
            color="inherit"
            aria-label={t('earlier')}
            disabled={offset === -limit}
            onClick={() => move(offset - 1)}
          >
            ←
          </Button>
          <Button
            size="small"
            color="inherit"
            aria-label={t('later')}
            disabled={offset === limit}
            onClick={() => move(offset + 1)}
          >
            →
          </Button>
        </Box>
        <Button
          size="small"
          color="inherit"
          onClick={() => onChange({ start: 0, end: 0 })}
        >
          {t('reset')}
        </Button>
      </Box>
    </Box>
  )
}
