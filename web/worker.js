import {buildIndex, match} from './matcher.mjs'

let reference
self.onmessage = ({data}) => {
  if (data.image) reference = buildIndex(data.image, data.pieces)
  else self.postMessage(match(reference, data.patch))
}
