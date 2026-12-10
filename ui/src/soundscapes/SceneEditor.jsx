import React, { useCallback, useEffect, useRef, useState } from 'react'
import { Prompt, useHistory } from 'react-router-dom'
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
  TextField,
} from '@material-ui/core'
import { fetchSoundscapeBlob, uploadCover, useSoundscapeApi } from './api'
import { TagsField } from './fields'
import {
  emptyScene,
  newVoice,
  sceneForApi,
  validateScene,
  voiceKinds,
} from './model'
import { ScenePreview } from './preview'
import VoiceEditor from './VoiceEditor'

const SceneEditor = ({ id, catalog, onNotice, onSaved }) => {
  const history = useHistory()
  const api = useSoundscapeApi()
  const [scene, setScene] = useState(null)
  const [baseRevision, setBaseRevision] = useState('')
  const [dirty, setDirty] = useState(false)
  const [errors, setErrors] = useState({})
  const [saving, setSaving] = useState(false)
  const [conflict, setConflict] = useState(null)
  const [previewing, setPreviewing] = useState(null)
  const [coverUrl, setCoverUrl] = useState(null)
  const preview = useRef(new ScenePreview())
  const update = useCallback((patch) => {
    setScene((current) => ({ ...current, ...patch }))
    setDirty(true)
  }, [])

  useEffect(() => {
    let active = true
    if (id === 'new') {
      setScene(emptyScene())
      setBaseRevision('')
    } else {
      api
        .getScene(id)
        .then((loaded) => {
          if (!active) return
          setScene(loaded)
          setBaseRevision(loaded.revision)
          setDirty(false)
        })
        .catch((error) => onNotice(error.message, 'error'))
    }
    return () => {
      active = false
    }
  }, [id, onNotice, api])

  useEffect(() => {
    const warn = (event) => {
      if (!dirty) return
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])

  useEffect(() => () => preview.current.stop(), [])

  useEffect(() => {
    let revoked = false
    if (scene?.cover) {
      fetchSoundscapeBlob(`/api/soundscape-covers/${scene.id}`)
        .then((blob) => {
          if (!revoked) setCoverUrl(URL.createObjectURL(blob))
        })
        .catch(() => setCoverUrl(null))
    } else {
      setCoverUrl(null)
    }
    return () => {
      revoked = true
      setCoverUrl((url) => {
        if (url) URL.revokeObjectURL(url)
        return null
      })
    }
  }, [scene?.id, scene?.cover, scene?.revision])

  const startPreview = async (voiceKey = null) => {
    try {
      setPreviewing(voiceKey || 'scene')
      await preview.current.start(scene, voiceKey, api)
    } catch (error) {
      preview.current.stop()
      setPreviewing(null)
      onNotice(`Preview stopped: ${error.message}`, 'error')
    }
  }
  const stopPreview = () => {
    preview.current.stop()
    setPreviewing(null)
  }

  const save = async () => {
    const validation = validateScene(scene)
    setErrors(validation)
    if (Object.keys(validation).length) return
    setSaving(true)
    stopPreview()
    const outgoing = sceneForApi(scene)
    try {
      const saved = scene.id
        ? await api.updateScene(outgoing, baseRevision)
        : await api.createScene(outgoing)
      setScene(saved)
      setBaseRevision(saved.revision)
      setDirty(false)
      onNotice('Soundscape saved')
      onSaved()
      if (!scene.id) history.replace(`/soundscapes/scene/${saved.id}`)
    } catch (error) {
      stopPreview()
      if (error.status === 409) {
        const current = await api.getScene(scene.id)
        setConflict(current)
      } else {
        onNotice(error.message, 'error')
      }
    } finally {
      setSaving(false)
    }
  }

  const changeVoice = (index, voice) => {
    update({
      voices: scene.voices.map((current, voiceIndex) =>
        voiceIndex === index ? voice : current,
      ),
    })
  }
  const addVoice = (kind) =>
    update({ voices: [...scene.voices, newVoice(kind)] })
  const removeVoice = (index) =>
    update({
      voices: scene.voices.filter((_, voiceIndex) => voiceIndex !== index),
    })

  if (!scene) return <Title title="Navidrome - Soundscapes" />

  return (
    <div>
      <Title title={`Navidrome - ${scene.name || 'New soundscape'}`} />
      <Prompt
        when={dirty}
        message="You have unsaved soundscape changes. Leave without saving?"
      />
      <div style={{ display: 'flex', gap: 8, marginBottom: 16 }}>
        <Button
          variant="contained"
          color="primary"
          disabled={saving}
          onClick={save}
        >
          {saving ? 'Saving…' : 'Save soundscape'}
        </Button>
        <Button onClick={() => history.push('/soundscapes')}>
          Back to scenes
        </Button>
        {previewing ? (
          <Button onClick={stopPreview}>Stop preview</Button>
        ) : (
          <Button onClick={() => startPreview()}>Preview whole scene</Button>
        )}
      </div>
      <Card>
        <CardContent>
          <TextField
            fullWidth
            required
            label="Name"
            value={scene.name}
            error={!!errors.name}
            helperText={errors.name}
            onChange={(event) => update({ name: event.target.value })}
          />
          <TextField
            fullWidth
            label="Author"
            value={scene.author || ''}
            onChange={(event) => update({ author: event.target.value })}
          />
          <TextField
            fullWidth
            multiline
            label="Description"
            value={scene.description || ''}
            onChange={(event) => update({ description: event.target.value })}
          />
          <TagsField
            suggestions={[...catalog.assets, ...catalog.pools].flatMap(
              (item) => item.tags || [],
            )}
            value={scene.tags}
            onChange={(tags) => update({ tags })}
          />
          <TextField
            label="Collection id"
            value={scene.collection?.id || ''}
            onChange={(event) =>
              update({
                collection: {
                  ...scene.collection,
                  id: event.target.value,
                  name: scene.collection?.name || '',
                },
              })
            }
          />
          <TextField
            label="Collection name"
            value={scene.collection?.name || ''}
            onChange={(event) =>
              update({
                collection: {
                  ...scene.collection,
                  id: scene.collection?.id || '',
                  name: event.target.value,
                },
              })
            }
          />
          <TextField
            fullWidth
            label="Required features"
            value={scene.requiredFeatures?.join(', ') || ''}
            helperText="Advanced; comma-separated client feature tokens"
            onChange={(event) =>
              update({
                requiredFeatures: event.target.value
                  .split(',')
                  .map((value) => value.trim())
                  .filter(Boolean),
              })
            }
          />
          <FormControlLabel
            control={
              <Checkbox
                checked={!!scene.published}
                onChange={(event) =>
                  update({ published: event.target.checked })
                }
              />
            }
            label="Published to signed-in listeners"
          />
          <div>
            {coverUrl && (
              <img
                src={coverUrl}
                alt="Soundscape cover"
                style={{
                  width: 160,
                  height: 160,
                  objectFit: 'cover',
                  display: 'block',
                  marginBottom: 8,
                }}
              />
            )}
            <input
              type="file"
              accept="image/webp"
              disabled={!scene.id || dirty}
              onChange={async (event) => {
                const file = event.target.files[0]
                if (!file) return
                stopPreview()
                try {
                  const saved = await uploadCover(scene.id, file)
                  setScene(saved)
                  setBaseRevision(saved.revision)
                  onNotice('Cover replaced')
                } catch (error) {
                  onNotice(error.message, 'error')
                }
              }}
            />
            {scene.cover && (
              <Button
                disabled={!scene.id || dirty}
                onClick={async () => {
                  stopPreview()
                  const saved = await api.deleteCover(scene.id)
                  setScene(saved)
                  setBaseRevision(saved.revision)
                }}
              >
                Remove cover
              </Button>
            )}
            {(!scene.id || dirty) && (
              <small> Save pending changes before changing the cover.</small>
            )}
          </div>
        </CardContent>
      </Card>
      {voiceKinds.map(([kind, label]) => (
        <section key={kind} style={{ marginTop: 24 }}>
          <h2>{label}</h2>
          {scene.voices.map(
            (voice, index) =>
              voice.kind === kind && (
                <VoiceEditor
                  key={`${voice.key}-${index}`}
                  voice={voice}
                  index={index}
                  onChange={changeVoice}
                  onRemove={removeVoice}
                  catalog={catalog}
                  onPreview={startPreview}
                  errors={errors}
                />
              ),
          )}
          <Button variant="outlined" onClick={() => addVoice(kind)}>
            Add {label.toLowerCase()} voice
          </Button>
        </section>
      ))}
      <Dialog
        open={!!conflict}
        onClose={() => setConflict(null)}
        fullWidth
        maxWidth="lg"
      >
        <DialogTitle>Revision conflict</DialogTitle>
        <DialogContent>
          <p>
            Another editor saved this scene. Compare the server version with
            your edits, or reload the server version.
          </p>
          <div style={{ display: 'flex', gap: 16 }}>
            <TextField
              fullWidth
              multiline
              minRows={16}
              label="Server version"
              value={JSON.stringify(conflict, null, 2)}
              InputProps={{ readOnly: true }}
            />
            <TextField
              fullWidth
              multiline
              minRows={16}
              label="Your edits"
              value={JSON.stringify(scene, null, 2)}
              InputProps={{ readOnly: true }}
            />
          </div>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setConflict(null)}>Keep comparing</Button>
          <Button
            color="primary"
            onClick={() => {
              preview.current.stop()
              setScene(conflict)
              setBaseRevision(conflict.revision)
              setDirty(false)
              setConflict(null)
            }}
          >
            Reload server version
          </Button>
        </DialogActions>
      </Dialog>
    </div>
  )
}

export default SceneEditor
