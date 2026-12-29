import React, { useCallback, useRef, useEffect, useMemo, useState } from 'react'
import LyricsEditor from './LyricsEditor'
import { useTranslate, Title, useGetList, useGetMany } from 'react-admin'
import {
  Button,
  Card,
  CardContent,
  CardHeader,
  Checkbox,
  Chip,
  Divider,
  IconButton,
  makeStyles,
  MenuItem,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  TextField,
} from '@material-ui/core'
import DeleteIcon from '@material-ui/icons/Delete'
import WarningIcon from '@material-ui/icons/Warning'
import { useDirectDataProvider } from '../dataProvider'
import { lengthMismatch, linkWarnings } from './checks'
import { EntityPicker } from './EntityPicker'
import { KIND_NAME_FIELD } from './fields'
import WaveformEditor from './WaveformEditor'
import LoopSearch from './LoopSearch'
import { measureLoop } from './loopRating'

const useStyles = makeStyles((theme) => ({
  root: { margin: '1em' },
  section: { marginBottom: theme.spacing(2) },
  row: { display: 'flex', flexWrap: 'wrap', gap: theme.spacing(2), marginTop: theme.spacing(1), alignItems: 'flex-end' },
  field: { minWidth: 220, flex: 1 },
  message: { marginTop: theme.spacing(1) },
  chips: { display: 'flex', flexWrap: 'wrap', gap: theme.spacing(1), marginTop: theme.spacing(1) },
}))

const KIND_FIELDS = {
  songs: ['title', 'artist'],
  albums: ['name', 'artist'],
  artists: ['name'],
}
const KIND_RESOURCE = { songs: 'song', albums: 'album', artists: 'artist' }
const TYPE_SUGGESTIONS = ['compilation', 'soundtrack', 'single', 'ep', 'live', 'remix', 'bootleg']
const LINK_KINDS = ['version', 'alternate', 'counterpart']
const LINK_KIND_HELP = {
  version: 'the same song again (a remaster, an edit) — the timelines line up, so it can crossfade',
  alternate: 'a different recording standing in the same spot (a remake, a battle track over the same theme)',
  counterpart: 'the replacement for a sensitive song (the DMCA-safe version) — usually scoped and merged',
}
const byId = (records) => Object.fromEntries((records || []).map((r) => [r.id, r]))

