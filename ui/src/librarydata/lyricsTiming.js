const stamp = (ms) =>
  '[' +
  String(Math.floor(ms / 60000)).padStart(2, '0') +
  ':' +
  String(Math.floor(ms / 1000) % 60).padStart(2, '0') +
  '.' +
  String(ms % 1000).padStart(3, '0') +
  ']'

export function originalRows(tracks) {
  const main = tracks.filter(
    (t) => (!t.kind || t.kind === 'main') && t.line?.length,
  )
  const track = main.find((t) => t.synced) || main[0]
  if (!track) return []
  return track.line.map((line) => ({
    time:
      track.synced && line.start != null
        ? stamp(Math.max(0, line.start - (track.offset || 0)))
        : '',
    text: line.value || '',
  }))
}

export function pairedRows(original, value) {
  const lines = value.replace(/\r\n?/g, '\n').split('\n')
  if (lines.at(-1) === '') lines.pop()
  const sung = original.filter((row) => row.text.trim())
  const rows = lines.length === sung.length ? sung : original
  return {
    rows,
    lines,
    canTime:
      lines.length > 0 &&
      rows.length === lines.length &&
      rows.every((row) => row.time) &&
      !lines.some((line) => /^\s*\[/.test(line)),
  }
}

export function referenceRows(hit) {
  const timed = []
  for (const line of (hit.syncedLyrics || '').split(/\r?\n/)) {
    const tags = [...line.matchAll(/\[(\d+):(\d{2})(?:[.:](\d{1,3}))?\]/g)]
    if (!tags.length) continue
    const text = line.slice(tags.at(-1).index + tags.at(-1)[0].length).trim()
    for (const [, minutes, seconds, fraction = ''] of tags) {
      const start =
        Number(minutes) * 60000 +
        Number(seconds) * 1000 +
        Number(fraction.padEnd(3, '0'))
      timed.push({ start, value: text })
    }
  }
  if (timed.some((row) => row.value)) {
    const offset = Number(
      hit.syncedLyrics.match(/\[offset:\s*([+-]?\d+)\]/i)?.[1] || 0,
    )
    return originalRows([
      { synced: true, offset, line: timed.sort((a, b) => a.start - b.start) },
    ])
  }
  const plain = hit.plainLyrics?.trim()
  return plain ? plain.split(/\r?\n/).map((text) => ({ text, time: '' })) : []
}
