import React, { useEffect, useMemo, useRef, useState } from 'react'
import {
  Checkbox,
  FormControlLabel,
  MenuItem,
  TextField,
} from '@material-ui/core'
import { useSoundscapeApi } from './api'
import { range, rangeMax, rangeMin } from './model'

export const RangeField = ({
  label,
  value,
  onChange,
  min = 0,
  max,
  step = 0.05,
}) => {
  const [random, setRandom] = useState(Array.isArray(value))
  useEffect(() => setRandom(Array.isArray(value)), [value])
  const minimum = rangeMin(value)
  const maximum = rangeMax(value)
  const update = (nextMin, nextMax) => onChange(range(nextMin, nextMax))
  return (
    <div style={{ display: 'flex', alignItems: 'flex-end', gap: 8 }}>
      <TextField
        type="number"
        label={random ? `${label} min` : label}
        value={minimum}
        inputProps={{ min, max, step }}
        onChange={(event) =>
          update(
            Number(event.target.value),
            random ? maximum : Number(event.target.value),
          )
        }
      />
      {random && (
        <TextField
          type="number"
          label={`${label} max`}
          value={maximum}
          inputProps={{ min, max, step }}
          onChange={(event) => update(minimum, Number(event.target.value))}
        />
      )}
      <FormControlLabel
        control={
          <Checkbox
            checked={random}
            onChange={(event) => {
              setRandom(event.target.checked)
              update(minimum, event.target.checked ? maximum : minimum)
            }}
          />
        }
        label="Range"
      />
    </div>
  )
}

export const TagsField = ({
  value = [],
  onChange,
  label = 'Tags',
  suggestions = [],
}) => {
  const listId = useRef(
    `tag-suggestions-${Math.random().toString(36).slice(2)}`,
  )
  return (
    <>
      <TextField
        fullWidth
        label={label}
        value={value.join(', ')}
        helperText="Comma-separated; examples: kind:bird, weather:rain"
        inputProps={{ list: listId.current }}
        onChange={(event) =>
          onChange(
            event.target.value
              .split(',')
              .map((tag) => tag.trim())
              .filter(Boolean),
          )
        }
      />
      <datalist id={listId.current}>
        {[...new Set(suggestions)].sort().map((tag) => (
          <option key={tag} value={tag} />
        ))}
      </datalist>
    </>
  )
}

export const SoundPicker = ({
  value,
  onChange,
  catalog,
  allowPools = true,
  label = 'Sound',
  error,
}) => {
  const api = useSoundscapeApi()
  const [search, setSearch] = useState('')
  const [kind, setKind] = useState(value?.pool ? 'pool' : 'asset')
  const [remote, setRemote] = useState({ assets: [], pools: [] })
  useEffect(() => {
    const timer = setTimeout(() => {
      const call = kind === 'asset' ? api.listAssets : api.listPools
      call({ q: search, limit: 100 })
        .then((page) =>
          setRemote((current) => ({
            ...current,
            [kind === 'asset' ? 'assets' : 'pools']: page.items,
          })),
        )
        .catch(() => {})
    }, 200)
    return () => clearTimeout(timer)
  }, [search, kind, api])
  const options = useMemo(() => {
    const byId = new Map()
    ;[
      ...(catalog?.[kind === 'asset' ? 'assets' : 'pools'] || []),
      ...remote[kind === 'asset' ? 'assets' : 'pools'],
    ].forEach((item) => byId.set(item.id, item))
    return [...byId.values()]
  }, [catalog, kind, remote])
  const selectedId = value?.asset || value?.pool || ''
  return (
    <div style={{ minWidth: 260, flex: 1 }}>
      <div style={{ display: 'flex', gap: 8 }}>
        {allowPools && (
          <TextField
            select
            label="Type"
            value={kind}
            onChange={(event) => {
              setKind(event.target.value)
              onChange(null)
            }}
            style={{ width: 110 }}
          >
            <MenuItem value="asset">Asset</MenuItem>
            <MenuItem value="pool">Pool</MenuItem>
          </TextField>
        )}
        <TextField
          label={`Search ${kind}s`}
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          style={{ flex: 1 }}
        />
      </div>
      <TextField
        select
        fullWidth
        label={label}
        value={selectedId}
        error={!!error}
        helperText={error}
        onChange={(event) =>
          onChange(event.target.value ? { [kind]: event.target.value } : null)
        }
      >
        <MenuItem value="">
          <em>Choose…</em>
        </MenuItem>
        {options.map((item) => (
          <MenuItem key={item.id} value={item.id}>
            {item.name}
          </MenuItem>
        ))}
        {selectedId && !options.some((item) => item.id === selectedId) && (
          <MenuItem value={selectedId}>Missing: {selectedId}</MenuItem>
        )}
      </TextField>
    </div>
  )
}
