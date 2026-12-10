import React, { useState } from 'react'
import {
  Button,
  Card,
  CardContent,
  Checkbox,
  FormControlLabel,
  IconButton,
  MenuItem,
  TextField,
} from '@material-ui/core'
import ArrowDownwardIcon from '@material-ui/icons/ArrowDownward'
import ArrowUpwardIcon from '@material-ui/icons/ArrowUpward'
import DeleteIcon from '@material-ui/icons/Delete'
import PlayArrowIcon from '@material-ui/icons/PlayArrow'
import { useGetMany } from 'react-admin'
import { EntityPicker } from '../librarydata/EntityPicker'
import { RangeField, SoundPicker } from './fields'
import { moveItem } from './model'

const TriggerFields = ({ voice, update }) => (
  <>
    <RangeField
      label="Initial delay (seconds)"
      value={voice.trigger?.initialDelaySeconds ?? 0}
      onChange={(initialDelaySeconds) =>
        update({ trigger: { ...voice.trigger, initialDelaySeconds } })
      }
    />
    <RangeField
      label="Interval (seconds)"
      value={voice.trigger?.intervalSeconds ?? 60}
      min={0.01}
      onChange={(intervalSeconds) =>
        update({ trigger: { ...voice.trigger, intervalSeconds } })
      }
    />
  </>
)

const SpatialFields = ({ voice, update }) => (
  <>
    <TextField
      select
      label="Position"
      value={voice.spatial?.mode || 'omni'}
      onChange={(event) =>
        update({
          spatial:
            event.target.value === 'omni'
              ? { mode: 'omni' }
              : { mode: 'stereo', pan: voice.spatial?.pan || 0 },
        })
      }
    >
      <MenuItem value="omni">Unmodified stereo / omni</MenuItem>
      <MenuItem value="stereo">Stereo pan</MenuItem>
    </TextField>
    {voice.spatial?.mode === 'stereo' && (
      <RangeField
        label="Pan"
        min={-1}
        max={1}
        value={voice.spatial.pan ?? 0}
        onChange={(pan) => update({ spatial: { ...voice.spatial, pan } })}
      />
    )}
  </>
)

