const windowAt = (samples, offset, size) => {
  const out = new Float32Array(size)
  for (let i = 0; i < size; i++)
    out[i] = samples[Math.min(offset + i, samples.length - 1)] || 0
  return out
}

const rms = (samples) =>
  Math.sqrt(samples.reduce((sum, x) => sum + x * x, 0) / samples.length)

const spectrum = (samples) => {
  const out = []
  for (let bin = 1; bin <= 64; bin++) {
    let real = 0
    let imaginary = 0
    for (let i = 0; i < samples.length; i++) {
      const angle = (2 * Math.PI * bin * i) / samples.length
      real += samples[i] * Math.cos(angle)
      imaginary -= samples[i] * Math.sin(angle)
    }
    out.push(Math.hypot(real, imaginary))
  }
  return out
}

const cosine = (a, b) => {
  const dot = a.reduce((sum, x, i) => sum + x * b[i], 0)
  return dot / (rms(a) * rms(b) * a.length || 1)
}

export const rateLoop = (buffer, start, end) => {
  const samples = buffer.getChannelData(0)
  const rate = buffer.sampleRate
  const size = 2048
  const first = windowAt(
    samples,
    Math.max(0, Math.floor(start * rate) - size),
    size,
  )
  const last = windowAt(
    samples,
    Math.max(0, Math.floor(end * rate) - size),
    size,
  )
  const waveform = Math.max(0, cosine(first, last))
  const volume =
    Math.min(rms(first), rms(last)) / (Math.max(rms(first), rms(last)) || 1)
  const frequencies = Math.max(0, cosine(spectrum(first), spectrum(last)))
  return (
    Math.round((waveform * 0.5 + volume * 0.2 + frequencies * 0.3) * 1000) / 10
  )
}

export const measureLoop = async (song, start, end) => {
  const { default: subsonic } = await import('../subsonic')
  const response = await fetch(subsonic.streamUrl(song.id))
  if (!response.ok) throw new Error(`stream: HTTP ${response.status}`)
  const bytes = await response.arrayBuffer()
  const context = new AudioContext()
  try {
    const buffer = await context.decodeAudioData(bytes)
    return rateLoop(buffer, start, end)
  } finally {
    await context.close()
  }
}
