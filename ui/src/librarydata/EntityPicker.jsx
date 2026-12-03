import React, { useEffect, useMemo, useRef, useState } from 'react'
import { useGetList } from 'react-admin'
import { KIND_NAME_FIELD } from './fields'
import { List, ListItem, ListItemText, Paper, Popper, TextField } from '@material-ui/core'

const KIND_SORT = {
  song: { field: 'title', order: 'ASC' },
  album: { field: 'name', order: 'ASC' },
  artist: { field: 'name', order: 'ASC' },
  playlist: { field: 'name', order: 'ASC' },
}

/** A search-as-you-type picker over a react-admin resource; onPick receives the entity (or null). */
export const EntityPicker = ({ resource, label, value, onPick, excludeId }) => {
  const [search, setSearch] = useState(
    value ? value[KIND_NAME_FIELD[resource]] ?? '' : '',
  )
  const [open, setOpen] = useState(false)
  const anchorRef = useRef(null)
  const { ids, data } = useGetList(resource, {
    pagination: { page: 1, perPage: 500 },
    sort: KIND_SORT[resource],
  })
  useEffect(() => {
    setSearch(value ? value[KIND_NAME_FIELD[resource]] ?? '' : '')
  }, [value, resource])
  const matches = useMemo(() => {
    const q = search.trim().toLowerCase()
    return (ids || [])
      .map((id) => data[id])
      .filter((e) => e && e.id !== excludeId)
      .filter(
        (e) =>
          !q || (e[KIND_NAME_FIELD[resource]] || '').toLowerCase().includes(q),
      )
      .slice(0, 8)
  }, [ids, data, search, resource, excludeId])
  return (
    <div ref={anchorRef} style={{ position: 'relative', flex: 1, minWidth: 220 }}>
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
                  secondary={e.artist || e.album || e.id}
                />
              </ListItem>
            ))}
          </List>
        </Paper>
      </Popper>
    </div>
  )
}
