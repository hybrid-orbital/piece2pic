import {canvas, edit} from './crop.js'
import {findPiece} from './foreground.mjs'

const select = selector => document.querySelector(selector)
const video = select('video'), map = select('#map'), still = select('#still')
const start = select('#start'), hint = select('#hint'), result = select('#result')
const brush = map.getContext('2d'), patch = canvas(96)
const reader = patch.getContext('2d', {willReadFrequently:true})
let reference, worker, stream, pending, timer, snapshot

function message(text) {
  result.hidden = !text
  result.textContent = text
}

function render({hits, texture, confirmed}) {
  pending = false
  brush.drawImage(reference, 0, 0)
  const best = hits[0]
  if (texture < 3) return message('画面缺少纹理，请调整对焦或换一块试试')
  if (confirmed === false) {
    if (texture < 8) return message('纹理不足 · 请检查对焦，避开反光')
    if (!best || best.score >= 22 || hits[1]?.score-best.score <= 1.5) {
      return message('位置不明确 · 请稍微改变距离，露出完整拼块')
    }
    return message('正在确认位置 · 请保持拼块清晰、稳定')
  }
  if (!best || best.score > 36) return message('未找到可靠位置，请调整距离或光线')
  const weak = texture < 8 || best.score > 24 || hits[1]?.score - best.score < 2
  const unit = Math.max(map.width, map.height) / 380
  for (const hit of [...hits].reverse()) {
    const weight = Math.exp((best.score - hit.score) / 6)
    if (weight < .08) continue
    brush.save()
    brush.translate(hit.left, hit.top)
    brush.rotate(hit.angle)
    brush.globalAlpha = .26 + .74 * weight
    const radius = Math.max(10 * unit, hit.radius * 1.6)
    brush.beginPath()
    brush.rect(-radius, -radius, 2 * radius, 2 * radius)
    brush.fillStyle = '#fff23060'
    brush.fill()
    brush.moveTo(0, radius * .6)
    brush.lineTo(0, -radius * .6)
    brush.lineTo(-radius * .38, -radius * .2)
    brush.moveTo(0, -radius * .6)
    brush.lineTo(radius * .38, -radius * .2)
    for (const [color, width] of [['#133d39', 4], ['#ffff5a', 2]]) {
      brush.strokeStyle = color
      brush.lineWidth = unit * width
      brush.stroke()
    }
    brush.restore()
  }
  const angle = (Math.round(best.angle * 180 / Math.PI) % 360 + 540) % 360 - 180
  message(weak ? '匹配不确定 · 请换个距离或对准更多纹理' : `最亮处 · ${Math.abs(angle) < 5 ? '方向基本正确' : `${angle > 0 ? '顺' : '逆'}时针转约 ${Math.abs(angle)}°`}`)
}

function index() {
  worker?.terminate()
  pending = false
  worker = new Worker('worker.js', {type:'module'})
  worker.onmessage = event => render(event.data)
  worker.onerror = () => { stop(); message('识别模块加载失败，请使用现代浏览器通过网页服务打开') }
  brush.drawImage(reference, 0, 0)
  worker.postMessage({image:brush.getImageData(0, 0, map.width, map.height), pieces:Number(select('#count').value)})
  if (snapshot) analyze(snapshot)
}

function stop() {
  clearInterval(timer)
  stream?.getTracks().forEach(track => track.stop())
  stream = video.srcObject = null
  start.textContent = '开启实时识别'
  hint.textContent = '拼块居中，连同凸起刚好放入圆圈'
}

function setReference(source) {
  stop()
  reference = source
  snapshot = null
  map.width = source.width
  map.height = source.height
  select('#board').classList.remove('preview')
  select('#badge').hidden = select('#demo').hidden = still.hidden = true
  start.disabled = select('#photo').disabled = select('#full').hidden = false
  hint.hidden = false
  message('')
  index()
}

