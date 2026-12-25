import React from 'react'
import { Card, CardContent, IconButton } from '@material-ui/core'
import AddIcon from '@material-ui/icons/Add'
import { voiceKinds } from './model'

const voiceTree = (entries) => {
  const root = { groups: new Map(), voices: [] }
  entries.forEach(({ voice, index }) => {
    const parts = (voice.key || 'Unnamed voice').split('.').filter(Boolean)
    let node = root
    parts.slice(0, -1).forEach((part) => {
      if (!node.groups.has(part)) {
        node.groups.set(part, { groups: new Map(), voices: [] })
      }
      node = node.groups.get(part)
    })
    node.voices.push({ voice, index, label: parts[parts.length - 1] })
  })
  return root
}

const VoiceGroup = ({ name, node, selectedIndex, onSelect }) => (
  <details open>
    <summary>{name}</summary>
    <div className="voice-tree__leaves">
      {[...node.groups.entries()].map(([childName, child]) => (
        <VoiceGroup
          key={childName}
          name={childName}
          node={child}
          selectedIndex={selectedIndex}
          onSelect={onSelect}
        />
      ))}
      {node.voices.map(({ voice, index, label }) => (
        <button
          type="button"
          className="voice-tree__leaf"
          key={index}
          title={voice.key}
          aria-label={`Edit ${voice.name || voice.key || 'unnamed voice'}`}
          aria-pressed={selectedIndex === index}
          onClick={() => onSelect(index)}
        >
          {voice.name || label || 'Unnamed voice'}
        </button>
      ))}
    </div>
  </details>
)

const VoiceTree = ({ voices, selectedIndex, onSelect, onAdd }) => (
  <Card className="voice-tree" component="aside" aria-label="Soundscape voices">
    <CardContent>
      <h2>Voices</h2>
      <p className="voice-tree__hint">
        {voices.length} {voices.length === 1 ? 'voice' : 'voices'} · Select one
        to edit
      </p>
      {voiceKinds.map(([kind, label]) => {
        const kindVoices = voices
          .map((voice, index) => ({ voice, index }))
          .filter(({ voice }) => voice.kind === kind)
        const tree = voiceTree(kindVoices)
        return (
          <section className="voice-tree__kind" key={kind}>
            <div className="voice-tree__kind-header">
              <span>
                {label} · {kindVoices.length}
              </span>
              <IconButton
                size="small"
                aria-label={`Add ${label.toLowerCase()} voice`}
                onClick={() => onAdd(kind)}
              >
                <AddIcon />
              </IconButton>
            </div>
            {kindVoices.length === 0 ? (
              <small className="voice-tree__empty">No voices yet</small>
            ) : (
              [...tree.groups.entries()].map(([name, node]) => (
                <VoiceGroup
                  key={name}
                  name={name}
                  node={node}
                  selectedIndex={selectedIndex}
                  onSelect={onSelect}
                />
              ))
            )}
            {tree.voices.map(({ voice, index, label }) => (
              <button
                type="button"
                className="voice-tree__leaf"
                key={index}
                title={voice.key}
                aria-label={`Edit ${voice.name || voice.key || 'unnamed voice'}`}
                aria-pressed={selectedIndex === index}
                onClick={() => onSelect(index)}
              >
                {voice.name || label || 'Unnamed voice'}
              </button>
            ))}
          </section>
        )
      })}
    </CardContent>
  </Card>
)

export default VoiceTree
