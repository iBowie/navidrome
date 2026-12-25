// Compare the same set of passages at each delay. Normalizing each passage
// lets quieter sections vote even when the two masters have different gains.
function correlation(a, b, x, y, stride, count) {
  let ab = 0,
    aa = 0,
    bb = 0
  for (let i = 0; i < count; i++, x += stride, y += stride) {
    const u = a[x],
      v = b[y]
    ab += u * v
    aa += u * u
    bb += v * v
  }
  return Math.min(aa, bb) < count * 1e-8 ? 0 : ab / Math.sqrt(aa * bb)
}

function reduce(samples, step) {
  const out = new Float32Array(Math.floor(samples.length / step))
  for (let i = 0; i < out.length; i++) {
    let sum = 0
    for (let j = 0; j < step; j++) sum += samples[i * step + j]
    out[i] = sum / step
  }
  return out
}

export function findOffset(a, b, rate) {
  const step = Math.round(rate / 500)
  const left = reduce(a, step),
    right = reduce(b, step)
  const width = 512
  if (Math.min(left.length, right.length) < width * 3) return null
  const probes = Array.from({ length: 9 }, (_, i) =>
    Math.round(((left.length - width) * (i + 0.5)) / 9),
  )
  const scores = new Float32Array(left.length + right.length)
  // Index delays relative to the start of the first recording, including negative delays.
  for (const x of probes) {
    for (let y = 0; y <= right.length - width; y++) {
      scores[left.length + y - x] += correlation(
        left,
        right,
        x,
        y,
        4,
        width / 4,
      )
    }
  }
  const candidates = []
  for (let n = 0; n < 6; n++) {
    let best = 0
    for (let i = 1; i < scores.length; i++)
      if (scores[i] > scores[best]) best = i
    if (scores[best] < 1.1) break
    const coarse = (best - left.length) * step
    scores.fill(0, Math.max(0, best - 3), best + 4)
    let winner = { score: 0 }
    // Check the strongest coarse matches at the original decoded sample rate.
    const stride = Math.floor(((width - 4) * step) / 1024)
    for (let delay = coarse - step; delay <= coarse + step; delay++) {
      let total = 0,
        votes = 0,
        strongest = 0,
        anchor = 0
      for (const x of probes) {
        const index = (x + 2) * step
        const target = index + delay
        if (target < 0 || target + 1024 * stride > b.length) continue
        const score = correlation(a, b, index, target, stride, 1024)
        total += score
        if (score >= 0.35) votes++
        if (score > strongest) {
          strongest = score
          anchor = (x + width / 2) * step
        }
      }
      if (votes >= 3 && total > winner.score)
        winner = { score: total, delay, anchor, votes }
    }
    if (winner.score > 0) candidates.push(winner)
  }
  candidates.sort((x, y) => y.score - x.score)
  const best = candidates[0]
  if (!best || candidates[1]?.score > best.score * 0.97) return null
  return {
    end: best.anchor / rate,
    start: (best.anchor + best.delay) / rate,
    votes: best.votes,
    total: probes.length,
  }
}
