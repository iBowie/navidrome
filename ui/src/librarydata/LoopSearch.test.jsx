import React from 'react'
import { render, fireEvent, screen, cleanup } from '@testing-library/react'
import { expect, it, vi, afterEach } from 'vitest'
import LoopSearch from './LoopSearch'
import httpClient from '../dataProvider/httpClient'

vi.mock('react-admin', () => ({ useTranslate: () => (key) => key }))
vi.mock('../dataProvider/httpClient', () => ({ default: vi.fn() }))
vi.mock('../subsonic', () => ({ default: { streamUrl: () => '/stream' } }))
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

it('searches on demand and adds only the chosen boundaries to the draft', async () => {
  const onAdd = vi.fn()
  httpClient.mockResolvedValue({
    json: [
      {
        start: 1,
        end: 11,
        similarity: 0.96,
        matched: 9,
        startWave: [
          [0, 1],
          [0, 2],
        ],
        endWave: [
          [0, 2],
          [0, 2],
        ],
      },
    ],
  })
  render(<LoopSearch song={{ id: 'a', title: 'A' }} loops={[]} onAdd={onAdd} />)
  expect(httpClient).not.toHaveBeenCalled()
  fireEvent.click(screen.getByText('loopSearch.find'))
  const add = await screen.findByText('loopSearch.add')
  expect(onAdd).not.toHaveBeenCalled()
  const traces = screen.getByRole('img').querySelectorAll('polyline')
  expect(traces).toHaveLength(4)
  expect(traces[0].getAttribute('points')).toBe('0,36.00 1,5.00')
  expect(traces[1].getAttribute('points')).toBe('0,36.00 1,20.50')
  fireEvent.click(add)
  expect(onAdd).toHaveBeenCalledWith({
    name: 'loopSearch.name',
    start: 1,
    end: 11,
  })
  expect(httpClient).toHaveBeenCalledTimes(1)
  expect(httpClient).toHaveBeenCalledWith(
    '/api/librarydata/loops/search?id=a',
    expect.objectContaining({ method: 'POST' }),
  )
})

it('previews and adds the same zoomed drag and sample nudge, with reset', async () => {
  const onAdd = vi.fn()
  const wave = [Array(2881).fill(0), Array(2881).fill(0)]
  wave[0][1442] = 100
  httpClient.mockResolvedValue({
    json: [
      {
        start: 1,
        end: 11,
        startWave: wave,
        endWave: wave,
        similarity: 1,
        matched: 10,
      },
    ],
  })
  const source = { start: vi.fn(), connect: vi.fn() }
  const close = vi.fn()
  vi.stubGlobal(
    'AudioContext',
    class {
      resume = vi.fn()
      close = close
      decodeAudioData = async () => ({ duration: 20 })
      createBufferSource = () => source
    },
  )
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => ({
      ok: true,
      arrayBuffer: async () => new ArrayBuffer(0),
    })),
  )
  vi.stubGlobal('PointerEvent', MouseEvent)
  render(<LoopSearch song={{ id: 'a' }} loops={[]} onAdd={onAdd} />)
  fireEvent.click(screen.getByText('loopSearch.find'))
  const graph = await screen.findByRole('img')
  graph.getBoundingClientRect = () => ({ width: 520 })
  graph.setPointerCapture = vi.fn()
  fireEvent.click(screen.getByLabelText('loopSearch.zoomIn'))
  fireEvent.pointerDown(graph, { button: 0, clientX: 240 })
  fireEvent.pointerMove(graph, { clientX: 236 })
  fireEvent.pointerUp(graph)
  expect(
    graph.querySelectorAll('polyline')[1].getAttribute('points'),
  ).toContain(' 240,5.00 ')
  fireEvent.click(screen.getByText(/loopSearch.endWave/))
  fireEvent.click(screen.getByLabelText('loopSearch.earlier'))
  const start = 1 + 2 / 24000
  const end = 11 - 1 / 24000
  fireEvent.click(screen.getByText('loopSearch.preview'))
  await vi.waitFor(() =>
    expect(source.start).toHaveBeenCalledWith(0, end - 2, 4),
  )
  expect(source.loopStart).toBe(start)
  expect(source.loopEnd).toBe(end)
  fireEvent.click(screen.getByText('loopSearch.add'))
  expect(onAdd).toHaveBeenCalledWith(expect.objectContaining({ start, end }))
  fireEvent.click(screen.getByText('loopSearch.reset'))
  expect(close).toHaveBeenCalled()
  fireEvent.click(screen.getByText('loopSearch.preview'))
  await vi.waitFor(() => expect(source.start).toHaveBeenCalledWith(0, 9, 4))
  expect(source.loopStart).toBe(1)
  expect(source.loopEnd).toBe(11)
  expect(fetch).toHaveBeenCalledTimes(1)
})

it('labels quiet joins without showing a repeat score', async () => {
  const onAdd = vi.fn()
  httpClient.mockResolvedValue({
    json: [{ kind: 'quiet', start: 27.5, end: 165 }],
  })
  render(<LoopSearch song={{ id: 'a' }} loops={[]} onAdd={onAdd} />)
  fireEvent.click(screen.getByText('loopSearch.find'))
  expect(await screen.findByText('loopSearch.quiet')).toBeTruthy()
  expect(screen.queryByText('loopSearch.match')).toBeNull()
  expect(onAdd).not.toHaveBeenCalled()
  fireEvent.click(screen.getByText('loopSearch.add'))
  expect(onAdd).toHaveBeenCalledWith({
    name: 'loopSearch.name',
    start: 27.5,
    end: 165,
  })
})

it.each([
  [false, 'musical'],
  [true, 'cadence'],
])(
  'labels inferred musical loops without a waveform score (projected %s)',
  async (projected, label) => {
    const onAdd = vi.fn()
    httpClient.mockResolvedValue({
      json: [
        {
          kind: 'musical',
          projected,
          start: 27.5475,
          end: 95.3895,
          beats: 104,
          bpm: 92,
        },
      ],
    })
    render(<LoopSearch song={{ id: 'a' }} loops={[]} onAdd={onAdd} />)
    fireEvent.click(screen.getByText('loopSearch.find'))
    expect(await screen.findByText('loopSearch.' + label)).toBeTruthy()
    expect(screen.queryByText('loopSearch.match')).toBeNull()
    expect(onAdd).not.toHaveBeenCalled()
    fireEvent.click(screen.getByText('loopSearch.add'))
    expect(onAdd).toHaveBeenCalledWith({
      name: 'loopSearch.name',
      start: 27.5475,
      end: 95.3895,
    })
  },
)