function analyze(source) {
  if (pending) return
  const live = source === video
  const width = live ? video.videoWidth : source.width
  const height = live ? video.videoHeight : source.height
  if (!width || !height) return
  const size = live ? select('#guide').offsetWidth / (.78 * Math.max(video.clientWidth / width, video.clientHeight / height)) : Math.min(width, height)
  reader.imageSmoothingQuality = 'high'
  reader.drawImage(source, (width-size)/2, (height-size)/2, size, size, 0, 0, 96, 96)
  let pixels = reader.getImageData(0, 0, 96, 96)
  let region = findPiece(pixels)
  let sampleSize = size
  if (!live && (!region || region.scale >= 73 || region.clipped ||
      Math.hypot(region.centerX-47.5, region.centerY-47.5) > 9)) {
    const inner = size*.72
    reader.drawImage(source, (width-inner)/2, (height-inner)/2, inner, inner, 0, 0, 96, 96)
    const candidate = reader.getImageData(0, 0, 96, 96)
    const centered = findPiece(candidate)
    if (centered && centered.scale < 86 && !centered.clipped) {
      region = centered
      pixels = candidate
      sampleSize = inner
    }
  }
  if (region && region.scale < 73) {
    const unit = sampleSize/96
    const side = region.scale*unit*1.1
    const left = Math.min(width-side, Math.max(0, width/2 + (region.centerX-47.5)*unit - side/2))
    const top = Math.min(height-side, Math.max(0, height/2 + (region.centerY-47.5)*unit - side/2))
    reader.drawImage(source, left, top, side, side, 0, 0, 96, 96)
    pixels = reader.getImageData(0, 0, 96, 96)
  }
  pending = true
  worker.postMessage({patch:pixels, live})
}

function single(source) {
  stop()
  snapshot = source
  still.hidden = false
  hint.hidden = true
  still.width = select('#view').clientWidth * 2
  still.height = select('#view').clientHeight * 2
  const context = still.getContext('2d')
  const size = select('#guide').offsetWidth * 2 / .78
  context.drawImage(source, (still.width - size)/2, (still.height - size)/2, size, size)
  message('正在匹配…')
  if (pending) index()
  else analyze(source)
}

start.onclick = async () => {
  if (stream) return stop()
  if (!navigator.mediaDevices?.getUserMedia) return message('实时相机需要 HTTPS 或 localhost，可改用单张识别')
  start.disabled = true
  try {
    stream = await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'}, width:{ideal:1280}}, audio:false})
    video.srcObject = stream
    await video.play()
    snapshot = null
    still.hidden = true
    hint.hidden = false
    start.textContent = '暂停识别'
    brush.drawImage(reference, 0, 0)
    message('正在搜索 · 请保持拼块清晰、稳定')
    worker.postMessage({reset:true})
    timer = setInterval(() => analyze(video), 120)
  } catch {
    stop()
    message('相机不可用，请检查权限或使用单张识别')
  } finally { start.disabled = false }
}
document.addEventListener('visibilitychange', () => { if (document.hidden && stream) stop() })
select('#settings').onclick = () => select('#options').showModal()
select('#options').onclose = () => { if (reference) index() }
select('#full').onclick = () => {
  select('#zoom img').src = map.toDataURL()
  select('#zoom').showModal()
}
select('#photo').disabled = true
for (const [button, input] of [['#take','#capture'], ['#upload','#album'], ['#photo','#piece']]) {
  select(button).onclick = () => { if (stream) stop(); select(input).click() }
  select(input).onchange = event => {
    const file = event.target.files[0]
    event.target.value = ''
    if (!file) return
    edit(file, input === '#piece', source => {
      if (input === '#piece') return single(source)
      setReference(source)
      start.click()
    }).catch(() => message('图片读取失败，请换一张照片'))
  }
}

const scene = new Image()
select('#board').classList.add('preview')
scene.onload = () => {
  if (reference) return
  map.width = scene.width
  map.height = scene.height
  brush.drawImage(scene, 0, 0)
}
scene.src = 'coast.svg'
select('#demo').onclick = async () => {
  await scene.decode()
  const source = canvas(scene.width, scene.height)
  source.getContext('2d').drawImage(scene, 0, 0)
  setReference(source)
  select('#badge').hidden = false
  const sample = canvas(256), context = sample.getContext('2d')
  context.translate(128, 128)
  context.rotate(-.74)
  context.drawImage(scene, -780, -305)
  single(sample)
}
