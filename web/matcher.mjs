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

export function buildIndex(image, pieces) {
  const step = Math.max(1, Math.round(Math.max(image.width, image.height) / 420))
  return {fine:features(image, 1), coarse:features(image, step), pieces}
}

function describe(patch) {
  const {width, data} = features(patch, 3)
  const points = [], border = []
  for (let row = 0; row < width; row++) {
    for (let column = 0; column < width; column++) {
      const index = (row * width + column) * 3
      const left = (column + .5) / width - .5, top = (row + .5) / width - .5
      const radius = Math.hypot(left, top)
      const point = {left, top, radius, light:data[index], hue:data[index+1], tint:data[index+2]}
      if (radius > .43) border.push(point)
      if (radius < .42) points.push(point)
    }
  }
  const near = (first, second) => Math.abs(first.hue-second.hue) + Math.abs(first.tint-second.tint) + .3*Math.abs(first.light-second.light) < 33
  let background, support = 0
  for (let index = 0; index < border.length; index += 9) {
    const count = border.filter(point => near(point, border[index])).length
    if (count > support) { support = count; background = border[index] }
  }
  const masked = support > border.length * .36
  let valid = points.filter(point => masked ? !near(point, background) : point.radius < .245)
  if (valid.length < 90) valid = points.filter(point => point.radius < .22)
  const mean = valid.reduce((sum, point) => sum + point.light, 0) / valid.length
  const texture = Math.sqrt(valid.reduce((sum, point) => sum + (point.light - mean)**2, 0) / valid.length)
  const anchors = []
  for (const point of valid) point.priority = 1 + Math.min(1, Math.abs(point.light - mean)/55)
  for (let index = 0; index < 24; index++) {
    let best = valid[0]
    for (const point of valid) if (point.priority > best.priority) best = point
    anchors.push(best)
    for (const point of valid) point.priority *= Math.min(1, 6*Math.hypot(point.left-best.left, point.top-best.top))
  }
  return {anchors, valid, texture}
}

function prepare(level, anchors) {
  const {data, width, height} = level
  const area = width*height
  const costs = new Uint8Array(area*anchors.length)
  for (let index = 0; index < anchors.length; index++) {
    const point = anchors[index]
    const start = index*area
    let count = 0
    for (let pixel = 0; pixel < area; pixel++) {
      const offset = pixel*3
      const cost = Math.abs(data[offset]-point.light) + Math.abs(data[offset+1]-point.hue) + .45*Math.abs(data[offset+2]-point.tint)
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
    if (costs[rare.start+pixel] < 82) locations[length++] = pixel
  }
  return {costs, locations:locations.subarray(0,length), anchors, width, height, step:level.step}
}

function scan(level, size, angle, hits) {
  const {width, height, costs, locations, anchors} = level
  const cosine = size*Math.cos(angle), sine = size*Math.sin(angle)
  const offsets = anchors.map(point => point.start + Math.round(point.left*cosine-point.top*sine) + width*Math.round(point.left*sine+point.top*cosine))
  const shift = offsets[0]-anchors[0].start
  const margin = Math.ceil(size*.42)
  let limit = 24*105, worst = 0
  const local = []
  for (let pixel = 0; pixel < locations.length; pixel++) {
    const start = locations[pixel]-shift
    const row = Math.floor(start/width), column = start-row*width
    if (row < margin || row >= height-margin || column < margin || column >= width-margin) continue
    let error = costs[start+offsets[0]] + costs[start+offsets[1]] + costs[start+offsets[2]] + costs[start+offsets[3]]
    if (error > 330) continue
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
    light += brightness
    hue += color
    tint += shade
    error += Math.min(125, Math.abs(brightness)+Math.abs(color)+.45*Math.abs(shade))
  }
  return (error - .45*Math.min(points.length*40, Math.abs(light)+Math.abs(hue)+.45*Math.abs(tint))) / (2*points.length)
}

const order = (first, second) => first.score - second.score

export function match({fine, coarse, pieces}, patch) {
  const {anchors, valid, texture} = describe(patch)
  if (texture < 3) return {hits:[], texture}
  const prepared = prepare(coarse, anchors)
  const hits = [], candidates = []
  const size = 1.9*Math.sqrt(coarse.width*coarse.height/(pieces || 500))
  for (let power = pieces ? -2 : -4; power <= (pieces ? 2 : 5); power++) {
    for (let turn = 0; turn < 20; turn++) scan(prepared, size*1.28**power, turn*Math.PI/10, candidates)
  }
  let refined = candidates.sort(order).slice(0, 220)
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
  return {hits, texture}
}
