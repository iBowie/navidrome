import React, { useEffect, useMemo, useRef, useState } from 'react'
import { useGetList } from 'react-admin'
import { KIND_NAME_FIELD } from './fields'
import {
  List,
  ListItem,
  ListItemText,
  Paper,
  Popper,
  TextField,
} from '@material-ui/core'

import { formatDuration } from '../utils/formatters'

const KIND_SORT = {
  song: { field: 'title', order: 'ASC' },
  album: { field: 'name', order: 'ASC' },
  artist: { field: 'name', order: 'ASC' },
  playlist: { field: 'name', order: 'ASC' },
}

// Server-side search filter fields; 'q' is the only text filter playlists support
const KIND_SEARCH_FILTER = {
  song: 'title',
  album: 'name',
  artist: 'name',
  playlist: 'q',
}

/** Secondary line per resource; for songs: artist — album — duration. */
const defaultSecondary = (resource, e) => {
  if (resource === 'song') {
    return (
      [e.artist, e.album, e.duration ? formatDuration(e.duration) : null]
        .filter(Boolean)
        .join(' — ') || e.id
    )
  }
  return e.artist || e.album || e.id
}

/** A search-as-you-type picker over a react-admin resource; onPick receives the entity (or null). */
export const EntityPicker = ({
  resource,
  label,
  value,
  onPick,
  excludeId,
  filter: baseFilter,
  getSecondary,
}) => {
  const [search, setSearch] = useState(
    value ? (value[KIND_NAME_FIELD[resource]] ?? '') : '',
  )
  // Debounced term sent to the server; filtering client-side would miss anything
  // beyond the first page of results
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState(false)
  const anchorRef = useRef(null)
  useEffect(() => {
    const t = setTimeout(() => setQuery(search.trim()), 250)
    return () => clearTimeout(t)
  }, [search])
  const filter = useMemo(
    () => ({
      ...baseFilter,
      ...(query ? { [KIND_SEARCH_FILTER[resource]]: query } : {}),
    }),
    [query, resource, baseFilter],
  )
  const { ids, data } = useGetList(
    resource,
    { page: 1, perPage: 20 },
    KIND_SORT[resource],
    filter,
  )
  useEffect(() => {
    setSearch(value ? (value[KIND_NAME_FIELD[resource]] ?? '') : '')
  }, [value, resource])
  const matches = useMemo(
    () =>
      (ids || [])
        .map((id) => data[id])
        .filter((e) => e && e.id !== excludeId)
        .slice(0, 8),
    [ids, data, excludeId],
  )
  return (
    <div
      ref={anchorRef}
      style={{ position: 'relative', flex: 1, minWidth: 220 }}
    >
      <TextField
        fullWidth
        label={label}
        value={search}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onChange={(e) => {
          setSearch(e.target.value)
          setOpen(true)
          onPick(null)
        }}
      />
      {/* Popper portals to <body> so the list is not clipped by scrolling containers (e.g. DialogContent) */}
      <Popper
        open={open && matches.length > 0}
        anchorEl={anchorRef.current}
        placement="bottom-start"
        style={{ width: anchorRef.current?.clientWidth, zIndex: 1500 }}
      >
        <Paper
          style={{
            maxHeight: 260,
            overflow: 'auto',
          }}
        >
          <List dense>
            {matches.map((e) => (
              <ListItem
                button
                key={e.id}
                onMouseDown={(ev) => {
                  ev.preventDefault()
                  onPick(e)
                  setOpen(false)
                }}
              >
                <ListItemText
                  primary={e[KIND_NAME_FIELD[resource]] || e.id}
                  secondary={
                    getSecondary
                      ? getSecondary(e)
                      : defaultSecondary(resource, e)
                  }
                />
              </ListItem>
            ))}
          </List>
        </Paper>
      </Popper>
    </div>
  )
}
