import {normalizePiece} from './foreground.mjs'

function features(image, step) {
  const width = Math.floor(image.width / step), height = Math.floor(image.height / step)
  const data = new Int16Array(width * height * 3)
  for (let row = 0; row < height; row++) {
    for (let column = 0; column < width; column++) {
      let red = 0, green = 0, blue = 0
      for (let vertical = 0; vertical < step; vertical++) {
        let offset = ((row * step + vertical) * image.width + column * step) * 4
        for (let horizontal = 0; horizontal < step; horizontal++, offset += 4) {
          red += image.data[offset]
          green += image.data[offset + 1]
          blue += image.data[offset + 2]
        }
      }
      const area = step * step, index = (row * width + column) * 3
      data[index] = (red + 2 * green + blue) / (4 * area)
      data[index + 1] = (red + green - 2 * blue) / (3 * area)
      data[index + 2] = (red - green) / area
    }
  }
  return {width, height, data, step}
}

function highlights(values) {
  values.sort((first,second) => first-second)
  return values[Math.floor(values.length*.94)]
}

export function buildIndex(image, pieces) {
  const step = Math.max(1, Math.round(Math.max(image.width, image.height) / 420))
  const fine = features(image, 1)
  const samples = []
  for (let index = 0; index < fine.data.length; index += 93) samples.push(fine.data[index])
  return {fine, coarse:features(image, step), pieces, white:highlights(samples)}
}

function centralRegion(patch) {
  const {width, data} = features(patch, 3)
  const points = [], border = []
  for (let row = 0; row < width; row++) {
    for (let column = 0; column < width; column++) {
      const index = (row * width + column) * 3
      const left = (column + .5) / width - .5, top = (row + .5) / width - .5
      const radius = Math.hypot(left, top)
      const point = {left, top, radius, light:data[index], hue:data[index+1], tint:data[index+2]}
      if (radius > .43) border.push(point)
      if (radius < .47) points.push(point)
    }
  }
  const near = (first, second) => Math.abs(first.hue-second.hue) + Math.abs(first.tint-second.tint) + .12*Math.abs(first.light-second.light) < 32
  let background, support = 0
  for (let index = 0; index < border.length; index += 9) {
    const count = border.filter(point => near(point, border[index])).length
    if (count > support) { support = count; background = border[index] }
  }
  const masked = support > border.length * .36
  let valid = points.filter(point => {
    if (!masked) return point.radius < .245
    if (near(point, background)) return false
    let neighbors = 0
    for (let index = 0; index < border.length; index += 5) {
      if (near(point, border[index]) && ++neighbors > 4) return false
    }
    return true
  })
  if (valid.length < 90) valid = points.filter(point => point.radius < .22)
  return valid
}

function describe(patch, white) {
  const valid = normalizePiece(patch) || centralRegion(patch)
  const gain = Math.min(1.23, Math.max(.65, white/Math.max(1,highlights(valid.map(point => point.light)))))
  const bright = valid.filter(point => point.light*gain > white*.89 && Math.abs(point.hue)<42)
  const cast = bright.length > 8 ? bright.reduce((sum, point) => sum+point.tint,0)/bright.length : 0
  for (const point of valid) {
    point.light *= gain
    point.tint -= cast*.85
  }
  const mean = valid.reduce((sum, point) => sum + point.light, 0) / valid.length
  const texture = Math.sqrt(valid.reduce((sum, point) => sum + (point.light - mean)**2, 0) / valid.length)
  const anchors = []
  for (const point of valid) {
    const neighbors = valid.filter(other => (point.left-other.left)**2+(point.top-other.top)**2 < .003)
    const smooth = key => neighbors.reduce((sum,other) => sum+other[key],0)/neighbors.length
    point.average = {left:point.left, top:point.top, light:smooth('light'), hue:smooth('hue'), tint:smooth('tint'), cast}
    point.priority = Math.min(1,neighbors.length/6)*(1 + Math.min(1, Math.abs(point.average.light - mean)/55))
  }
  for (let index = 0; index < 32; index++) {
    let best = valid[0]
    for (const point of valid) if (point.priority > best.priority) best = point
    anchors.push(best.average)
    for (const point of valid) point.priority *= Math.min(1, 6*Math.hypot(point.left-best.left, point.top-best.top))
  }
  return {anchors, valid, texture}
}

