const tau = 2 * Math.PI

function sample(image, left, top, radius, count, output) {
  for (let index = 0; index < count; index++) {
    const angle = tau * index / count
    const column = Math.round(left + radius * Math.cos(angle))
    const row = Math.round(top + radius * Math.sin(angle))
    const offset = (row * image.width + column) * 4
    for (let channel = 0; channel < 3; channel++) output[index * 3 + channel] = image.data[offset + channel]
  }
}

function signature(values, result) {
  for (let channel = 0; channel < 3; channel++) {
    let sum = 0, squares = 0
    for (let index = channel; index < values.length; index += 3) {
      const value = values[index]
      sum += value
      squares += value * value
    }
    const mean = sum * 3 / values.length
    result[channel] = mean
    result[channel + 3] = Math.sqrt(Math.max(0, squares * 3 / values.length - mean * mean))
  }
}

export function buildIndex(image, pieces) {
  const {width, height} = image
  const levels = []
  const base = Math.sqrt(width * height / (pieces || 500)) * .29
  for (let power = pieces ? -2 : -6; power <= (pieces ? 2 : 7); power++) {
    const radius = base * 1.23 ** power
    if (radius < 3 || radius > Math.min(width, height) / 3) continue
    const step = Math.max(2, Math.round(radius * .46))
    const size = Math.ceil(width / step) * Math.ceil(height / step)
    const table = new Float32Array(size * 8)
    const ring = new Uint8Array(36), stats = new Float32Array(6)
    let length = 0
    for (let top = Math.ceil(radius); top < height - radius - 1; top += step) {
      for (let left = Math.ceil(radius); left < width - radius - 1; left += step) {
        sample(image, left, top, radius, 12, ring)
        signature(ring, stats)
        table.set(stats, length)
        table[length + 6] = left
        table[length + 7] = top
        length += 8
      }
    }
    levels.push({table, length, radius})
  }
  return {image, levels}
}

export function match({image, levels}, patch) {
  const center = patch.width / 2
  const query = new Uint8Array(36), stats = new Float32Array(6)
  sample(patch, center, center, center * .9, 12, query)
  signature(query, stats)
  const texture = (stats[3] + stats[4] + stats[5]) / 3
  const candidates = []
  const ring = new Uint8Array(36)
  for (const {table, length, radius} of levels) {
    const shortlist = []
    let limit = Infinity
    for (let offset = 0; offset < length; offset += 8) {
      let distance = 0
      for (let slot = 0; slot < 6; slot++) distance += (table[offset + slot] - stats[slot]) ** 2 * (slot < 3 ? .45 : 1)
      if (distance >= limit) continue
      shortlist.push({distance, left: table[offset + 6], top: table[offset + 7]})
      if (shortlist.length === 600) {
        shortlist.sort((first, second) => first.distance - second.distance)
        shortlist.length = 300
        limit = shortlist[299].distance
      }
    }
    for (const {left, top} of shortlist) {
      sample(image, left, top, radius, 12, ring)
      let score = Infinity, angle = 0
      for (let shift = 0; shift < 36; shift += 3) {
        let error = 0
        for (let index = 0; index < 36; index++) error += Math.abs(query[index] - ring[(index + shift) % 36])
        if (error < score) { score = error; angle = tau * shift / 36 }
      }
      candidates.push({left, top, radius, angle, score})
    }
  }
  const points = []
  for (let row = -5; row <= 5; row++) {
    for (let column = -5; column <= 5; column++) {
      if (column ** 2 + row ** 2 > 25) continue
      const offset = 4 * (Math.round(center + row * center * .18) * patch.width + Math.round(center + column * center * .18))
      points.push([column / 5, row / 5, offset])
    }
  }
  function evaluate(left, top, radius, angle) {
    if (left < radius || top < radius || left + radius >= image.width - 1 || top + radius >= image.height - 1) return Infinity
    const cosine = radius * Math.cos(angle), sine = radius * Math.sin(angle)
    let error = 0, bias = 0
    for (const [column, row, offset] of points) {
      const position = 4 * (Math.round(left + column * cosine - row * sine) + image.width * Math.round(top + row * cosine + column * sine))
      for (let channel = 0; channel < 3; channel++) {
        const delta = image.data[position + channel] - patch.data[offset + channel]
        error += Math.min(90, Math.abs(delta))
        bias += delta
      }
    }
    return (error - .55 * Math.min(Math.abs(bias), points.length * 75)) / (points.length * 3)
  }
  const order = (first, second) => first.score - second.score
  const refined = candidates.sort(order).slice(0, 160).map(candidate => {
    let {left, top, radius, angle} = candidate
    let best = {left, top, radius, angle, score: evaluate(left, top, radius, angle)}
    for (const step of [.2, .1, .05]) {
      for (const axis of ['left', 'top', 'angle', 'radius']) {
        const start = best
        for (const sign of [-1, 1]) {
          const trial = {...start}
          trial[axis] += sign * step * (axis === 'angle' ? 1.3 : start.radius)
          trial.score = evaluate(trial.left, trial.top, trial.radius, trial.angle)
          if (trial.score < best.score) best = trial
        }
      }
    }
    return best
  }).sort(order)
  const hits = []
  for (const item of refined) {
    if (!Number.isFinite(item.score) || hits.some(hit => Math.hypot(hit.left - item.left, hit.top - item.top) < 2.5 * Math.max(hit.radius, item.radius))) continue
    hits.push(item)
    if (hits.length === 4) break
  }
  return {hits, texture}
}