// The table is the editor: rows edit in place, and picking a song in the last row adds a link.
// Links arrive from the server with raw ids; resolve them so the table shows names. A link can
// list this song as b (it was authored from the other side); then the linked song is a, and the
// label/back-label columns swap — label badges b, reverseLabel badges a.
export const LinksTable = ({ links, sourceId, sourceDuration, onAdd, onChange, onDelete }) => {
  const songIds = useMemo(
    () => [...new Set(links.map((l) => (l.a === sourceId ? l.b : l.a)))],
    [links, sourceId],
  )
  const contextIds = useMemo(() => [...new Set(links.flatMap((l) => l.context || []))], [links])
  const { data: songs } = useGetMany('song', songIds)
  const { data: playlists } = useGetMany('playlist', contextIds)
  const { data: albums } = useGetMany('album', contextIds)
  const songById = useMemo(() => byId(songs), [songs])
  const contextById = useMemo(() => ({ ...byId(playlists), ...byId(albums) }), [playlists, albums])
  return (
    <Table size="small" style={{ marginTop: 8 }}>
      <TableHead>
        <TableRow>
          <TableCell>Linked song</TableCell>
          <TableCell style={{ minWidth: 130 }}>Kind</TableCell>
          <TableCell>Label</TableCell>
          <TableCell>Back label</TableCell>
          <TableCell>Scope</TableCell>
          <TableCell>Merge</TableCell>
          <TableCell>Crossfade</TableCell>
          <TableCell />
        </TableRow>
      </TableHead>
      <TableBody>
        {links.map((l, i) => {
          const reversed = l.a !== sourceId
          const otherId = reversed ? l.a : l.b
          const song = songById[otherId]
          const mismatch = lengthMismatch(sourceDuration, song?.duration, l.crossfade)
          const labelField = reversed ? 'reverseLabel' : 'label'
          const backField = reversed ? 'label' : 'reverseLabel'
          return (
            <TableRow key={i}>
              <TableCell>
                {song ? (
                  <>
                    {song.title}
                    <br />
                    <span style={{ opacity: 0.6 }}>{song.artist}</span>
                  </>
                ) : (
                  otherId
                )}
              </TableCell>
              <TableCell>
                <TextField select value={l.kind} onChange={(e) => onChange(i, { kind: e.target.value })} inputProps={{ title: LINK_KIND_HELP[l.kind] }}>
                  {LINK_KINDS.map((k) => (
                    <MenuItem key={k} value={k}>
                      {k}
                    </MenuItem>
                  ))}
                </TextField>
              </TableCell>
              <TableCell>
                <TextField
                  fullWidth
                  value={l[labelField] || ''}
                  onChange={(e) => onChange(i, { [labelField]: e.target.value || undefined })}
                />
              </TableCell>
              <TableCell>
                <TextField
                  fullWidth
                  value={l[backField] || ''}
                  onChange={(e) => onChange(i, { [backField]: e.target.value || undefined })}
                />
              </TableCell>
              <TableCell>
                {l.context?.length ? l.context.map((id) => contextById[id]?.name || id).join(', ') : 'everywhere'}
              </TableCell>
              <TableCell>
                <Checkbox checked={!!l.merge} onChange={(e) => onChange(i, { merge: e.target.checked || undefined })} />
              </TableCell>
              <TableCell>
                <Checkbox checked={!!l.crossfade} onChange={(e) => onChange(i, { crossfade: e.target.checked || undefined })} />
                {l.crossfade && (
                  <WaveformEditor
                    key={sourceId + ':' + otherId}
                    sourceId={sourceId}
                    targetId={otherId}
                    title={song?.title || otherId}
                    offsetMs={(reversed ? -1 : 1) * (l.offsetMs || 0)}
                    onApply={(ms) => onChange(i, { offsetMs: (reversed ? -ms : ms) || undefined })}
                  />
                )}
                {mismatch && (
                  <span title={`the songs differ in length by ${mismatch}s (over 3s) — switching mid-playback will jump`}>
                    <WarningIcon fontSize="small" style={{ color: 'darkorange', verticalAlign: 'middle' }} />
                  </span>
                )}
              </TableCell>
              <TableCell>
                <IconButton size="small" aria-label="delete link" onClick={() => onDelete(i)}>
                  <DeleteIcon fontSize="small" />
                </IconButton>
              </TableCell>
            </TableRow>
          )
        })}
        <TableRow>
          <TableCell colSpan={8}>
            <EntityPicker resource="song" label="Link to song…" value={null} onPick={onAdd} excludeId={sourceId} />
          </TableCell>
        </TableRow>
      </TableBody>
    </Table>
  )
}

const Section = ({ title, children }) => {
  const classes = useStyles()
  return (
    <Card className={classes.section}>
      <CardHeader title={title} />
      <CardContent>{children}</CardContent>
    </Card>
  )
}

const Types = ({ notify }) => {
  const classes = useStyles()
  const { getLibraryData: get, putLibraryData: put } = useDirectDataProvider()
  const [typeKind, setTypeKind] = useState('album')
  const [typeEntity, setTypeEntity] = useState(null)
  const [typeValue, setTypeValue] = useState('')
  const saveType = async () => {
    if (!typeEntity) return
    try {
      const t = await get('types')
      const map = t[typeKind === 'album' ? 'albums' : 'playlists']
      if (typeValue.trim()) map[typeEntity.id] = typeValue.trim()
      else delete map[typeEntity.id]
      await put('types', t)
      notify(`Type ${typeValue.trim() ? 'set' : 'cleared'}`)
    } catch (e) {
      notify('Could not save the type: ' + e.message, 'error')
    }
  }

  return (
    <>
      <div className={classes.row}>
        <TextField select label="What" value={typeKind} onChange={(e) => { setTypeKind(e.target.value); setTypeEntity(null) }} style={{ minWidth: 140 }}>
          <MenuItem value="album">Album</MenuItem>
          <MenuItem value="playlist">Playlist</MenuItem>
        </TextField>
        <EntityPicker resource={typeKind} label={typeKind === 'album' ? 'Album' : 'Playlist'} value={typeEntity} onPick={setTypeEntity} />
        <TextField
          className={classes.field}
          label="Type"
          value={typeValue}
          onChange={(e) => setTypeValue(e.target.value)}
          helperText="empty clears the type"
          inputProps={{ list: 'type-suggestions' }}
        />
        <datalist id="type-suggestions">
          {TYPE_SUGGESTIONS.map((t) => (
            <option key={t} value={t} />
          ))}
        </datalist>
      </div>
      <Button variant="contained" color="primary" disabled={!typeEntity} onClick={saveType} style={{ marginTop: 8 }}>
        Save
      </Button>
    </>
  )
}

