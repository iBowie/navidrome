import React from 'react'
import { act, render, fireEvent, screen, cleanup } from '@testing-library/react'
import { expect, it, vi, beforeEach, afterEach } from 'vitest'
import WaveformEditor from './WaveformEditor'

vi.mock('react-admin', () => ({ useTranslate: () => (key) => key }))
vi.mock('../subsonic', () => ({ default: { streamUrl: (id) => id } }))
let sources
beforeEach(() => {
  sources = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => ({
      ok: true,
      arrayBuffer: async () => new ArrayBuffer(0),
    })),
  )
  vi.stubGlobal(
    'AudioContext',
    class {
      currentTime = 1
      close = vi.fn()
      resume = vi.fn()
      decodeAudioData = async () => ({
        duration: 100,
        sampleRate: 24000,
        numberOfChannels: 1,
        getChannelData: () => new Float32Array(2),
      })
      createGain = () => ({
        connect: vi.fn(),
        gain: { setValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn() },
      })
      createBufferSource = () => {
        const source = { start: vi.fn(), connect: vi.fn() }
        sources.push(source)
        return source
      }
    },
  )
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

it('previews a manual region starting at zero and applies only after confirmation', async () => {
  const apply = vi.fn()
  render(
    <WaveformEditor
      sourceId="a"
      loop={{ start: 0, end: 10 }}
      onApply={apply}
    />,
  )
  fireEvent.click(screen.getByText('loopSearch.edit'))
  fireEvent.click(await screen.findByLabelText('loopSearch.later'))
  fireEvent.click(screen.getByText('loopSearch.preview'))
  await vi.waitFor(() => expect(sources).toHaveLength(1))
  expect(sources[0].loopStart).toBe(1 / 24000)
  expect(sources[0].loopEnd).toBe(10)
  expect(apply).not.toHaveBeenCalled()
  fireEvent.click(screen.getByText('loopSearch.apply'))
  expect(apply).toHaveBeenCalledWith({ start: 1 / 24000, end: 10 })
})

it('preserves the signed alignment when moving both songs and schedules a synchronized fade', async () => {
  const apply = vi.fn()
  render(
    <WaveformEditor
      sourceId="a"
      targetId="b"
      offsetMs={-500}
      onApply={apply}
    />,
  )
  fireEvent.click(screen.getByText(/loopSearch.alignLink/))
  const inputs = await screen.findAllByRole('spinbutton')
  expect(inputs[0].value).toBe('30.5')
  expect(inputs[1].value).toBe('30')
  fireEvent.change(inputs[1], { target: { value: '29.25' } })
  fireEvent.change(screen.getByRole('slider'), { target: { value: '60' } })
  fireEvent.click(screen.getByText('loopSearch.previewFade'))
  await vi.waitFor(() => expect(sources).toHaveLength(2))
  expect(sources[0].start).toHaveBeenCalledWith(1.03, 58, 4)
  expect(sources[1].start).toHaveBeenCalledWith(1.03, 56.75, 4)
  fireEvent.click(screen.getByText('loopSearch.apply'))
  expect(apply).toHaveBeenCalledWith(-1250)
})

it('stages the suggested offset for manual refinement without saving', async () => {
  let task
  vi.stubGlobal(
    'Worker',
    class {
      constructor() {
        task = this
      }
      postMessage = vi.fn()
      terminate = vi.fn()
    },
  )
  const apply = vi.fn()
  render(
    <WaveformEditor sourceId="a" targetId="b" offsetMs={50} onApply={apply} />,
  )
  fireEvent.click(screen.getByText(/loopSearch.alignLink/))
  fireEvent.click(await screen.findByText('loopSearch.findOffset'))
  expect(task.postMessage).toHaveBeenCalledOnce()
  await act(async () =>
    task.onmessage({ data: { start: 10.25, end: 10, votes: 8, total: 9 } }),
  )
  expect(screen.getByText('loopSearch.found')).toBeTruthy()
  expect(apply).not.toHaveBeenCalled()
  fireEvent.click(screen.getByLabelText('loopSearch.later'))
  fireEvent.click(screen.getByText('loopSearch.apply'))
  expect(apply).toHaveBeenCalledWith(250.042)
})