const ScriptEditor = ({ voice, update, catalog, errors, prefix }) => {
  const updateScenario = (index, patch) =>
    update({
      scenarios: voice.scenarios.map((scenario, scenarioIndex) =>
        scenarioIndex === index ? { ...scenario, ...patch } : scenario,
      ),
    })
  const updateStep = (scenarioIndex, stepIndex, patch) => {
    const scenario = voice.scenarios[scenarioIndex]
    updateScenario(scenarioIndex, {
      steps: scenario.steps.map((step, index) =>
        index === stepIndex ? { ...step, ...patch } : step,
      ),
    })
  }
  return (
    <div>
      {voice.scenarios.map((scenario, scenarioIndex) => (
        <Card key={scenarioIndex} variant="outlined" style={{ marginTop: 12 }}>
          <CardContent>
            <div style={{ display: 'flex', gap: 12 }}>
              <TextField
                label="Scenario name"
                value={scenario.name}
                onChange={(event) =>
                  updateScenario(scenarioIndex, { name: event.target.value })
                }
              />
              <TextField
                type="number"
                label="Weight"
                value={scenario.weight}
                inputProps={{ min: 0.01 }}
                onChange={(event) =>
                  updateScenario(scenarioIndex, {
                    weight: Number(event.target.value),
                  })
                }
              />
              <IconButton
                aria-label="Delete scenario"
                onClick={() =>
                  update({
                    scenarios: voice.scenarios.filter(
                      (_, index) => index !== scenarioIndex,
                    ),
                  })
                }
              >
                <DeleteIcon />
              </IconButton>
            </div>
            {errors[`${prefix}-scenario-${scenarioIndex}`] && (
              <p role="alert">
                {errors[`${prefix}-scenario-${scenarioIndex}`]}
              </p>
            )}
            {scenario.steps.map((step, stepIndex) => (
              <div
                key={stepIndex}
                style={{
                  display: 'flex',
                  flexWrap: 'wrap',
                  gap: 12,
                  marginTop: 16,
                  alignItems: 'center',
                }}
              >
                <TextField
                  select
                  label="Operation"
                  value={
                    step.type === 'delay'
                      ? 'delay'
                      : step.waitUntilEnded
                        ? 'play'
                        : 'continue'
                  }
                  onChange={(event) => {
                    if (event.target.value === 'delay') {
                      updateStep(scenarioIndex, stepIndex, {
                        type: 'delay',
                        seconds: 1,
                        sound: undefined,
                      })
                    } else {
                      updateStep(scenarioIndex, stepIndex, {
                        type: 'play',
                        waitUntilEnded: event.target.value === 'play',
                        seconds: undefined,
                      })
                    }
                  }}
                >
                  <MenuItem value="play">Play</MenuItem>
                  <MenuItem value="continue">Play and continue</MenuItem>
                  <MenuItem value="delay">Delay</MenuItem>
                </TextField>
                {step.type === 'delay' ? (
                  <RangeField
                    label="Delay (seconds)"
                    value={step.seconds}
                    onChange={(seconds) =>
                      updateStep(scenarioIndex, stepIndex, { seconds })
                    }
                  />
                ) : (
                  <>
                    <SoundPicker
                      catalog={catalog}
                      value={step.sound}
                      onChange={(sound) =>
                        updateStep(scenarioIndex, stepIndex, { sound })
                      }
                      error={
                        errors[
                          `${prefix}-scenario-${scenarioIndex}-step-${stepIndex}`
                        ]
                      }
                    />
                    <RangeField
                      label="Gain override"
                      value={step.gain ?? voice.gain}
                      onChange={(gain) =>
                        updateStep(scenarioIndex, stepIndex, { gain })
                      }
                    />
                    <RangeField
                      label="Pitch override"
                      value={step.pitch ?? voice.pitch}
                      min={0.01}
                      onChange={(pitch) =>
                        updateStep(scenarioIndex, stepIndex, { pitch })
                      }
                    />
                  </>
                )}
                <IconButton
                  aria-label="Move step up"
                  disabled={stepIndex === 0}
                  onClick={() =>
                    updateScenario(scenarioIndex, {
                      steps: moveItem(scenario.steps, stepIndex, -1),
                    })
                  }
                >
                  <ArrowUpwardIcon />
                </IconButton>
                <IconButton
                  aria-label="Move step down"
                  disabled={stepIndex === scenario.steps.length - 1}
                  onClick={() =>
                    updateScenario(scenarioIndex, {
                      steps: moveItem(scenario.steps, stepIndex, 1),
                    })
                  }
                >
                  <ArrowDownwardIcon />
                </IconButton>
                <IconButton
                  aria-label="Delete step"
                  onClick={() =>
                    updateScenario(scenarioIndex, {
                      steps: scenario.steps.filter(
                        (_, index) => index !== stepIndex,
                      ),
                    })
                  }
                >
                  <DeleteIcon />
                </IconButton>
              </div>
            ))}
            <Button
              onClick={() =>
                updateScenario(scenarioIndex, {
                  steps: [
                    ...scenario.steps,
                    { type: 'play', waitUntilEnded: true },
                  ],
                })
              }
            >
              Add step
            </Button>
          </CardContent>
        </Card>
      ))}
      <Button
        onClick={() =>
          update({
            scenarios: [
              ...voice.scenarios,
              {
                name: `Scenario ${voice.scenarios.length + 1}`,
                weight: 1,
                steps: [{ type: 'delay', seconds: 1 }],
              },
            ],
          })
        }
      >
        Add scenario
      </Button>
    </div>
  )
}

