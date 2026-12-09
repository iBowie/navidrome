// Seconds by which two crossfaded songs differ in length before it gets noticeable; null = no problem.
export const lengthMismatch = (sourceDuration, targetDuration, crossfade) => {
  if (!crossfade || !sourceDuration || !targetDuration) return null
  const diff = Math.abs(sourceDuration - targetDuration)
  return diff > 3 ? Math.round(diff) : null
}

// Sanity checks before a link is added; they warn, they don't block.
export const linkWarnings = (links, target) => {
  const warnings = []
  if ((links || []).some((l) => l.b === target.id)) {
    warnings.push(`"${target.title}" is already linked to this song`)
  }
  return warnings
}
