export function canvas(width, height = width) {
  const surface = document.createElement('canvas')
  surface.width = Math.round(width)
  surface.height = Math.round(height)
  return surface
}

function rectify(source, corners) {
  const [first, next, opposite, last] = corners
  const distance = (from, to) => Math.hypot(from.left - to.left, from.top - to.top)
  const width = (distance(first, next) + distance(last, opposite)) / 2
  const height = (distance(first, last) + distance(next, opposite)) / 2
  const scale = Math.min(1, 1400 / Math.max(width, height))
  if (Math.min(width, height) * scale < 90) throw Error('请框选更大的区域')
  const cross = (start, middle, end) => (middle.left - start.left) * (end.top - start.top) - (middle.top - start.top) * (end.left - start.left)
  if (corners.some((point, index) => cross(point, corners[(index + 1) % 4], corners[(index + 2) % 4]) < 100)) throw Error('请按顺序对齐四角，避免交叉')
  const denominator = cross(opposite, next, last)
  const skewX = cross(first, opposite, last) / -denominator - 1
  const skewY = cross(first, next, opposite) / -denominator - 1
  const coefficients = key => [(next[key] * (1 + skewX) - first[key]), (last[key] * (1 + skewY) - first[key]), first[key]]
  const across = coefficients('left'), down = coefficients('top')
  const output = canvas(width * scale, height * scale)
  const context = output.getContext('2d')
  const pixels = new Uint32Array(source.getContext('2d').getImageData(0, 0, source.width, source.height).data.buffer)
  const result = context.createImageData(output.width, output.height)
  const target = new Uint32Array(result.data.buffer)
  for (let row = 0; row < output.height; row++) {
    const vertical = row / output.height
    for (let column = 0; column < output.width; column++) {
      const fraction = column / output.width
      const divisor = 1 + fraction * skewX + vertical * skewY
      const left = Math.floor((across[0] * fraction + across[1] * vertical + across[2]) / divisor)
      const top = Math.floor((down[0] * fraction + down[1] * vertical + down[2]) / divisor)
      target[row * output.width + column] = pixels[top * source.width + left]
    }
  }
  context.putImageData(result, 0, 0)
  return output
}

export async function edit(file, piece, done) {
  const photo = new Image()
  photo.src = URL.createObjectURL(file)
  try { await photo.decode() } finally { URL.revokeObjectURL(photo.src) }
  const scale = Math.min(1, 2000 / Math.max(photo.width, photo.height))
  let source = canvas(photo.width * scale, photo.height * scale)
  source.getContext('2d').drawImage(photo, 0, 0, source.width, source.height)
  const editor = document.querySelector('#editor'), dialog = document.querySelector('#crop')
  const context = editor.getContext('2d')
  let corners, active, center
  function draw() {
    context.drawImage(source, 0, 0)
    const unit = editor.width / editor.getBoundingClientRect().width
    context.lineWidth = 2 * unit
    context.strokeStyle = '#51ffc3'
    context.beginPath()
    for (const point of corners) context.lineTo(point.left, point.top)
    context.closePath()
    context.stroke()
    context.rect(0, 0, editor.width, editor.height)
    context.fillStyle = '#00231e77'
    context.fill('evenodd')
    for (const point of corners) {
      context.beginPath()
      context.arc(point.left, point.top, 9 * unit, 0, Math.PI * 2)
      context.fillStyle = 'white'
      context.fill()
      context.stroke()
    }
  }
  function frame(left, top, size) {
    const half = size/2
    center = {
      left: Math.max(half, Math.min(source.width-half, left)),
      top: Math.max(half, Math.min(source.height-half, top))
    }
    corners = [[0,0],[1,0],[1,1],[0,1]].map(([column,row]) => ({
      left: center.left + (column-.5)*(piece ? size : source.width),
      top: center.top + (row-.5)*(piece ? size : source.height)
    }))
    draw()
  }
  function reset() {
    editor.width = source.width
    editor.height = source.height
    frame(source.width/2, source.height/2, .4*Math.min(source.width, source.height))
  }
  function position(event) {
    const box = editor.getBoundingClientRect()
    return {left: editor.width * Math.min(1, Math.max(0, (event.clientX - box.left) / box.width)), top: editor.height * Math.min(1, Math.max(0, (event.clientY - box.top) / box.height))}
  }
  editor.onpointerdown = event => {
    editor.setPointerCapture(event.pointerId)
    const point = position(event)
    const distance = corner => Math.hypot(corner.left - point.left, corner.top - point.top)
    active = [...corners].sort((first, second) => distance(first) - distance(second))[0]
    if (piece && distance(active) > 17*editor.width/editor.getBoundingClientRect().width) {
      active = 'move'
      frame(point.left, point.top, corners[1].left-corners[0].left)
    }
  }
  editor.onpointermove = event => {
    if (!active) return
    const point = position(event)
    if (active === 'move') return frame(point.left, point.top, corners[1].left-corners[0].left)
    if (piece) {
      const size = 2*Math.max(Math.abs(point.left-center.left), Math.abs(point.top-center.top))
      return frame(center.left, center.top, Math.min(source.width, source.height, Math.max(96, size)))
    }
    Object.assign(active, point)
    draw()
  }
  editor.onlostpointercapture = () => { active = null }
  document.querySelector('#rotate').onclick = () => {
    const rotated = canvas(source.height, source.width), brush = rotated.getContext('2d')
    brush.translate(source.height, 0)
    brush.rotate(Math.PI / 2)
    brush.drawImage(source, 0, 0)
    source = rotated
    reset()
  }
  document.querySelector('#cropTitle').textContent = piece ? '点选拼块，拖动框角调整大小' : '拖动四角，对齐原图边缘'
  document.querySelector('#cancel').onclick = () => dialog.close()
  document.querySelector('#confirm').onclick = () => {
    try {
      const output = rectify(source, corners)
      dialog.close()
      done(output)
    } catch (error) { alert(error.message) }
  }
  dialog.showModal()
  reset()
}
