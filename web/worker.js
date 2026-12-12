import {buildIndex, liveMatcher, match} from './matcher.mjs'

let reference, track
self.onmessage = ({data}) => {
  if (data.image) {
    reference = buildIndex(data.image, data.pieces)
    track = liveMatcher(reference)
  } else if (data.reset) {
    track = liveMatcher(reference)
  } else {
    self.postMessage(data.live ? track(data.patch) : match(reference, data.patch))
  }
}
