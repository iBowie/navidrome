import { useCallback, useEffect, useState } from 'react'
import { useSoundscapeApi } from './api'

export const useSoundscapeCatalog = () => {
  const api = useSoundscapeApi()
  const [catalog, setCatalog] = useState({ assets: [], pools: [] })
  const refresh = useCallback(async () => {
    const [assets, pools] = await Promise.all([
      api.listAssets({ limit: 100 }),
      api.listPools({ limit: 100 }),
    ])
    setCatalog({ assets: assets.items, pools: pools.items })
  }, [api])
  useEffect(() => {
    refresh().catch(() => {})
  }, [refresh])
  return [catalog, refresh]
}
