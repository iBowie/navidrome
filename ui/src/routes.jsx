import React from 'react'
import { libraryPages } from './librarydata/pages'
import { Redirect, Route } from 'react-router-dom'
import Personal from './personal/Personal'
import LibraryData from './librarydata/LibraryData'
import Soundscapes from './soundscapes/Soundscapes'

const routes = [
  <Route exact path="/personal" render={() => <Personal />} key={'personal'} />,
  <Route
    exact
    path="/librarydata"
    render={() => <Redirect to={`/librarydata/${libraryPages[0].id}`} />}
    key={'librarydata'}
  />,
  ...libraryPages.map(({ id }) => (
    <Route
      exact
      key={`librarydata-${id}`}
      path={`/librarydata/${id}`}
      render={() => <LibraryData key={id} page={id} />}
    />
  )),
  <Route
    exact
    path="/soundscapes/library"
    render={() => <Soundscapes library />}
    key={'soundscape-library'}
  />,
  <Route
    exact
    path="/soundscapes/scene/:id"
    render={({ match }) => <Soundscapes sceneId={match.params.id} />}
    key={'soundscape-editor'}
  />,
  <Route
    exact
    path="/soundscapes"
    render={() => <Soundscapes />}
    key={'soundscapes'}
  />,
]

export default routes