function prepare(level, anchors, alternate) {
  const {data, width, height} = level
  const area = width*height
  const costs = new Uint8Array(area*anchors.length)
  for (let index = 0; index < anchors.length; index++) {
    const point = anchors[index]
    const hue = alternate ? point.hue*.85 + .2*point.cast : point.hue
    const start = index*area
    let count = 0
    for (let pixel = 0; pixel < area; pixel++) {
      const offset = pixel*3
      const brightness = Math.abs(data[offset]-point.light)
      const color = Math.abs(data[offset+1]-hue)
      const tint = Math.abs(data[offset+2]-point.tint)
      const cost = alternate ? .75*brightness + 1.25*color + .2*tint : brightness + color + .45*tint
      costs[start+pixel] = Math.min(125, cost)
      if (cost < 60) count++
    }
    point.start = start
    point.count = count
  }
  const rare = [...anchors].sort((first,second) => first.count-second.count)[0]
  anchors.splice(anchors.indexOf(rare),1)
  anchors.unshift(rare)
  const locations = new Int32Array(area)
  let length = 0
  for (let pixel = 0; pixel < area; pixel++) {
    if (costs[rare.start+pixel] < (alternate ? 77 : 64)) locations[length++] = pixel
  }
  return {costs, locations:locations.subarray(0,length), anchors, width, height, step:level.step, cutoff:alternate ? 215 : 195}
}

function scan(level, size, angle, hits) {
  const {width, height, costs, locations, anchors} = level
  const cosine = size*Math.cos(angle), sine = size*Math.sin(angle)
  const offsets = anchors.map(point => point.start + Math.round(point.left*cosine-point.top*sine) + width*Math.round(point.left*sine+point.top*cosine))
  const shift = offsets[0]-anchors[0].start
  const margin = Math.ceil(size*.42)
  let limit = anchors.length*105, worst = 0
  const local = []
  for (let pixel = 0; pixel < locations.length; pixel++) {
    const start = locations[pixel]-shift
    const row = Math.floor(start/width), column = start-row*width
    if (row < margin || row >= height-margin || column < margin || column >= width-margin) continue
    let error = costs[start+offsets[0]] + costs[start+offsets[1]] + costs[start+offsets[2]] + costs[start+offsets[3]]
    if (error > level.cutoff) continue
    for (let index = 4; index < anchors.length; index++) {
      error += costs[start+offsets[index]]
      if (error >= limit) break
    }
    if (error >= limit) continue
    const hit = {left:(column+.5)*level.step-.5, top:(row+.5)*level.step-.5, size:size*level.step, angle, score:error}
    if (local.length < 6) local.push(hit)
    else local[worst] = hit
    if (local.length === 6) {
      worst = 0
      for (let index = 1; index < 6; index++) if (local[index].score > local[worst].score) worst = index
      limit = local[worst].score
    }
  }
  hits.push(...local)
}

function evaluate(image, points, {left, top, size, angle}) {
  const cosine = size*Math.cos(angle), sine = size*Math.sin(angle)
  let error = 0, light = 0, hue = 0, tint = 0
  for (const point of points) {
    const column = Math.round(left + point.left*cosine - point.top*sine)
    const row = Math.round(top + point.left*sine + point.top*cosine)
    if (column < 0 || column >= image.width || row < 0 || row >= image.height) return Infinity
    const offset = 3*(row*image.width+column)
    const brightness = image.data[offset]-point.light
    const color = image.data[offset+1]-point.hue
    const shade = image.data[offset+2]-point.tint
    const delta = brightness**2 + color**2 + .3*shade**2
    const weight = delta > 10000 ? 100/Math.sqrt(delta) : 1
    light += weight*brightness
    hue += weight*color
    tint += weight*shade
    error += Math.min(10000, delta)
  }
  const bias = (light**2 + hue**2 + .3*tint**2)/points.length**2
  return .5*Math.sqrt(error/points.length - .88*bias)
}

