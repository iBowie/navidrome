import React, { useCallback, useEffect, useRef, useState } from 'react'
import {
  Button,
  Card,
  CardContent,
  Checkbox,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  IconButton,
  LinearProgress,
  MenuItem,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  TextField,
} from '@material-ui/core'
import DeleteIcon from '@material-ui/icons/Delete'
import EditIcon from '@material-ui/icons/Edit'
import PlayArrowIcon from '@material-ui/icons/PlayArrow'
import StopIcon from '@material-ui/icons/Stop'
import { useSoundscapeApi } from './api'
import { useAssetPreview } from './useAssetPreview'
import { TagsField } from './fields'
import PoolEditor from './PoolEditor'
import { formatBytes, formatDuration } from './model'

const blankPool = (assets) => ({
  name: 'New pool',
  description: '',
  tags: [],
  assets: assets.map((asset) => ({ asset: asset.id, weight: 1 })),
})

const SoundLibrary = ({ catalog, refreshCatalog, onNotice }) => {
  const api = useSoundscapeApi()
  const [tab, setTab] = useState('assets')
  const [search, setSearch] = useState('')
  const [tag, setTag] = useState('')
  const [codec, setCodec] = useState('')
  const [kind, setKind] = useState('')
  const [duration, setDuration] = useState('')
  const [usageFilter, setUsageFilter] = useState('')
  const [page, setPage] = useState({ items: [], total: 0, tagFacets: {} })
  const [poolPage, setPoolPage] = useState({ items: [], total: 0 })
  const [loading, setLoading] = useState(false)
  const [selected, setSelected] = useState([])
  const [editing, setEditing] = useState(null)
  const [pool, setPool] = useState(null)
  const [poolError, setPoolError] = useState(null)
  const [usage, setUsage] = useState(null)
  const [usageByAsset, setUsageByAsset] = useState({})
  const [optimize, setOptimize] = useState(true)
  const [uploadTags, setUploadTags] = useState([])
  const [uploadAuthor, setUploadAuthor] = useState('')
  const [uploadAttribution, setUploadAttribution] = useState('')
  const [uploads, setUploads] = useState([])
  const [bulkTags, setBulkTags] = useState([])
  const [saving, setSaving] = useState(false)
  const preview = useAssetPreview()
  const replaceInput = useRef(null)

  const loadAssets = useCallback(async () => {
    setLoading(true)
    try {
      const result = await api.listAssets({
        q: search,
        tag,
        limit: 100,
      })
      setPage(result)
      const usages = await Promise.all(
        result.items.map(async (asset) => [
          asset.id,
          await api.assetUsage(asset.id),
        ]),
      )
      setUsageByAsset(Object.fromEntries(usages))
    } catch (error) {
      onNotice(error.message, 'error')
    } finally {
      setLoading(false)
    }
  }, [search, tag, onNotice, api])
  const loadPools = useCallback(async () => {
    try {
      setPoolPage(await api.listPools({ q: search, tag, limit: 100 }))
    } catch (error) {
      onNotice(error.message, 'error')
    }
  }, [search, tag, onNotice, api])
  useEffect(() => {
    const timer = setTimeout(() => {
      if (tab === 'assets') loadAssets()
      else loadPools()
    }, 200)
    return () => clearTimeout(timer)
  }, [tab, loadAssets, loadPools])

  const waitForJob = async (id) => {
    for (;;) {
      const job = await api.getJob(id)
      if (job.state === 'complete') return job
      if (job.state === 'failed') throw new Error(job.message)
      await new Promise((resolve) => setTimeout(resolve, 500))
    }
  }

  const uploadFiles = async (files) => {
    for (const file of files) {
      setUploads((current) => [
        ...current,
        { name: file.name, state: 'Uploading' },
      ])
      try {
        const response = await api.uploadAsset(
          file,
          {
            tags: uploadTags,
            author: uploadAuthor,
            attribution: uploadAttribution,
          },
          optimize,
        )
        if (response.job) await waitForJob(response.job.id)
        setUploads((current) =>
          current.map((item) =>
            item.name === file.name
              ? {
                  ...item,
                  state: response.duplicate
                    ? 'Duplicate — reused existing asset'
                    : 'Ready',
                }
              : item,
          ),
        )
      } catch (error) {
        setUploads((current) =>
          current.map((item) =>
            item.name === file.name ? { ...item, state: error.message } : item,
          ),
        )
      }
    }
    await loadAssets()
    await refreshCatalog()
  }

  const deleteAsset = async (asset) => {
    try {
      await api.deleteAsset(asset.id)
      setEditing(null)
      await loadAssets()
      await refreshCatalog()
    } catch (error) {
      let detail = error
      try {
        detail = JSON.parse(error.message)
      } catch {
        detail = error
      }
      setUsage(detail.usedBy || error.message)
    }
  }

  const deletePool = async (item) => {
    try {
      await api.deletePool(item.id)
      setPool(null)
      await loadPools()
      await refreshCatalog()
    } catch (error) {
      let detail = error
      try {
        detail = JSON.parse(error.message)
      } catch {
        detail = error
      }
      setUsage(detail.usedBy || error.message)
    }
  }

  const saveAsset = async () => {
    setSaving(true)
    try {
      await api.updateAsset(editing)
      setEditing(null)
      await loadAssets()
      await refreshCatalog()
      onNotice('Asset metadata saved')
    } catch (error) {
      onNotice(error.message, 'error')
    } finally {
      setSaving(false)
    }
  }

  const savePool = async () => {
    setSaving(true)
    setPoolError(null)
    try {
      const saved = pool.id
        ? await api.updatePool(pool)
        : await api.createPool(pool)
      setPool(saved)
      await loadPools()
      await refreshCatalog()
      onNotice('Pool saved')
    } catch (error) {
      setPoolError(error.message)
      onNotice(error.message, 'error')
    } finally {
      setSaving(false)
    }
  }

  const applyBulkTags = async () => {
    for (const asset of page.items.filter((item) =>
      selected.includes(item.id),
    )) {
      await api.updateAsset({
        ...asset,
        tags: [...new Set([...(asset.tags || []), ...bulkTags])],
      })
    }
    setSelected([])
    await loadAssets()
    await refreshCatalog()
  }

  const replaceBytes = async (file) => {
    if (!file || !editing) return
    const impact = await api.assetUsage(editing.id)
    const affected = [
      ...(impact.usedBy.pools || []),
      ...(impact.usedBy.scenes || []),
    ]
    if (
      affected.length &&
      !window.confirm(
        `Replace bytes used by ${affected.map((item) => item.name).join(', ')}?`,
      )
    )
      return
    try {
      const saved = await api.replaceAsset(editing, file, affected.length > 0)
      setEditing(saved)
      await loadAssets()
      onNotice('Asset bytes replaced')
    } catch (error) {
      onNotice(error.message, 'error')
    }
  }

  const visibleAssets = page.items.filter((asset) => {
    if (codec && asset.codec !== codec) return false
    if (kind && !asset.tags?.includes(`kind:${kind}`)) return false
    if (duration === 'short' && asset.durationMs >= 60000) return false
    if (
      duration === 'medium' &&
      (asset.durationMs < 60000 || asset.durationMs > 600000)
    )
      return false
    if (duration === 'long' && asset.durationMs <= 600000) return false
    const used = usageByAsset[asset.id]?.usedBy
    if (
      usageFilter === 'used' &&
      used &&
      !used.pools?.length &&
      !used.scenes?.length
    )
      return false
    if (
      usageFilter === 'unused' &&
      used &&
      (used.pools?.length || used.scenes?.length)
    )
      return false
    return true
  })
  const selectedAssets = page.items.filter((asset) =>
    selected.includes(asset.id),
  )
  const tagSuggestions = [
    ...Object.keys(page.tagFacets || {}),
    ...catalog.assets.flatMap((asset) => asset.tags || []),
  ]

  return (
    <div>
      <TextField
        select
        label="Library section"
        value={tab}
        onChange={(event) => setTab(event.target.value)}
      >
        <MenuItem value="assets">Sound assets</MenuItem>
        <MenuItem value="pools">Variant pools</MenuItem>
      </TextField>
      <Card style={{ marginTop: 16 }}>
        <CardContent>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12 }}>
            <TextField
              label="Search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
            {tab === 'assets' && (
              <>
                <TextField
                  select
                  label="Codec"
                  value={codec}
                  onChange={(event) => setCodec(event.target.value)}
                >
                  <MenuItem value="">Any codec</MenuItem>
                  {[...new Set(page.items.map((asset) => asset.codec))].map(
                    (value) => (
                      <MenuItem key={value} value={value}>
                        {value}
                      </MenuItem>
                    ),
                  )}
                </TextField>
                <TextField
                  select
                  label="Kind tag"
                  value={kind}
                  onChange={(event) => setKind(event.target.value)}
                >
                  <MenuItem value="">Any kind</MenuItem>
                  {[
                    'ambient',
                    'oneShot',
                    'music',
                    'bird',
                    'rain',
                    'thunder',
                  ].map((value) => (
                    <MenuItem key={value} value={value}>
                      {value}
                    </MenuItem>
                  ))}
                </TextField>
                <TextField
                  select
                  label="Duration"
                  value={duration}
                  onChange={(event) => setDuration(event.target.value)}
                >
                  <MenuItem value="">Any duration</MenuItem>
                  <MenuItem value="short">Under 1 minute</MenuItem>
                  <MenuItem value="medium">1–10 minutes</MenuItem>
                  <MenuItem value="long">Over 10 minutes</MenuItem>
                </TextField>
                <TextField
                  select
                  label="Usage"
                  value={usageFilter}
                  onChange={(event) => setUsageFilter(event.target.value)}
                >
                  <MenuItem value="">Any usage</MenuItem>
                  <MenuItem value="used">Used</MenuItem>
                  <MenuItem value="unused">Unused</MenuItem>
                </TextField>
              </>
            )}
          </div>
          <div
            style={{ display: 'flex', flexWrap: 'wrap', gap: 4, marginTop: 8 }}
          >
            {Object.entries(page.tagFacets || {}).map(([name, count]) => (
              <Chip
                key={name}
                label={`${name} (${count})`}
                color={tag === name ? 'primary' : 'default'}
                onClick={() => setTag(tag === name ? '' : name)}
              />
            ))}
          </div>
        </CardContent>
      </Card>
      {loading && <LinearProgress />}
      {tab === 'assets' ? (
        <>
          <Card style={{ marginTop: 16 }}>
            <CardContent>
              <h3>Upload audio</h3>
              <input
                type="file"
                multiple
                accept=".flac,.mp3,.ogg,.oga,.opus,.wav,.wave,audio/*"
                onChange={(event) => uploadFiles([...event.target.files])}
              />
              <FormControlLabel
                control={
                  <Checkbox
                    checked={optimize}
                    onChange={(event) => setOptimize(event.target.checked)}
                  />
                }
                label="Optimize PCM audio to 48 kHz Ogg Opus (128 kbps)"
              />
              <TagsField
                suggestions={tagSuggestions}
                value={uploadTags}
                onChange={setUploadTags}
                label="Tags for uploaded files"
              />
              <TextField
                label="Author"
                value={uploadAuthor}
                onChange={(event) => setUploadAuthor(event.target.value)}
              />
              <TextField
                label="Attribution"
                value={uploadAttribution}
                onChange={(event) => setUploadAttribution(event.target.value)}
              />
              {uploads.map((upload, index) => (
                <div key={`${upload.name}-${index}`}>
                  {upload.name}: {upload.state}
                </div>
              ))}
            </CardContent>
          </Card>
          {selected.length > 0 && (
            <Card style={{ marginTop: 16 }}>
              <CardContent>
                <strong>{selected.length} selected</strong>
                <TagsField
                  suggestions={tagSuggestions}
                  value={bulkTags}
                  onChange={setBulkTags}
                  label="Tags to add"
                />
                <Button onClick={applyBulkTags}>Apply bulk tags</Button>
                <Button onClick={() => setPool(blankPool(selectedAssets))}>
                  Create pool from selection
                </Button>
              </CardContent>
            </Card>
          )}
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell />
                <TableCell>Name</TableCell>
                <TableCell>Technical</TableCell>
                <TableCell>Tags</TableCell>
                <TableCell>Actions</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {visibleAssets.map((asset) => (
                <TableRow key={asset.id}>
                  <TableCell>
                    <Checkbox
                      checked={selected.includes(asset.id)}
                      onChange={(event) =>
                        setSelected(
                          event.target.checked
                            ? [...selected, asset.id]
                            : selected.filter((id) => id !== asset.id),
                        )
                      }
                    />
                  </TableCell>
                  <TableCell>
                    {asset.name}
                    <br />
                    <small>{asset.author}</small>
                  </TableCell>
                  <TableCell>
                    {asset.codec} · {formatDuration(asset.durationMs)} ·{' '}
                    {formatBytes(asset.bytes)}
                    <br />
                    {asset.sampleRate} Hz · {asset.channels} channels
                  </TableCell>
                  <TableCell>{asset.tags?.join(', ')}</TableCell>
                  <TableCell>
                    <IconButton
                      aria-label={`Preview ${asset.name}`}
                      onClick={() =>
                        preview.playing === asset.id
                          ? preview.stop()
                          : preview.play(asset.id)
                      }
                    >
                      {preview.playing === asset.id ? (
                        <StopIcon />
                      ) : (
                        <PlayArrowIcon />
                      )}
                    </IconButton>
                    <IconButton
                      aria-label={`Edit ${asset.name}`}
                      onClick={() => setEditing({ ...asset })}
                    >
                      <EditIcon />
                    </IconButton>
                    <IconButton
                      aria-label={`Delete ${asset.name}`}
                      onClick={() => deleteAsset(asset)}
                    >
                      <DeleteIcon />
                    </IconButton>
                    <Button
                      onClick={async () =>
                        setUsage((await api.assetUsage(asset.id)).usedBy)
                      }
                    >
                      Used by
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </>
      ) : (
        <>
          <Button
            variant="contained"
            color="primary"
            onClick={() => setPool(blankPool([]))}
          >
            New pool
          </Button>
          <Table>
            <TableHead>
              <TableRow>
                <TableCell>Name</TableCell>
                <TableCell>Variants</TableCell>
                <TableCell>Tags</TableCell>
                <TableCell />
              </TableRow>
            </TableHead>
            <TableBody>
              {poolPage.items.map((item) => (
                <TableRow key={item.id}>
                  <TableCell>{item.name}</TableCell>
                  <TableCell>{item.assets.length}</TableCell>
                  <TableCell>{item.tags?.join(', ')}</TableCell>
                  <TableCell>
                    <Button onClick={() => setPool({ ...item })}>Edit</Button>
                    <Button onClick={() => deletePool(item)}>Delete</Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </>
      )}
      <Dialog
        open={!!editing}
        onClose={() => setEditing(null)}
        fullWidth
        maxWidth="md"
      >
        <DialogTitle>Edit sound asset</DialogTitle>
        {editing && (
          <DialogContent>
            {[
              'name',
              'description',
              'author',
              'source',
              'license',
              'attribution',
            ].map((field) => (
              <TextField
                key={field}
                fullWidth
                label={field[0].toUpperCase() + field.slice(1)}
                value={editing[field] || ''}
                onChange={(event) =>
                  setEditing({ ...editing, [field]: event.target.value })
                }
              />
            ))}
            <TagsField
              suggestions={tagSuggestions}
              value={editing.tags}
              onChange={(tags) => setEditing({ ...editing, tags })}
            />
            <p>
              {editing.codec} · {editing.sampleRate} Hz · {editing.channels}{' '}
              channels · {formatDuration(editing.durationMs)} ·{' '}
              {formatBytes(editing.bytes)}
            </p>
            <p>
              <small>SHA-256: {editing.sha256}</small>
            </p>
            <input
              ref={replaceInput}
              type="file"
              accept="audio/*"
              hidden
              onChange={(event) => replaceBytes(event.target.files[0])}
            />
            <Button onClick={() => replaceInput.current.click()}>
              Replace audio bytes…
            </Button>
            <Button
              onClick={async () =>
                setUsage((await api.assetUsage(editing.id)).usedBy)
              }
            >
              Show usage
            </Button>
          </DialogContent>
        )}
        <DialogActions>
          <Button onClick={() => setEditing(null)}>Cancel</Button>
          <Button color="primary" disabled={saving} onClick={saveAsset}>
            Save
          </Button>
        </DialogActions>
      </Dialog>
      <Dialog
        open={!!pool}
        onClose={() => {
          setPool(null)
          setPoolError(null)
        }}
        fullWidth
        maxWidth="lg"
      >
        <DialogContent>
          <PoolEditor
            pool={pool}
            assets={catalog.assets}
            onChange={setPool}
            onSave={savePool}
            onPreview={preview.play}
            saving={saving}
            error={poolError}
          />
        </DialogContent>
      </Dialog>
      <Dialog open={!!usage} onClose={() => setUsage(null)}>
        <DialogTitle>Usage impact</DialogTitle>
        <DialogContent>
          {typeof usage === 'string' ? (
            usage
          ) : (
            <>
              {usage?.pools?.length > 0 && (
                <p>Pools: {usage.pools.map((item) => item.name).join(', ')}</p>
              )}
              {usage?.scenes?.length > 0 && (
                <p>
                  Scenes: {usage.scenes.map((item) => item.name).join(', ')}
                </p>
              )}
              {!usage?.pools?.length && !usage?.scenes?.length && (
                <p>Not used by any pool or scene.</p>
              )}
            </>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setUsage(null)}>Close</Button>
        </DialogActions>
      </Dialog>
    </div>
  )
}

export default SoundLibrary