const Links = ({ notify }) => {
  const classes = useStyles()
  const { getLibraryData: get, putLibraryData: put } = useDirectDataProvider()
  const [source, setSource] = useState(null)
  const [links, setLinks] = useState(null) // null = not loaded yet
  const [context, setContext] = useState([]) // [{id, name, kind: 'playlist'|'album'}] — scope for the next added link
  useEffect(() => {
    let active = true
    setLinks(null)
    setContext([])
    if (!source) return
    get('links?ids=' + encodeURIComponent(source.id))
      .then((r) => active && setLinks(r.links[source.id] || []))
      .catch((e) => notify('Could not load links: ' + e.message, 'error'))
    return () => { active = false }
  }, [source, get, notify])
  const addLink = (target) => {
    if (!target) return
    const warnings = linkWarnings(links, target)
    setLinks([...(links || []), { a: source.id, b: target.id, kind: 'version', context: context.map((c) => c.id) }])
    setContext([])
    if (warnings.length) notify('Heads up: ' + warnings.join('; '), 'warning')
  }
  const updateLink = (i, patch) => setLinks(links.map((l, n) => (n === i ? { ...l, ...patch } : l)))
  const saveLinks = async () => {
    try {
      await put('links', { id: source.id, links: links || [] })
      notify('Links saved')
    } catch (e) {
      notify('Could not save links: ' + e.message, 'error')
    }
  }

  return (
    <>
      <div className={classes.row}>
        <EntityPicker resource="song" label="Song" value={source} onPick={setSource} />
      </div>
      {source && links !== null && (
        <>
          <LinksTable
            links={links}
            sourceId={source.id}
            sourceDuration={source.duration}
            onAdd={addLink}
            onChange={updateLink}
            onDelete={(i) => setLinks(links.filter((_, n) => n !== i))}
          />
          <div className={classes.row}>
            <EntityPicker
              resource="playlist"
              label="Only on playlist (optional)"
              value={null}
              onPick={(p) => p && !context.some((c) => c.id === p.id) && setContext([...context, { ...p, kind: 'playlist' }])}
            />
            <EntityPicker
              resource="album"
              label="Only on album (optional)"
              value={null}
              onPick={(a) => a && !context.some((c) => c.id === a.id) && setContext([...context, { ...a, kind: 'album' }])}
            />
          </div>
          {context.length > 0 && (
            <div className={classes.chips}>
              {context.map((c) => (
                <Chip key={c.id} label={`${c.kind}: ${c.name}`} onDelete={() => setContext(context.filter((x) => x.id !== c.id))} />
              ))}
            </div>
          )}
          <div style={{ opacity: 0.6, marginTop: 4 }}>Scope applies to the next link you add; an unscoped link plays everywhere.</div>
          <Button variant="contained" color="primary" disabled={links === null} onClick={saveLinks} style={{ marginTop: 8 }}>
            Save
          </Button>
        </>
      )}
    </>
  )
}

