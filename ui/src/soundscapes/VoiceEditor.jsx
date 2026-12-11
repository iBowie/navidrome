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
import StopIcon from '@material-ui/icons/Stop'
import { useGetMany } from 'react-admin'
import { EntityPicker } from '../librarydata/EntityPicker'
import {
  NumberField,
  OptionalRangeField,
  OptionalSetting,
  RangeField,
  SoundPicker,
} from './fields'
import { moveItem } from './model'
import './soundscapes.css'

const TriggerFields = ({ voice, update, pool }) => {
  const inherited = voice.trigger === undefined
  const defaultTrigger = {
    initialDelaySeconds: pool?.trigger?.initialDelaySeconds ?? 0,
    intervalSeconds: pool?.trigger?.intervalSeconds ?? 60,
  }
  const trigger = voice.trigger || defaultTrigger
  return (
    <OptionalSetting
      className="optional-field__wide"
      label={`Timing: ${pool?.trigger ? 'Use pool default' : 'Use default'}`}
      inherited={inherited}
      onInheritedChange={(useDefault) =>
        update({ trigger: useDefault ? undefined : defaultTrigger })
      }
    >
      <div className="voice-form__nested-grid">
        <RangeField
          label="Initial delay (seconds)"
          value={trigger.initialDelaySeconds ?? 0}
          disabled={inherited}
          onChange={(initialDelaySeconds) =>
            update({ trigger: { ...trigger, initialDelaySeconds } })
          }
        />
        <RangeField
          label="Interval (seconds)"
          value={trigger.intervalSeconds ?? 60}
          min={0.01}
          disabled={inherited}
          onChange={(intervalSeconds) =>
            update({ trigger: { ...trigger, intervalSeconds } })
          }
        />
      </div>
    </OptionalSetting>
  )
}

const SpatialFields = ({ voice, update, pool }) => {
  const inherited = voice.spatial === undefined
  const defaultSpatial = pool?.spatial || {
    mode: voice.kind === 'ambient' ? 'omni' : 'stereo',
    pan: 0,
  }
  const spatial = voice.spatial || defaultSpatial
  const mode = spatial.mode || (voice.kind === 'ambient' ? 'omni' : 'stereo')
  return (
    <OptionalSetting
      className="optional-field__wide"
      label={`Positioning: ${pool?.spatial ? 'Use pool default' : 'Use default'}`}
      inherited={inherited}
      onInheritedChange={(useDefault) =>
        update({ spatial: useDefault ? undefined : defaultSpatial })
      }
    >
      <div className="voice-form__nested-grid">
        <TextField
          select
          label="Position"
          value={mode}
          disabled={inherited}
          onChange={(event) =>
            update({
              spatial:
                event.target.value === 'omni'
                  ? { mode: 'omni' }
                  : { mode: 'stereo', pan: spatial.pan ?? 0 },
            })
          }
        >
          <MenuItem value="omni">Unmodified stereo / omni</MenuItem>
          <MenuItem value="stereo">Stereo pan</MenuItem>
        </TextField>
        <RangeField
          label="Pan"
          min={-1}
          max={1}
          value={mode === 'stereo' ? (spatial.pan ?? 0) : 0}
          disabled={inherited || mode !== 'stereo'}
          onChange={(pan) =>
            update({ spatial: { ...spatial, mode: 'stereo', pan } })
          }
        />
      </div>
    </OptionalSetting>
  )
}

