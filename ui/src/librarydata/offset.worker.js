import { findOffset } from './findOffset'

self.onmessage = ({ data: { from, to, rate } }) => {
  self.postMessage(findOffset(from, to, rate))
}
