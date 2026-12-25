import { useCallback, useEffect, useRef, useState } from 'react'
import { fetchSoundscapeBlob } from './api'

export const useAssetPreview = () => {
  const audio = useRef(null)
  const objectUrl = useRef(null)
  const generation = useRef(0)
  const [playing, setPlaying] = useState(null)
  const stop = useCallback(() => {
    generation.current += 1
    audio.current?.pause()
    audio.current = null
    if (objectUrl.current) URL.revokeObjectURL(objectUrl.current)
    objectUrl.current = null
    setPlaying(null)
  }, [])
  useEffect(() => stop, [stop])
  const play = async (id) => {
    stop()
    const current = generation.current
    const blob = await fetchSoundscapeBlob(
      `/api/soundscape-assets/${id}/content`,
    )
    if (current !== generation.current) return
    objectUrl.current = URL.createObjectURL(blob)
    const element = new Audio(objectUrl.current)
    audio.current = element
    element.onended = stop
    setPlaying(id)
    await element.play()
  }
  return { play, stop, playing }
}
