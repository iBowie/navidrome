import React, { useState } from 'react'
import {
  Button,
  Card,
  CardContent,
  CardHeader,
  IconButton,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  TextField,
} from '@material-ui/core'
import ArrowDownwardIcon from '@material-ui/icons/ArrowDownward'
import ArrowUpwardIcon from '@material-ui/icons/ArrowUpward'
import DeleteIcon from '@material-ui/icons/Delete'
import PlayArrowIcon from '@material-ui/icons/PlayArrow'
import { RangeField, SoundPicker, TagsField } from './fields'
import { moveItem } from './model'

const PoolEditor = ({
  pool,
  assets,
  onChange,
  onSave,
  onPreview,
  saving,
  error,
}) => {
  const [defaults, setDefaults] = useState(false)
  const [variant, setVariant] = useState(null)
  if (!pool) return null
  const update = (patch) => onChange({ ...pool, ...patch })
  const updateAsset = (index, patch) =>
    update({
      assets: pool.assets.map((item, itemIndex) =>
        itemIndex === index ? { ...item, ...patch } : item,
      ),
    })
  const assetName = (id) => assets.find((asset) => asset.id === id)?.name || id
  return (
    <Card>
      <CardHeader
        title={pool.id ? `Edit pool: ${pool.name}` : 'New pool'}
        action={
          <Button
            variant="contained"
            color="primary"
            disabled={saving || !pool.name?.trim() || pool.assets.length === 0}
            onClick={onSave}
          >
            {saving ? 'Saving…' : 'Save pool'}
          </Button>
        }
      />
      <CardContent>
        {error && <p role="alert">{error}</p>}
        <TextField
          fullWidth
          required
          label="Pool name"
          value={pool.name}
          onChange={(event) => update({ name: event.target.value })}
        />
        <TextField
          fullWidth
          multiline
          label="Description"
          value={pool.description || ''}
          onChange={(event) => update({ description: event.target.value })}
        />
        <TagsField
          suggestions={assets.flatMap((asset) => asset.tags || [])}
          value={pool.tags}
          onChange={(tags) => update({ tags })}
        />
        <Table size="small">
          <TableHead>
            <TableRow>
              <TableCell>Variant</TableCell>
              <TableCell>Weight</TableCell>
              <TableCell>Preview</TableCell>
              <TableCell>Order</TableCell>
              <TableCell />
            </TableRow>
          </TableHead>
          <TableBody>
            {pool.assets.map((item, index) => (
              <TableRow key={`${item.asset}-${index}`}>
                <TableCell>{assetName(item.asset)}</TableCell>
                <TableCell>
                  <TextField
                    type="number"
                    label="Weight"
                    value={item.weight}
                    inputProps={{ min: 0.01, step: 0.1 }}
                    onChange={(event) =>
                      updateAsset(index, { weight: Number(event.target.value) })
                    }
                  />
                </TableCell>
                <TableCell>
                  <IconButton
                    aria-label={`Preview ${assetName(item.asset)}`}
                    onClick={() => onPreview(item.asset)}
                  >
                    <PlayArrowIcon />
                  </IconButton>
                </TableCell>
                <TableCell>
                  <IconButton
                    aria-label="Move variant up"
                    disabled={index === 0}
                    onClick={() =>
                      update({ assets: moveItem(pool.assets, index, -1) })
                    }
                  >
                    <ArrowUpwardIcon />
                  </IconButton>
                  <IconButton
                    aria-label="Move variant down"
                    disabled={index === pool.assets.length - 1}
                    onClick={() =>
                      update({ assets: moveItem(pool.assets, index, 1) })
                    }
                  >
                    <ArrowDownwardIcon />
                  </IconButton>
                </TableCell>
                <TableCell>
                  <IconButton
                    aria-label="Remove variant"
                    onClick={() =>
                      update({
                        assets: pool.assets.filter((_, n) => n !== index),
                      })
                    }
                  >
                    <DeleteIcon />
                  </IconButton>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        {pool.assets.length === 0 && (
          <p role="status">
            Add at least one sound variant before saving the pool.
          </p>
        )}
        <div style={{ display: 'flex', alignItems: 'flex-end', gap: 12 }}>
          <SoundPicker
            catalog={{ assets, pools: [] }}
            allowPools={false}
            value={variant}
            onChange={setVariant}
            label="Sound variant"
          />
          <Button
            disabled={!variant}
            onClick={() => {
              update({
                assets: [...pool.assets, { asset: variant.asset, weight: 1 }],
              })
              setVariant(null)
            }}
          >
            Add variant
          </Button>
        </div>
        <Button onClick={() => setDefaults(!defaults)}>
          Default voice settings
        </Button>
        {defaults && (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16 }}>
            <RangeField
              label="Gain"
              value={pool.gain ?? 1}
              onChange={(gain) => update({ gain })}
            />
            <RangeField
              label="Pitch"
              value={pool.pitch ?? 1}
              min={0.01}
              onChange={(pitch) => update({ pitch })}
            />
            <RangeField
              label="Initial delay"
              value={pool.trigger?.initialDelaySeconds ?? 0}
              onChange={(initialDelaySeconds) =>
                update({ trigger: { ...pool.trigger, initialDelaySeconds } })
              }
            />
            <RangeField
              label="Interval"
              value={pool.trigger?.intervalSeconds ?? 60}
              min={0.01}
              onChange={(intervalSeconds) =>
                update({ trigger: { ...pool.trigger, intervalSeconds } })
              }
            />
          </div>
        )}
      </CardContent>
    </Card>
  )
}

export default PoolEditor
