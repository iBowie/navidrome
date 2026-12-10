import React, { useCallback, useEffect, useState } from 'react'
import { useHistory } from 'react-router-dom'
import { Title } from 'react-admin'
import {
  Button,
  Card,
  CardContent,
  Checkbox,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  LinearProgress,
  MenuItem,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  TextField,
} from '@material-ui/core'
import { EntityPicker } from '../librarydata/EntityPicker'
import { exportSoundscape, importArchive, useSoundscapeApi } from './api'
import { useSoundscapeCatalog } from './catalog'
import { formatBytes } from './model'
import SceneEditor from './SceneEditor'
import SoundLibrary from './SoundLibrary'

export const ImportDialog = ({ open, onClose, onImported, onNotice }) => {
  const api = useSoundscapeApi()
  const [file, setFile] = useState(null)
  const [optimize, setOptimize] = useState(true)
  const [job, setJob] = useState(null)
  const [relinks, setRelinks] = useState({})
  const [busy, setBusy] = useState(false)

  const monitor = async (id) => {
    for (;;) {
      const current = await api.getJob(id)
      setJob(current)
      if (['waitingForRelink', 'waitingForReview'].includes(current.state))
        return current
      if (current.state === 'complete') {
        onImported()
        return current
      }
      if (current.state === 'failed') throw new Error(current.message)
      await new Promise((resolve) => setTimeout(resolve, 750))
    }
  }
  const start = async () => {
    if (!file) return
    setBusy(true)
    try {
      const response = await importArchive(file, optimize)
      setJob(response.job)
      await monitor(response.job.id)
    } catch (error) {
      onNotice(error.message, 'error')
    } finally {
      setBusy(false)
    }
  }
  const relink = async () => {
    setBusy(true)
    try {
      const saved = await api.relinkImport(job.id, relinks)
      setJob(saved)
      if (saved.state === 'complete') onImported()
    } catch (error) {
      onNotice(error.message, 'error')
    } finally {
      setBusy(false)
    }
  }
  const commit = async () => {
    setBusy(true)
    try {
      const saved = await api.commitImport(job.id)
      setJob(saved)
      if (saved.state === 'complete') onImported()
    } catch (error) {
      onNotice(error.message, 'error')
    } finally {
      setBusy(false)
    }
  }
  return (
    <Dialog
      open={open}
      onClose={busy ? undefined : onClose}
      fullWidth
      maxWidth="md"
    >
      <DialogTitle>Import soundscapes</DialogTitle>
      <DialogContent>
        <p>
          Choose a portable .bowscape or a legacy pack ZIP. Audio is
          deduplicated by SHA-256; imported scenes remain unpublished.
        </p>
        <input
          type="file"
          accept=".zip,.bowscape,application/zip"
          onChange={(event) => setFile(event.target.files[0])}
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
        {job && (
          <div role="status">
            <LinearProgress variant="determinate" value={job.progress} />
            <p>{job.message}</p>
          </div>
        )}
        {job?.state === 'waitingForReview' && (
          <div>
            <h3>Review converted scenes</h3>
            <p>
              Nothing has been committed yet. Confirm these converted scenes to
              save them as drafts.
            </p>
            {job.scenes?.map((scene, index) => (
              <div key={`${scene.name}-${index}`}>
                <strong>{scene.name}</strong> — {scene.voiceCount} voices,{' '}
                {formatBytes(scene.totalAssetBytes)}
              </div>
            ))}
          </div>
        )}
        {job?.state === 'waitingForRelink' && (
          <div>
            <h3>Relink music</h3>
            <p>
              These song ids are unavailable on this server. Choose every
              replacement explicitly; no title matching is performed.
            </p>
            {job.unresolvedSongs.map((id) => (
              <EntityPicker
                key={id}
                resource="song"
                label={`Replacement for ${id}`}
                value={null}
                onPick={(song) =>
                  song &&
                  setRelinks((current) => ({ ...current, [id]: song.id }))
                }
              />
            ))}
          </div>
        )}
        {job?.state === 'complete' && (
          <p>Imported scene ids: {job.sceneIds?.join(', ')}</p>
        )}
      </DialogContent>
      <DialogActions>
        <Button disabled={busy} onClick={onClose}>
          Close
        </Button>
        {job?.state === 'waitingForReview' ? (
          <Button color="primary" disabled={busy} onClick={commit}>
            Commit converted scenes
          </Button>
        ) : job?.state === 'waitingForRelink' ? (
          <Button
            color="primary"
            disabled={busy || job.unresolvedSongs.some((id) => !relinks[id])}
            onClick={relink}
          >
            Relink and save
          </Button>
        ) : (
          <Button color="primary" disabled={!file || busy} onClick={start}>
            Import
          </Button>
        )}
      </DialogActions>
    </Dialog>
  )
}

