import React, { useState } from 'react'
import {
  useDataProvider,
  useGetList,
  useNotify,
  useRefresh,
  useTranslate,
} from 'react-admin'
import {
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  List,
  ListItem,
  ListItemText,
  Typography,
  makeStyles,
} from '@material-ui/core'
import { EntityPicker } from '../librarydata/EntityPicker'

const useStyles = makeStyles((theme) => ({
  path: {
    wordBreak: 'break-all',
    marginBottom: theme.spacing(2),
  },
  suggestions: {
    marginBottom: theme.spacing(1),
  },
  warning: {
    marginTop: theme.spacing(2),
    color: theme.palette.text.secondary,
  },
}))

const basename = (path) =>
  (path || '')
    .split(/[\\/]/)
    .pop()
    .replace(/\.[^.]+$/, '')

const Suggestions = ({ query, target, onPick }) => {
  const classes = useStyles()
  const translate = useTranslate()
  const { ids, data, loaded } = useGetList(
    'song',
    { page: 1, perPage: 6 },
    { field: 'title', order: 'ASC' },
    { title: query, missing: false },
  )
  const matches = (ids || []).map((id) => data[id]).filter(Boolean)
  if (!loaded || matches.length === 0) {
    return null
  }
  return (
    <div className={classes.suggestions}>
      <Typography variant={'subtitle2'}>
        {translate('resources.missing.remap.suggestions')}
      </Typography>
      <List dense>
        {matches.map((song) => (
          <ListItem
            button
            key={song.id}
            selected={target?.id === song.id}
            onClick={() => onPick(song)}
          >
            <ListItemText
              primary={song.title}
              secondary={`${song.artist} — ${song.path}`}
            />
          </ListItem>
        ))}
      </List>
    </div>
  )
}

const RemapMissingFileDialog = ({ record, onClose }) => {
  const classes = useStyles()
  const translate = useTranslate()
  const notify = useNotify()
  const refresh = useRefresh()
  const dataProvider = useDataProvider()
  const [target, setTarget] = useState(null)
  const [busy, setBusy] = useState(false)

  const suggestionQuery = (record.title || basename(record.path)).trim()

  const handleRemap = () => {
    setBusy(true)
    dataProvider
      .remapMissingFile(record.id, target.id)
      .then(() => {
        notify('resources.missing.notifications.remapped')
        refresh()
        onClose()
      })
      .catch((error) => notify(`Error: ${error.message}`, { type: 'warning' }))
      .finally(() => setBusy(false))
  }

  return (
    <Dialog open onClose={onClose} fullWidth maxWidth={'sm'}>
      <DialogTitle>{translate('resources.missing.remap.title')}</DialogTitle>
      <DialogContent>
        <Typography variant={'body2'} className={classes.path}>
          {translate('resources.missing.remap.missing_path')}: {record.path}
        </Typography>
        {suggestionQuery && (
          <Suggestions
            query={suggestionQuery}
            target={target}
            onPick={setTarget}
          />
        )}
        <EntityPicker
          resource={'song'}
          label={translate('resources.missing.remap.select_target')}
          value={target}
          onPick={setTarget}
          excludeId={record.id}
          filter={{ missing: false }}
          getSecondary={(song) => song.path}
        />
        <Typography variant={'body2'} className={classes.warning}>
          {translate('resources.missing.remap.warning')}
        </Typography>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} color="primary">
          {translate('ra.action.cancel')}
        </Button>
        <Button
          onClick={handleRemap}
          color="primary"
          disabled={!target || busy}
          data-testid="missing-remap"
        >
          {translate('resources.missing.remap.submit')}
        </Button>
      </DialogActions>
    </Dialog>
  )
}

export default RemapMissingFileDialog