const order = (first, second) => first.score - second.score

function search({coarse, pieces}, anchors, alternate) {
  const prepared = prepare(coarse, [...anchors], alternate)
  const candidates = []
  const size = 1.9*Math.sqrt(coarse.width*coarse.height/(pieces || 500))
  for (let power = pieces ? -2 : -4; power <= (pieces ? 2 : 5); power++) {
    for (let turn = 0; turn < 20; turn++) scan(prepared, size*1.28**power, turn*Math.PI/10, candidates)
  }
  return candidates.sort(order).slice(0, 260)
}

function neighborhood(previous) {
  const seeds = []
  for (const hit of previous) {
    for (const horizontal of [-.1, 0, .1]) {
      for (const vertical of [-.1, 0, .1]) {
        for (const rotation of [-.27, 0, .27]) {
          seeds.push({left:hit.left+horizontal*hit.size, top:hit.top+vertical*hit.size,
            angle:hit.angle+rotation, size:hit.size})
        }
      }
    }
  }
  return seeds
}

function refine(fine, valid, candidates) {
  const hits = []
  let refined = candidates
  for (const step of [.12, .065, .035, .018]) {
    const points = step > .05 ? valid.filter((point,index) => index%4 === 0) : valid
    refined = refined.map(hit => {
      let best = {...hit, score:evaluate(fine, points, hit)}
      for (const axis of ['left','top','angle','size']) {
        const start = best
        for (const sign of [-1,1]) {
          const trial = {...start}
          trial[axis] += sign*step*(axis === 'angle' ? 1.2 : start.size*(axis === 'size' ? 1 : .38))
          trial.score = evaluate(fine, points, trial)
          if (trial.score < best.score) best = trial
        }
      }
      return best
    }).sort(order).slice(0, Math.ceil(refined.length*.64))
  }
  for (const hit of refined) {
    if (!Number.isFinite(hit.score) || hits.some(other => Math.hypot(other.left-hit.left,other.top-hit.top) < .4*Math.max(hit.size,other.size))) continue
    hits.push({...hit, radius:hit.size*.16})
    if (hits.length === 4) break
  }
  return hits
}

function locate(reference, anchors, valid, seeds = []) {
  const first = refine(reference.fine, valid, search(reference, anchors, false).concat(seeds))
  if (first.length && first[0].score < 17 && (!first[1] || first[1].score-first[0].score > 2)) return first
  return refine(reference.fine, valid, search(reference, anchors, true).concat(first))
}

export function match(reference, patch) {
  const {anchors, valid, texture} = describe(patch, reference.white)
  if (texture < 3) return {hits:[], texture}
  return {hits:locate(reference, anchors, valid), texture}
}

export function liveMatcher(reference) {
  let previous = [], confirmed = false, tracked = 0
  return patch => {
    const {anchors, valid, texture} = describe(patch, reference.white)
    const seeds = neighborhood(previous.slice(0, 2))
    let hits = []
    if (texture >= 8 && confirmed && tracked < 3) {
      hits = refine(reference.fine, valid, seeds)
      tracked++
      if (!hits.length || hits[0].score > Math.min(18, previous[0].score+3)) hits = []
    }
    if (!hits.length) {
      tracked = 0
      if (texture >= 8) hits = locate(reference, anchors, valid, seeds)
    }
    const best = hits[0], last = previous[0]
    const reliable = best && best.score < 22 && (!hits[1] || hits[1].score-best.score > 1.5)
    confirmed = Boolean(reliable && last &&
      Math.hypot(last.left-best.left, last.top-best.top) < .35*last.size &&
      Math.cos(last.angle-best.angle) > .7)
    previous = reliable ? hits : []
    return {hits, texture, confirmed}
  }
}