const MusicEditor = ({ voice, update, catalog, error }) => {
  const [asset, setAsset] = useState(null)
  const { data: songs } = useGetMany(
    'song',
    voice.tracks.filter((track) => track.song).map((track) => track.song),
  )
  const name = (track) => {
    if (track.song) {
      const song = (songs || []).find((song) => song?.id === track.song)
      return song
        ? `${song.title} — ${song.artist}`
        : `Navidrome song: ${track.song}`
    }
    return (
      catalog.assets.find((asset) => asset.id === track.asset)?.name ||
      track.asset
    )
  }
  return (
    <div>
      {voice.tracks.map((track, index) => (
        <div
          key={`${track.asset || track.song}-${index}`}
          style={{ display: 'flex', alignItems: 'center', gap: 8 }}
        >
          <span style={{ flex: 1 }}>
            {index + 1}. {name(track)}
          </span>
          <IconButton
            aria-label="Move track up"
            disabled={index === 0}
            onClick={() =>
              update({ tracks: moveItem(voice.tracks, index, -1) })
            }
          >
            <ArrowUpwardIcon />
          </IconButton>
          <IconButton
            aria-label="Move track down"
            disabled={index === voice.tracks.length - 1}
            onClick={() => update({ tracks: moveItem(voice.tracks, index, 1) })}
          >
            <ArrowDownwardIcon />
          </IconButton>
          <IconButton
            aria-label="Delete track"
            onClick={() =>
              update({ tracks: voice.tracks.filter((_, n) => n !== index) })
            }
          >
            <DeleteIcon />
          </IconButton>
        </div>
      ))}
      {error && <p role="alert">{error}</p>}
      <div
        style={{
          display: 'flex',
          gap: 12,
          alignItems: 'flex-end',
          marginTop: 12,
        }}
      >
        <SoundPicker
          catalog={catalog}
          allowPools={false}
          value={asset}
          onChange={setAsset}
          label="Shared music asset"
        />
        <Button
          disabled={!asset}
          onClick={() => {
            update({ tracks: [...voice.tracks, asset] })
            setAsset(null)
          }}
        >
          Add asset
        </Button>
      </div>
      <div
        style={{
          display: 'flex',
          gap: 12,
          alignItems: 'flex-end',
          marginTop: 12,
        }}
      >
        <EntityPicker
          resource="song"
          label="Navidrome song"
          value={null}
          onPick={(song) => {
            if (!song) return
            update({ tracks: [...voice.tracks, { song: song.id }] })
          }}
        />
      </div>
      <TextField
        select
        label="Order"
        value={voice.order}
        onChange={(event) => update({ order: event.target.value })}
      >
        <MenuItem value="sequential">Sequential</MenuItem>
        <MenuItem value="shuffle">Shuffle</MenuItem>
      </TextField>
      <RangeField
        label="Gap (seconds)"
        value={voice.gapSeconds ?? 0}
        onChange={(gapSeconds) => update({ gapSeconds })}
      />
      <RangeField
        label="Fade (seconds)"
        value={voice.fadeSeconds ?? 0}
        onChange={(fadeSeconds) => update({ fadeSeconds })}
      />
    </div>
  )
}