const Loops = ({ notify }) => {
  const classes = useStyles()
  const { getLibraryData: get, putLibraryData: put } = useDirectDataProvider()
  const [loopSource, setLoopSource] = useState(null)
  const [loops, setLoops] = useState(null)
  const [rating, setRating] = useState(-1)
  useEffect(() => {
    let active = true
    setLoops(null)
    if (!loopSource) return
    get('loops?ids=' + encodeURIComponent(loopSource.id))
      .then((r) => active && setLoops(r.loops[loopSource.id] || []))
      .catch((e) => notify('Could not load loops: ' + e.message, 'error'))
    return () => { active = false }
  }, [loopSource, get, notify])
  const updateLoop = (i, patch) => setLoops(loops.map((loop, n) => (n === i ? { ...loop, ...patch, rating: undefined } : loop)))
  const rate = async (i) => {
    setRating(i)
    try {
      const value = await measureLoop(loopSource, loops[i].start, loops[i].end)
      setLoops(loops.map((loop, n) => (n === i ? { ...loop, rating: value } : loop)))
    } catch (e) {
      notify('Could not rate the loop: ' + e.message, 'error')
    } finally {
      setRating(-1)
    }
  }
  const saveLoops = async () => {
    try {
      await put('loops', { id: loopSource.id, loops: loops || [] })
      notify('Loops saved')
    } catch (e) {
      notify('Could not save loops: ' + e.message, 'error')
    }
  }

  return (
    <>
      <div className={classes.row}>
        <EntityPicker resource="song" label="Song" value={loopSource} onPick={setLoopSource} />
        <Button disabled={!loops} onClick={() => setLoops([...loops, { name: 'New loop', start: 0, end: Math.min(30, loopSource.duration) }])}>
          Add region
        </Button>
        {loops && loopSource && (
          <LoopSearch key={loopSource.id} song={loopSource} loops={loops} disabled={rating >= 0}
            onAdd={(loop) => setLoops((current) => [...current, loop])} />
        )}
      </div>
      {loopSource && loops !== null && (
        <>
          <Table size="small">
            <TableHead><TableRow><TableCell>Name</TableCell><TableCell>Start (seconds)</TableCell><TableCell>End (seconds)</TableCell><TableCell>Seamlessness</TableCell><TableCell /></TableRow></TableHead>
            <TableBody>
              {loops.map((loop, i) => (
                <TableRow key={i}>
                  <TableCell><TextField fullWidth value={loop.name} onChange={(e) => updateLoop(i, { name: e.target.value })} /></TableCell>
                  <TableCell><TextField type="number" value={loop.start} onChange={(e) => updateLoop(i, { start: Number(e.target.value) })} inputProps={{ min: 0, step: 0.001 }} /></TableCell>
                  <TableCell><TextField type="number" value={loop.end} onChange={(e) => updateLoop(i, { end: Number(e.target.value) })} inputProps={{ min: 0, step: 0.001 }} /></TableCell>
                  <TableCell>
                    <WaveformEditor sourceId={loopSource.id} title={loop.name} loop={loop}
                      disabled={rating >= 0} onApply={(patch) => updateLoop(i, patch)} />
                    {loop.rating === undefined ? 'Not rated' : `${loop.rating.toFixed(1)}%`}
                    <Button size="small" disabled={rating >= 0 || !(loop.end > loop.start)} onClick={() => rate(i)}>{rating === i ? 'Measuring…' : 'Rate'}</Button>
                  </TableCell>
                  <TableCell><IconButton size="small" aria-label="delete loop" onClick={() => setLoops(loops.filter((_, n) => n !== i))}><DeleteIcon fontSize="small" /></IconButton></TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <Button variant="contained" color="primary" onClick={saveLoops} style={{ marginTop: 8 }}>Save</Button>
        </>
      )}
    </>
  )
}

const Localization = ({ notify }) => {
  const classes = useStyles()
  const { getLibraryData: get, putLibraryData: put } = useDirectDataProvider()
  const translate = useTranslate()
  const [editingSong, setEditingSong] = useState(null)
  const [locKind, setLocKind] = useState('songs')
  const [locEntity, setLocEntity] = useState(null)
  const [locLang, setLocLang] = useState('')
  const [values, setValues] = useState({})
  const request = useRef(0)
  const loadLocalization = async () => {
    const id = ++request.current
    try {
      const r = await get(
        `localization?lang=${encodeURIComponent(locLang.trim())}&kind=${locKind}&id=${encodeURIComponent(locEntity.id)}`
      )
      if (request.current === id) setValues(r.values || {})
    } catch (e) {
      notify('Could not load: ' + e.message, 'error')
    }
  }
  const saveLocalization = async () => {
    try {
      await put('localization', {
        lang: locLang.trim(),
        kind: locKind,
        id: locEntity.id,
        values,
      })
      notify('Localized tags saved')
    } catch (e) {
      notify('Could not save: ' + e.message, 'error')
    }
  }

  const canLoc = locEntity && locLang.trim() !== ''

  // ── Whole album: every song's overrides in one table, instead of opening each song above.
  const SONG_FIELDS = KIND_FIELDS.songs
  const [locAlbum, setLocAlbum] = useState(null)
  const [albumRows, setAlbumRows] = useState(null) // null = not loaded; [{song, values}]
  const [albumBusy, setAlbumBusy] = useState(false)
  const { ids: albumSongIds, data: albumSongData, loaded: albumSongsLoaded } = useGetList(
    'song',
    { page: 1, perPage: 2000 },
    { field: 'album', order: 'ASC' }, // within one album this is disc/track order, as on the album page
    { album_id: locAlbum ? locAlbum.id : '-' },
  )
  useEffect(() => setAlbumRows(null), [locAlbum, locLang])
  const loadAlbum = async () => {
    setAlbumBusy(true)
    try {
      const qs = new URLSearchParams({ lang: locLang.trim(), kind: 'songs' })
      albumSongIds.forEach((id) => qs.append('ids', id))
      const r = await get('localization?' + qs)
      const overrides = r.values || {}
      const songs = albumSongIds
        .map((id) => albumSongData[id])
        .filter(Boolean)
        .sort((a, b) => (a.discNumber || 1) - (b.discNumber || 1) || (a.track || 0) - (b.track || 0))
      setAlbumRows(songs.map((song) => ({ song, values: { ...(overrides[song.id] || {}) } })))
    } catch (e) {
      notify('Could not load: ' + e.message, 'error')
    } finally {
      setAlbumBusy(false)
    }
  }
  const setRowValue = (i, field, value) =>
    setAlbumRows(albumRows.map((row, n) => (n === i ? { ...row, values: { ...row.values, [field]: value } } : row)))
  const saveAlbum = async () => {
    setAlbumBusy(true)
    try {
      for (const row of albumRows) {
        if (!Object.keys(row.values).length) continue
        await put('localization', {
          lang: locLang.trim(),
          kind: 'songs',
          id: row.song.id,
          values: row.values,
        })
      }
      notify(`Localized tags saved for ${albumRows.length} ${albumRows.length === 1 ? 'song' : 'songs'}`)
    } catch (e) {
      notify('Could not save: ' + e.message, 'error')
    } finally {
      setAlbumBusy(false)
    }
  }
  const canAlbum = locAlbum && locLang.trim() !== '' && albumSongsLoaded && !albumBusy

  return (
    <>
      <div className={classes.row}>
        <TextField
          select
          label="What"
          value={locKind}
          onChange={(e) => {
            request.current++
            setLocKind(e.target.value)
            setLocEntity(null)
            setValues({})
          }}
          style={{ minWidth: 140 }}
        >
          <MenuItem value="songs">Song</MenuItem>
          <MenuItem value="albums">Album</MenuItem>
          <MenuItem value="artists">Artist</MenuItem>
        </TextField>
        <EntityPicker resource={KIND_RESOURCE[locKind]} label="Pick one" value={locEntity} onPick={(song) => { request.current++; setLocEntity(song); setValues({}) }} />
        <TextField label="Language (e.g. ja)" value={locLang} onChange={(e) => { request.current++; if (locLang.trim()) setValues({}); setLocLang(e.target.value) }} style={{ minWidth: 180 }} />
      </div>
      <div className={classes.row}>
        {KIND_FIELDS[locKind].map((f) => (
          <TextField
            key={f}
            className={classes.field}
            label={f}
            value={values[f] || ''}
            helperText="empty = keep the original"
            onChange={(e) => setValues({ ...values, [f]: e.target.value })}
          />
        ))}
      </div>
      {locKind === 'songs' && locEntity && (
        <LyricsEditor key={locEntity.id} songId={locEntity.id} song={locEntity} language={locLang}
          value={values.lyrics} onChange={(lyrics) => setValues({ ...values, lyrics })} />
      )}
      <Button disabled={!canLoc} onClick={loadLocalization} style={{ marginTop: 8 }}>
        Load
      </Button>
      <Button disabled={!canLoc || !Object.keys(values).length} variant="contained" color="primary" onClick={saveLocalization} style={{ marginTop: 8, marginLeft: 8 }}>
        Save
      </Button>

      {locKind === 'songs' && (
        <>
          <Divider style={{ margin: '16px 0' }} />
          <div className={classes.row}>
            <EntityPicker resource="album" label="Whole album: pick one" value={locAlbum} onPick={setLocAlbum} />
            <Button disabled={!canAlbum} onClick={loadAlbum} style={{ marginTop: 8 }}>
              Load {albumSongsLoaded && locAlbum ? `(${albumSongIds.length} songs)` : ''}
            </Button>
            <Button disabled={!canAlbum || albumRows === null} variant="contained" color="primary" onClick={saveAlbum} style={{ marginTop: 8 }}>
              Save all
            </Button>
          </div>
          {albumRows !== null && (
            <Table size="small" style={{ marginTop: 8 }}>
              <TableHead>
                <TableRow>
                  <TableCell style={{ width: 48 }}>#</TableCell>
                  <TableCell>Original</TableCell>
                  {SONG_FIELDS.map((f) => (
                    <TableCell key={f}>{f}</TableCell>
                  ))}
                  <TableCell>{translate('lyricsEditor.translation')}</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {albumRows.map((row, i) => (
                  <React.Fragment key={row.song.id}>
                  <TableRow>
                    <TableCell>
                      {row.song.discNumber > 1 ? `${row.song.discNumber}-` : ''}
                      {row.song.track ?? i + 1}
                    </TableCell>
                    <TableCell>
                      {row.song.title}
                      <br />
                      <span style={{ opacity: 0.6 }}>{row.song.artist}</span>
                    </TableCell>
                    {SONG_FIELDS.map((f) => (
                      <TableCell key={f}>
                        <TextField fullWidth value={row.values[f] || ''} onChange={(e) => setRowValue(i, f, e.target.value)} />
                      </TableCell>
                    ))}
                    <TableCell>
                      <Button color="primary" aria-expanded={editingSong === row.song.id}
                        onClick={() => setEditingSong(editingSong === row.song.id ? null : row.song.id)}>
                        {translate(editingSong === row.song.id ? 'lyricsEditor.close' : row.values.lyrics ? 'lyricsEditor.edit' : 'lyricsEditor.add')}
                      </Button>
                    </TableCell>
                  </TableRow>
                  {editingSong === row.song.id && (
                    <TableRow>
                      <TableCell colSpan={SONG_FIELDS.length + 3}>
                        <LyricsEditor songId={row.song.id} song={row.song} language={locLang} value={row.values.lyrics}
                          onChange={(lyrics) => setRowValue(i, 'lyrics', lyrics)} />
                      </TableCell>
                    </TableRow>
                  )}
                  </React.Fragment>
                ))}
              </TableBody>
            </Table>
          )}
        </>
      )}
    </>
  )
}

const editors = { types: Types, links: Links, loops: Loops, localization: Localization }

const LibraryData = ({ page }) => {
  const translate = useTranslate()
  const title = translate('libraryData.' + page)
  const Editor = editors[page]
  const classes = useStyles()
  const [notice, setNotice] = useState(null)
  const notify = useCallback((text, kind = 'info') => setNotice({ text, kind }), [])

  return (
    <div className={classes.root}>
      <Title title={`Navidrome - ${title}`} />
      <Section title={title}>
        <Editor notify={notify} />
      </Section>

      {notice && (
        <>
          <Divider />
          <p
            className={classes.message}
            style={{ color: notice.kind === 'error' ? 'red' : notice.kind === 'warning' ? 'darkorange' : 'inherit' }}
          >
            {notice.text}
          </p>
        </>
      )}
    </div>
  )
}

export default LibraryData
