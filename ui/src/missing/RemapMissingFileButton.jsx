import React, { useState } from 'react'
import FindReplaceIcon from '@material-ui/icons/FindReplace'
import {
  Button as RaButton,
  useDataProvider,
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
  Typography,
  makeStyles,
} from '@material-ui/core'
import { EntityPicker } from '../librarydata/EntityPicker'

const useStyles = makeStyles((theme) => ({
  path: {
    wordBreak: 'break-all',
    marginBottom: theme.spacing(2),
  },
  warning: {
    marginTop: theme.spacing(2),
    color: theme.palette.text.secondary,
  },
}))

const RemapMissingFileButton = ({ record }) => {
  const classes = useStyles()
  const translate = useTranslate()
  const notify = useNotify()
  const refresh = useRefresh()
  const dataProvider = useDataProvider()
  const [open, setOpen] = useState(false)
  const [target, setTarget] = useState(null)
  const [busy, setBusy] = useState(false)

  if (!record) {
    return null
  }

  const handleOpen = (e) => {
    e.stopPropagation()
    setTarget(null)
    setOpen(true)
  }
  const handleClose = () => setOpen(false)
  const handleRemap = () => {
    setBusy(true)
    dataProvider
      .remapMissingFile(record.id, target.id)
      .then(() => {
        notify('resources.missing.notifications.remapped')
        setOpen(false)
        refresh()
      })
      .catch((error) => notify(`Error: ${error.message}`, { type: 'warning' }))
      .finally(() => setBusy(false))
  }

  return (
    <>
      <RaButton label="resources.missing.actions.remap" onClick={handleOpen}>
        <FindReplaceIcon />
      </RaButton>
      <Dialog open={open} onClose={handleClose} fullWidth maxWidth={'sm'}>
        <DialogTitle>{translate('resources.missing.remap.title')}</DialogTitle>
        <DialogContent>
          <Typography variant={'body2'} className={classes.path}>
            {translate('resources.missing.remap.missing_path')}: {record.path}
          </Typography>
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
          <Button onClick={handleClose} color="primary">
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
    </>
  )
}

export default RemapMissingFileButton