const VoiceEditor = ({
  voice,
  index,
  onChange,
  onRemove,
  catalog,
  onPreview,
  errors,
}) => {
  const [advanced, setAdvanced] = useState(false)
  const [json, setJson] = useState('')
  const [jsonError, setJsonError] = useState('')
  const update = (patch) => onChange(index, { ...voice, ...patch })
  const prefix = `voice-${index}`
  return (
    <Card variant="outlined" style={{ marginTop: 12 }}>
      <CardContent>
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            gap: 12,
            alignItems: 'center',
          }}
        >
          <TextField
            label="Stable voice key"
            required
            value={voice.key}
            error={!!errors[`${prefix}-key`]}
            helperText={errors[`${prefix}-key`]}
            onChange={(event) => update({ key: event.target.value })}
          />
          <IconButton
            aria-label={`Preview ${voice.key}`}
            onClick={() => onPreview(voice.key)}
          >
            <PlayArrowIcon />
          </IconButton>
          <IconButton
            aria-label={`Delete ${voice.key}`}
            onClick={() => onRemove(index)}
          >
            <DeleteIcon />
          </IconButton>
        </div>
        {errors[prefix] && <p role="alert">{errors[prefix]}</p>}
        {['ambient', 'oneShot'].includes(voice.kind) && (
          <SoundPicker
            catalog={catalog}
            value={voice.sound}
            onChange={(sound) => update({ sound })}
            error={errors[`${prefix}-sound`]}
          />
        )}
        <div
          style={{ display: 'flex', flexWrap: 'wrap', gap: 16, marginTop: 12 }}
        >
          <RangeField
            label="Gain"
            value={voice.gain ?? 1}
            onChange={(gain) => update({ gain })}
          />
          {voice.kind !== 'music' && (
            <SpatialFields voice={voice} update={update} />
          )}
          {['oneShot', 'script'].includes(voice.kind) && (
            <>
              <RangeField
                label="Pitch"
                value={voice.pitch ?? 1}
                min={0.01}
                onChange={(pitch) => update({ pitch })}
              />
              <TriggerFields voice={voice} update={update} />
            </>
          )}
        </div>
        {voice.kind === 'oneShot' && (
          <>
            <TextField
              type="number"
              label="Maximum concurrent sounds"
              value={voice.maxConcurrent}
              inputProps={{ min: 1, max: 64 }}
              onChange={(event) =>
                update({ maxConcurrent: Number(event.target.value) })
              }
            />
            <TextField
              select
              label="Overlap"
              value={voice.overlap}
              onChange={(event) => update({ overlap: event.target.value })}
            >
              <MenuItem value="skip">Skip new event</MenuItem>
              <MenuItem value="replace">Replace oldest event</MenuItem>
            </TextField>
          </>
        )}
        {voice.kind === 'script' && (
          <>
            <TextField
              select
              label="Pan scope"
              value={voice.positionScope}
              onChange={(event) =>
                update({ positionScope: event.target.value })
              }
            >
              <MenuItem value="sequence">
                Retain for the whole sequence
              </MenuItem>
              <MenuItem value="step">Draw independently for each step</MenuItem>
            </TextField>
            <ScriptEditor
              voice={voice}
              update={update}
              catalog={catalog}
              errors={errors}
              prefix={prefix}
            />
          </>
        )}
        {voice.kind === 'music' && (
          <MusicEditor
            voice={voice}
            update={update}
            catalog={catalog}
            error={errors[`${prefix}-tracks`]}
          />
        )}
        {['oneShot', 'music'].includes(voice.kind) && (
          <FormControlLabel
            control={
              <Checkbox
                checked={!!voice.avoidImmediateRepeat}
                onChange={(event) =>
                  update({ avoidImmediateRepeat: event.target.checked })
                }
              />
            }
            label="Avoid immediate repeats"
          />
        )}
        <Button
          onClick={() => {
            setAdvanced(!advanced)
            setJson(JSON.stringify(voice, null, 2))
          }}
        >
          Advanced JSON
        </Button>
        {advanced && (
          <div>
            <TextField
              fullWidth
              multiline
              minRows={8}
              label="Voice JSON"
              value={json}
              onChange={(event) => setJson(event.target.value)}
            />
            {jsonError && <p role="alert">{jsonError}</p>}
            <Button
              onClick={() => {
                try {
                  const parsed = JSON.parse(json)
                  onChange(index, parsed)
                  setJsonError('')
                } catch (error) {
                  setJsonError(error.message)
                }
              }}
            >
              Apply JSON
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  )
}

export default VoiceEditor
