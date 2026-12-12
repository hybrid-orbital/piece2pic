function difference(data, first, second) {
  const offset = first*4, other = second*4
  return Math.max(Math.abs(data[offset]-data[other]),
    Math.abs(data[offset+1]-data[other+1]), Math.abs(data[offset+2]-data[other+2]))
}

export function findPiece(patch) {
  const {width, data} = patch
  const area = width*width
  const outside = new Uint8Array(area)
  const queue = new Int32Array(area)
  let tail = 0
  function enqueue(index) {
    outside[index] = 1
    queue[tail++] = index
  }
  for (let index = 0; index < width; index++) {
    enqueue(index)
    enqueue(area-width+index)
    if (index && index < width-1) {
      enqueue(index*width)
      enqueue(index*width+width-1)
    }
  }
  const directions = [-1,1,-width,width]
  for (let head = 0; head < tail; head++) {
    const current = queue[head]
    for (const delta of directions) {
      const next = current+delta
      if (next < 0 || next >= area || outside[next]) continue
      if (difference(data,current,next) < 14) enqueue(next)
    }
  }
  function expand(region, value) {
    const result = region.slice()
    for (let row = 1; row < width-1; row++) {
      for (let column = 1; column < width-1; column++) {
        const pixel = row*width+column
        if (directions.some(delta => region[pixel+delta] === value)) result[pixel] = value
      }
    }
    return result
  }
  const passable = expand(expand(outside, 0), 0)
  outside.fill(0)
  tail = 4*width-4
  for (let index = 0; index < tail; index++) outside[queue[index]] = 1
  for (let head = 0; head < tail; head++) {
    for (const delta of directions) {
      const next = queue[head]+delta
      if (passable[next] && !outside[next]) enqueue(next)
    }
  }
  let best = [], bestScore = 0
  const visited = expand(expand(outside, 1), 1)
  for (let index = 0; index < area; index++) {
    if (visited[index]) continue
    const component = [index]
    visited[index] = 1
    let score = 0
    for (const current of component) {
      const left = current%width/width-.5
      const top = Math.floor(current/width)/width-.5
      score += Math.max(0, 1-8*(left*left+top*top))
      for (const delta of directions) {
        const next = current+delta
        if (visited[next]) continue
        visited[next] = 1
        component.push(next)
      }
    }
    if (score > bestScore) { bestScore = score; best = component }
  }
  if (best.length < area*.045 || best.length > area*.52 || bestScore < best.length*.42) return null
  let centerX = 0, centerY = 0
  for (const index of best) {
    centerX += index%width
    centerY += Math.floor(index/width)
  }
  centerX /= best.length
  centerY /= best.length
  const scale = Math.sqrt(best.length)*1.85
  if (Math.hypot(centerX-width/2,centerY-width/2) > width*.16) return null
  const clipped = best.some(pixel => pixel%width < 3 || pixel%width >= width-3 ||
    pixel < 3*width || pixel >= area-3*width)
  return {centerX, centerY, scale, best, clipped}
}

export function normalizePiece(patch) {
  const region = findPiece(patch)
  if (!region) return null
  const {centerX, centerY, scale, best} = region
  const {width, data} = patch
  const directions = [-1,1,-width,width]
  const area = width*width
  const mask = new Uint8Array(area)
  for (const index of best) mask[index] = 1
  const points = []
  const radius = Math.max(1,Math.round(scale/40))
  for (let row = 0; row < 32; row++) {
    for (let column = 0; column < 32; column++) {
      const left = (column-15.5)/32, top = (row-15.5)/32
      const sampleX = Math.round(centerX+left*scale), sampleY = Math.round(centerY+top*scale)
      if (sampleX < radius || sampleY < radius || sampleX >= width-radius || sampleY >= width-radius) continue
      const pixel = sampleY*width+sampleX
      if (Math.hypot(left,top) > .46 || !mask[pixel] || directions.some(delta => !mask[pixel+delta*radius])) continue
      let red = 0, green = 0, blue = 0
      for (let vertical = -1; vertical <= 1; vertical++) {
        for (let horizontal = -1; horizontal <= 1; horizontal++) {
          const offset = (pixel+vertical*width+horizontal)*4
          red += data[offset]
          green += data[offset+1]
          blue += data[offset+2]
        }
      }
      points.push({left,top, light:(red+green*2+blue)/36, hue:(red+green-2*blue)/27, tint:(red-green)/9})
    }
  }
  return points.length >= 120 ? points : null
}
