import { useMemo } from 'react'
import { useDirectDataProvider } from '../dataProvider'
import { baseUrl } from '../utils'

const queryString = ({ q = '', tag = '', offset = 0, limit = 100 } = {}) => {
  const query = new URLSearchParams({ offset, limit })
  if (q) query.set('q', q)
  if (tag) query.set('tag', tag)
  return `?${query}`
}

const jsonOptions = (method, value) => ({
  method,
  body: JSON.stringify(value),
})

export const useSoundscapeApi = () => {
  const dataProvider = useDirectDataProvider()
  return useMemo(() => {
    const request = dataProvider.soundscapeRequest
    return {
      listScenes: (query) => request(`/api/soundscapes${queryString(query)}`),
      getScene: (id) => request(`/api/soundscapes/${id}`),
      createScene: (scene) =>
        request('/api/soundscapes', jsonOptions('POST', scene)),
      updateScene: (scene, baseRevision) =>
        request(
          `/api/soundscapes/${scene.id}`,
          jsonOptions('PUT', { scene, baseRevision }),
        ),
      deleteScene: (id) =>
        request(`/api/soundscapes/${id}`, { method: 'DELETE' }),
      duplicateScene: (id) =>
        request(`/api/soundscapes/${id}/duplicate`, { method: 'POST' }),
      previewScene: (scene) =>
        request('/api/soundscapes/preview', jsonOptions('POST', scene)),
      listAssets: (query) =>
        request(`/api/soundscape-assets${queryString(query)}`),
      updateAsset: (asset) =>
        request(
          `/api/soundscape-assets/${asset.id}`,
          jsonOptions('PUT', asset),
        ),
      deleteAsset: (id) =>
        request(`/api/soundscape-assets/${id}`, { method: 'DELETE' }),
      assetUsage: (id) => request(`/api/soundscape-assets/${id}/usage`),
      replaceAsset: (asset, file, confirmImpact) =>
        request(
          `/api/soundscape-assets/${asset.id}/content?filename=${encodeURIComponent(
            file.name,
          )}&confirmImpact=${confirmImpact}`,
          { method: 'PUT', body: file },
        ),
      uploadAsset: (file, metadata = {}, optimize = false) => {
        const body = new FormData()
        body.append('file', file)
        body.append('metadata', JSON.stringify(metadata))
        return request(`/api/soundscape-assets?optimize=${optimize}`, {
          method: 'POST',
          body,
        })
      },
      listPools: (query) =>
        request(`/api/soundscape-pools${queryString(query)}`),
      createPool: (pool) =>
        request('/api/soundscape-pools', jsonOptions('POST', pool)),
      updatePool: (pool) =>
        request(`/api/soundscape-pools/${pool.id}`, jsonOptions('PUT', pool)),
      deletePool: (id) =>
        request(`/api/soundscape-pools/${id}`, { method: 'DELETE' }),
      poolUsage: (id) => request(`/api/soundscape-pools/${id}/usage`),
      setCover: (id, file) =>
        request(`/api/soundscape-covers/${id}`, {
          method: 'PUT',
          headers: new Headers({ 'Content-Type': 'image/webp' }),
          body: file,
        }),
      deleteCover: (id) =>
        request(`/api/soundscape-covers/${id}`, { method: 'DELETE' }),
      getJob: (id) => request(`/api/soundscape-jobs/${id}`),
      relinkImport: (id, relinks) =>
        request(`/api/soundscape-import/${id}/relink`, {
          method: 'POST',
          body: JSON.stringify({ relinks }),
        }),
      commitImport: (id) =>
        request(`/api/soundscape-import/${id}/commit`, { method: 'POST' }),
    }
  }, [dataProvider])
}

export const importArchive = async (file, optimize) => {
  const response = await fetch(
    baseUrl(`/api/soundscapes/import?optimize=${optimize}`),
    {
      method: 'POST',
      headers: authHeaders(),
      body: file,
    },
  )
  if (!response.ok) throw new Error(await response.text())
  return response.json()
}

export const authHeaders = () => {
  const headers = new Headers({ Accept: 'application/json' })
  const token = localStorage.getItem('token')
  if (token) headers.set('X-ND-Authorization', `Bearer ${token}`)
  return headers
}

export const fetchSoundscapeBlob = async (url) => {
  const response = await fetch(baseUrl(url), { headers: authHeaders() })
  if (!response.ok) throw new Error(await response.text())
  return response.blob()
}

export const exportSoundscape = async (scene) => {
  const blob = await fetchSoundscapeBlob(`/api/soundscapes/${scene.id}/export`)
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = `${scene.name}.bowscape`
  anchor.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export const uploadCover = async (id, file) => {
  const response = await fetch(baseUrl(`/api/soundscape-covers/${id}`), {
    method: 'PUT',
    headers: authHeaders(),
    body: file,
  })
  if (!response.ok) throw new Error(await response.text())
  return response.json()
}