const ScriptStepOverrides = ({ voice, step, catalog, onChange }) => {
  const pool = catalog.pools.find((item) => item.id === step.sound?.pool)
  return (
    <>
      <OptionalRangeField
        label="Gain override"
        value={step.gain}
        defaultValue={pool?.gain ?? voice.gain ?? 1}
        inheritLabel={
          pool?.gain !== undefined ? 'Use pool default' : 'Use voice default'
        }
        onChange={(gain) => onChange({ gain })}
      />
      <OptionalRangeField
        label="Pitch override"
        value={step.pitch}
        defaultValue={pool?.pitch ?? voice.pitch ?? 1}
        inheritLabel={
          pool?.pitch !== undefined ? 'Use pool default' : 'Use voice default'
        }
        min={0.01}
        onChange={(pitch) => onChange({ pitch })}
      />
      <OptionalRangeField
        label="Pan override"
        value={step.pan}
        defaultValue={pool?.spatial?.pan ?? voice.spatial?.pan ?? 0}
        inheritLabel={
          pool?.spatial?.pan !== undefined
            ? 'Use pool default'
            : 'Use voice default'
        }
        min={-1}
        max={1}
        onChange={(pan) => onChange({ pan })}
      />
    </>
  )
}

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
        <Card
          key={scenarioIndex}
          variant="outlined"
          className="script-scenario"
        >
          <CardContent>
            <div className="script-scenario__header">
              <TextField
                label="Scenario name"
                value={scenario.name}
                onChange={(event) =>
                  updateScenario(scenarioIndex, { name: event.target.value })
                }
              />
              <NumberField
                label="Weight"
                value={scenario.weight ?? 1}
                min={0.01}
                onChange={(weight) => updateScenario(scenarioIndex, { weight })}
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
              <div key={stepIndex} className="script-step">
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
                    <ScriptStepOverrides
                      voice={voice}
                      step={step}
                      catalog={catalog}
                      onChange={(patch) =>
                        updateStep(scenarioIndex, stepIndex, patch)
                      }
                    />
                  </>
                )}
                <div className="script-step__actions">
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
          className="music-track"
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
      <div className="music-editor__add">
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
      <div className="music-editor__add">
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
      <div className="voice-form__grid music-editor__settings">
        <TextField
          select
          label="Order"
          value={voice.order || 'sequential'}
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
  onStopPreview,
  previewing,
  errors,
}) => {
  const [advanced, setAdvanced] = useState(false)
  const [json, setJson] = useState('')
  const [jsonError, setJsonError] = useState('')
  const update = (patch) => onChange(index, { ...voice, ...patch })
  const prefix = `voice-${index}`
  const pool = catalog.pools.find((item) => item.id === voice.sound?.pool)
  return (
    <Card className="voice-editor">
      <CardContent>
        <div className="voice-editor__header">
          <TextField
            className="voice-editor__key"
            label="Display name"
            value={voice.name || ''}
            helperText="Listener-facing name; leave empty to use the key"
            onChange={(event) => update({ name: event.target.value })}
          />
          <TextField
            className="voice-editor__key"
            label="Stable voice key"
            required
            value={voice.key}
            error={!!errors[`${prefix}-key`]}
            helperText={
              errors[`${prefix}-key`] ||
              'Stable identity used when scene changes are applied'
            }
            onChange={(event) => update({ key: event.target.value })}
          />
          <div className="voice-editor__actions">
            <IconButton
              aria-label={
                previewing
                  ? `Stop preview ${voice.key}`
                  : `Preview ${voice.key}`
              }
              onClick={() =>
                previewing ? onStopPreview() : onPreview(voice.key)
              }
            >
              {previewing ? <StopIcon /> : <PlayArrowIcon />}
            </IconButton>
            <IconButton
              aria-label={`Delete ${voice.key}`}
              onClick={() => onRemove(index)}
            >
              <DeleteIcon />
            </IconButton>
          </div>
        </div>
        {errors[prefix] && <p role="alert">{errors[prefix]}</p>}
        {['ambient', 'oneShot'].includes(voice.kind) && (
          <section className="voice-form__section">
            <h3>Sound</h3>
            <SoundPicker
              catalog={catalog}
              value={voice.sound}
              onChange={(sound) => update({ sound })}
              error={errors[`${prefix}-sound`]}
            />
          </section>
        )}
        <section className="voice-form__section">
          <h3>Mix and timing</h3>
          <div className="voice-form__grid">
            <OptionalRangeField
              label="Gain"
              value={voice.gain}
              defaultValue={pool?.gain ?? 1}
              inheritLabel={
                pool?.gain !== undefined ? 'Use pool default' : 'Use default'
              }
              onChange={(gain) => update({ gain })}
            />
            {voice.kind !== 'music' && (
              <SpatialFields
                voice={voice}
                update={update}
                pool={voice.kind === 'ambient' ? null : pool}
              />
            )}
            {['oneShot', 'script'].includes(voice.kind) && (
              <>
                <OptionalRangeField
                  label="Pitch"
                  value={voice.pitch}
                  defaultValue={pool?.pitch ?? 1}
                  inheritLabel={
                    pool?.pitch !== undefined
                      ? 'Use pool default'
                      : 'Use default'
                  }
                  min={0.01}
                  onChange={(pitch) => update({ pitch })}
                />
                <TriggerFields voice={voice} update={update} pool={pool} />
              </>
            )}
          </div>
          {voice.kind === 'oneShot' && (
            <div className="voice-form__grid music-editor__settings">
              <NumberField
                integer
                label="Maximum concurrent sounds"
                value={voice.maxConcurrent ?? 1}
                min={1}
                max={64}
                step={1}
                onChange={(maxConcurrent) => update({ maxConcurrent })}
              />
              <TextField
                select
                label="Overlap"
                value={voice.overlap || 'skip'}
                onChange={(event) => update({ overlap: event.target.value })}
              >
                <MenuItem value="skip">Skip new event</MenuItem>
                <MenuItem value="replace">Replace oldest event</MenuItem>
              </TextField>
            </div>
          )}
          {['oneShot', 'music'].includes(voice.kind) && (
            <div className="voice-form__options">
              <FormControlLabel
                control={
                  <Checkbox
                    checked={!!voice.avoidImmediateRepeat}
                    onChange={(event) =>
                      update({ avoidImmediateRepeat: event.target.checked })
                    }
                  />
                }
                label={voice.kind === 'music' ? 'Play every track before repeating (shuffle)' : 'Avoid immediate repeats'}
              />
            </div>
          )}
        </section>
        {voice.kind === 'script' && (
          <section className="voice-form__section">
            <h3>Scenarios</h3>
            <TextField
              select
              label="Pan scope"
              value={voice.positionScope || 'sequence'}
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
          </section>
        )}
        {voice.kind === 'music' && (
          <section className="voice-form__section">
            <h3>Music tracks</h3>
            <MusicEditor
              voice={voice}
              update={update}
              catalog={catalog}
              error={errors[`${prefix}-tracks`]}
            />
          </section>
        )}
        <section className="voice-form__section">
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
        </section>
      </CardContent>
    </Card>
  )
}

export default VoiceEditor
