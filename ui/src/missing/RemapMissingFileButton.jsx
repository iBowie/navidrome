import React, { useState } from 'react'
import FindReplaceIcon from '@material-ui/icons/FindReplace'
import { Button } from 'react-admin'
import RemapMissingFileDialog from './RemapMissingFileDialog.jsx'

const RemapMissingFileButton = ({ record }) => {
  const [open, setOpen] = useState(false)

  if (!record) {
    return null
  }

  const handleOpen = (e) => {
    e.stopPropagation()
    setOpen(true)
  }

  return (
    <>
      <Button label="resources.missing.actions.remap" onClick={handleOpen}>
        <FindReplaceIcon />
      </Button>
      {open && (
        <RemapMissingFileDialog
          record={record}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  )
}

export default RemapMissingFileButton