const Soundscapes = ({ sceneId }) => {
  const history = useHistory()
  const api = useSoundscapeApi()
  const [tab, setTab] = useState('scenes')
  const [notice, setNotice] = useState(null)
  const [catalog, refreshCatalog] = useSoundscapeCatalog()
  const [page, setPage] = useState({ items: [], total: 0 })
  const [search, setSearch] = useState('')
  const [importing, setImporting] = useState(false)
  const onNotice = useCallback(
    (text, kind = 'info') => setNotice({ text, kind }),
    [],
  )
  const refreshScenes = useCallback(async () => {
    try {
      setPage(await api.listScenes({ q: search, limit: 100 }))
    } catch (error) {
      onNotice(error.message, 'error')
    }
  }, [search, onNotice, api])
  useEffect(() => {
    const timer = setTimeout(refreshScenes, 200)
    return () => clearTimeout(timer)
  }, [refreshScenes])

  if (sceneId) {
    return (
      <div style={{ margin: '1em' }}>
        <SceneEditor
          id={sceneId}
          catalog={catalog}
          onNotice={onNotice}
          onSaved={refreshCatalog}
        />
        {notice && (
          <p
            role="status"
            style={{ color: notice.kind === 'error' ? 'red' : 'inherit' }}
          >
            {notice.text}
          </p>
        )}
      </div>
    )
  }

  return (
    <div style={{ margin: '1em' }}>
      <Title title="Navidrome - Soundscapes" />
      <TextField
        select
        label="Soundscapes section"
        value={tab}
        onChange={(event) => setTab(event.target.value)}
      >
        <MenuItem value="scenes">Scene editor</MenuItem>
        <MenuItem value="library">Sound library</MenuItem>
      </TextField>
      {tab === 'library' ? (
        <SoundLibrary
          catalog={catalog}
          refreshCatalog={refreshCatalog}
          onNotice={onNotice}
        />
      ) : (
        <>
          <div style={{ display: 'flex', gap: 8, marginTop: 16 }}>
            <Button
              variant="contained"
              color="primary"
              onClick={() => history.push('/soundscapes/scene/new')}
            >
              New soundscape
            </Button>
            <Button onClick={() => setImporting(true)}>Import</Button>
            <TextField
              label="Search scenes"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </div>
          <Card style={{ marginTop: 16 }}>
            <CardContent>
              <Table>
                <TableHead>
                  <TableRow>
                    <TableCell>Name</TableCell>
                    <TableCell>Collection</TableCell>
                    <TableCell>Status</TableCell>
                    <TableCell>Size</TableCell>
                    <TableCell>Actions</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {page.items.map((scene) => (
                    <TableRow key={scene.id}>
                      <TableCell>
                        {scene.name}
                        <br />
                        <small>
                          {scene.author} · {scene.voiceCount} voices
                        </small>
                      </TableCell>
                      <TableCell>{scene.collection?.name}</TableCell>
                      <TableCell>
                        {scene.published ? 'Published' : 'Draft'}
                        {!scene.available && ' · Invalid'}
                      </TableCell>
                      <TableCell>
                        {formatBytes(scene.totalAssetBytes)}
                        <br />
                        <small>
                          {scene.referencedSongCount} Navidrome songs
                        </small>
                      </TableCell>
                      <TableCell>
                        <Button
                          onClick={() =>
                            history.push(`/soundscapes/scene/${scene.id}`)
                          }
                        >
                          Edit
                        </Button>
                        <Button
                          onClick={async () => {
                            await api.duplicateScene(scene.id)
                            await refreshScenes()
                          }}
                        >
                          Duplicate
                        </Button>
                        <Button
                          onClick={() =>
                            exportSoundscape(scene).catch((error) =>
                              onNotice(error.message, 'error'),
                            )
                          }
                        >
                          Export
                        </Button>
                        <Button
                          onClick={async () => {
                            if (!window.confirm(`Delete ${scene.name}?`)) return
                            await api.deleteScene(scene.id)
                            await refreshScenes()
                          }}
                        >
                          Delete
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </>
      )}
      {notice && (
        <p
          role="status"
          style={{ color: notice.kind === 'error' ? 'red' : 'inherit' }}
        >
          {notice.text}
        </p>
      )}
      <ImportDialog
        open={importing}
        onClose={() => setImporting(false)}
        onImported={refreshScenes}
        onNotice={onNotice}
      />
    </div>
  )
}

export default Soundscapes
