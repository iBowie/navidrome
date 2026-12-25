import React, { useEffect, useMemo, useRef, useState } from 'react'
import {
  Checkbox,
  FormControlLabel,
  MenuItem,
  TextField,
} from '@material-ui/core'
import { useSoundscapeApi } from './api'
import { rangeMax, rangeMin } from './model'
import './soundscapes.css'

const parseNumber = (text, integer) => {
  const normalized = text.trim().replace(',', '.')
  if (!normalized) return null
  const value = Number(normalized)
  return Number.isFinite(value) && (!integer || Number.isInteger(value))
    ? value
    : null
}

export const NumberField = ({
  value,
  onChange,
  min = 0,
  max,
  step = 0.05,
  integer = false,
  onFocus,
  onBlur,
  ...props
}) => {
  const id = useRef(`soundscape-number-${Math.random().toString(36).slice(2)}`)
  const [draft, setDraft] = useState(String(value ?? 0))
  const focused = useRef(false)
  useEffect(() => {
    if (!focused.current) setDraft(String(value ?? 0))
  }, [value])
  return (
    <TextField
      {...props}
      id={id.current}
      type="text"
      value={draft}
      inputProps={{
        min,
        max,
        step,
        inputMode: integer ? 'numeric' : 'decimal',
      }}
      onFocus={(event) => {
        focused.current = true
        onFocus?.(event)
      }}
      onChange={(event) => {
        const text = event.target.value
        setDraft(text)
        const next = parseNumber(text, integer)
        if (next !== null) onChange(next)
      }}
      onBlur={(event) => {
        focused.current = false
        setDraft(String(value ?? 0))
        onBlur?.(event)
      }}
    />
  )
}

export const RangeField = ({
  label,
  value,
  onChange,
  min = 0,
  max,
  step = 0.05,
  disabled = false,
}) => {
  const isRange = Array.isArray(value)
  const [random, setRandom] = useState(isRange)
  useEffect(() => setRandom(isRange), [isRange])
  const minimum = rangeMin(value)
  const maximum = rangeMax(value)
  const update = (nextMin, nextMax) =>
    onChange(random ? [nextMin, nextMax] : nextMin)
  return (
    <div className="range-field">
      <div className="range-field__inputs">
        <NumberField
          label={random ? `${label} min` : label}
          value={minimum}
          min={min}
          max={max}
          step={step}
          disabled={disabled}
          onChange={(next) => update(next, random ? maximum : next)}
        />
        {random && (
          <NumberField
            label={`${label} max`}
            value={maximum}
            min={min}
            max={max}
            step={step}
            disabled={disabled}
            onChange={(next) => update(minimum, next)}
          />
        )}
      </div>
      <FormControlLabel
        control={
          <Checkbox
            checked={random}
            disabled={disabled}
            onChange={(event) => {
              const enabled = event.target.checked
              setRandom(enabled)
              onChange(enabled ? [minimum, maximum] : minimum)
            }}
          />
        }
        label="Range"
      />
    </div>
  )
}

export const OptionalSetting = ({
  label,
  inherited,
  onInheritedChange,
  className = '',
  children,
}) => (
  <div className={`optional-field ${className}`}>
    {children}
    <FormControlLabel
      className="optional-field__inherit"
      control={
        <Checkbox
          checked={inherited}
          onChange={(event) => onInheritedChange(event.target.checked)}
        />
      }
      label={label}
    />
  </div>
)

export const OptionalRangeField = ({
  label,
  value,
  defaultValue,
  onChange,
  inheritLabel = 'Use default',
  ...props
}) => {
  const inherited = value === undefined
  return (
    <OptionalSetting
      label={`${label}: ${inheritLabel}`}
      inherited={inherited}
      onInheritedChange={(useDefault) =>
        onChange(useDefault ? undefined : defaultValue)
      }
    >
      <RangeField
        {...props}
        label={label}
        value={inherited ? defaultValue : value}
        disabled={inherited}
        onChange={onChange}
      />
    </OptionalSetting>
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
    <div className="sound-picker">
      <div className="sound-picker__search">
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
