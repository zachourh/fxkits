// The shared engine behind the FXKits 3D mockup editors.
//
// A mockup page supplies a 3D model and a short description of it: which part carries the artwork, which
// parts can be recoloured, and any sliders of its own. The engine builds everything else: the page layout,
// the studio lighting, artwork upload and fitting, the finish controls, image, video and 3D export, and motion.
//
// The page needs an import map for "three" and "three/addons/", mockup-engine.css, and <div id="app"></div>.

import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js'
import { createMotion } from '/mockup-motion.js?v=3'

export { THREE }

const MODEL_SIZE = 4.4            // every model is scaled so its longest side is this many scene units
const ENV_LEVEL = 0.5             // how strongly non-metal surfaces reflect the studio
const SOFTBOX_GAIN = 9            // how many times brighter the softboxes are than the room
const EXPORT_MAX_SIDE = 8192

// ---------- Studio lighting ----------
// The reflection environment is a dim studio with three softboxes. On a real set the softboxes are many
// times brighter than the room, and that ratio is what makes gloss read as gloss: a shiny surface picks up
// crisp bright shapes while its own colour stays put. A flat, evenly bright environment does the opposite
// and makes a "shiny" object look like it is glowing.
function paintStudio() {
  const w = 1024, h = 512
  const cv = document.createElement('canvas')
  cv.width = w; cv.height = h
  const cx = cv.getContext('2d')
  const grad = cx.createLinearGradient(0, 0, 0, h)
  grad.addColorStop(0, '#8f8f8b')
  grad.addColorStop(0.5, '#6f6f6c')
  grad.addColorStop(1, '#474845')
  cx.fillStyle = grad
  cx.fillRect(0, 0, w, h)
  const addPanel = (x, y, pw, ph) => {
    cx.save()
    cx.shadowBlur = 26
    cx.shadowColor = 'rgba(255,255,255,0.9)'
    cx.fillStyle = '#ffffff'
    cx.fillRect(x, y, pw, ph)
    cx.restore()
  }
  addPanel(w * 0.08, h * 0.12, w * 0.17, h * 0.34)
  addPanel(w * 0.75, h * 0.14, w * 0.15, h * 0.30)
  addPanel(w * 0.40, h * 0.03, w * 0.20, h * 0.07)
  return cv
}

// Turns the painted studio into light values: the room stays dim, the softboxes become SOFTBOX_GAIN times brighter.
function studioEnvTexture() {
  const cv = paintStudio()
  const w = cv.width, h = cv.height
  const src = cv.getContext('2d').getImageData(0, 0, w, h).data
  const data = new Float32Array(w * h * 4)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4
      const o = ((h - 1 - y) * w + x) * 4          // canvas rows run top down, texture rows bottom up
      const r = Math.pow(src[i] / 255, 2.2), g = Math.pow(src[i + 1] / 255, 2.2), b = Math.pow(src[i + 2] / 255, 2.2)
      const t = Math.min(1, Math.max(0, (Math.max(r, g, b) - 0.45) / 0.5))
      const gain = 1 + (SOFTBOX_GAIN - 1) * t * t * (3 - 2 * t)
      data[o] = r * gain; data[o + 1] = g * gain; data[o + 2] = b * gain; data[o + 3] = 1
    }
  }
  const texture = new THREE.DataTexture(data, w, h, THREE.RGBAFormat, THREE.FloatType)
  texture.mapping = THREE.EquirectangularReflectionMapping
  texture.colorSpace = THREE.LinearSRGBColorSpace
  texture.needsUpdate = true
  return texture
}

// ---------- Artwork fitting ----------
function drawContain(cx, image, x, y, w, h) {
  const ratio = Math.min(w / image.width, h / image.height)
  const dw = image.width * ratio, dh = image.height * ratio
  cx.drawImage(image, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh)
}
function drawCover(cx, image, x, y, w, h) {
  const ratio = Math.max(w / image.width, h / image.height)
  const dw = image.width * ratio, dh = image.height * ratio
  cx.drawImage(image, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh)
}
// A design with the artwork area's own shape fills all of it. Any other shape is fitted inside
// at full size without cropping or stretching.
function drawSmartFit(cx, image, x, y, w, h) {
  const aspectDelta = Math.abs(image.width / image.height - w / h) / (w / h)
  const draw = aspectDelta > 0.04 ? drawContain : drawCover
  draw(cx, image, x, y, w, h)
}

// Rewrites a round part's texture coordinates so artwork wraps once around it, and measures the part
// unrolled flat (distance around against height), so the artwork canvas can take its true proportions.
// seamTurn turns the wrap; 0.25 puts the middle of the design at the front and the seam at the back.
function wrapAroundAxis(mesh, seamTurn) {
  const source = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry.clone()
  source.computeBoundingBox()
  const box = source.boundingBox
  const positions = source.attributes.position
  const uvs = new Float32Array(positions.count * 2)
  const height = Math.max(0.0001, box.max.y - box.min.y)
  const triU = [0, 0, 0], triV = [0, 0, 0]

  for (let i = 0; i < positions.count; i += 3) {
    for (let j = 0; j < 3; j++) {
      const index = i + j
      const angle = Math.atan2(positions.getZ(index), positions.getX(index))
      triU[j] = (1 + seamTurn - ((angle + Math.PI) / (Math.PI * 2))) % 1
      triV[j] = (positions.getY(index) - box.min.y) / height
    }
    // a triangle that straddles the seam would otherwise smear the whole design across itself
    if (Math.max(triU[0], triU[1], triU[2]) - Math.min(triU[0], triU[1], triU[2]) > 0.5) {
      for (let j = 0; j < 3; j++) if (triU[j] < 0.5) triU[j] += 1
    }
    for (let j = 0; j < 3; j++) {
      uvs[(i + j) * 2] = triU[j]
      uvs[(i + j) * 2 + 1] = triV[j]
    }
  }
  source.setAttribute('uv', new THREE.BufferAttribute(uvs, 2))
  if (!source.attributes.normal) source.computeVertexNormals()
  mesh.geometry.dispose()
  mesh.geometry = source

  // The model may scale width and height differently, so the mesh's world scale is applied first.
  mesh.updateWorldMatrix(true, false)
  const scale = new THREE.Vector3().setFromMatrixScale(mesh.matrixWorld)
  const band = height * 0.06
  let topSum = 0, topCount = 0, bottomSum = 0, bottomCount = 0
  for (let i = 0; i < positions.count; i++) {
    const y = positions.getY(i)
    const radius = Math.hypot(positions.getX(i) * scale.x, positions.getZ(i) * scale.z)
    if (y > box.max.y - band) { topSum += radius; topCount++ }
    else if (y < box.min.y + band) { bottomSum += radius; bottomCount++ }
  }
  if (!topCount || !bottomCount) return null
  const top = topSum / topCount, bottom = bottomSum / bottomCount
  const slant = Math.hypot(height * scale.y, top - bottom)
  const aspect = Math.PI * (top + bottom) / slant
  return aspect > 0.5 && aspect < 12 ? aspect : null
}

function el(tag, attrs, children) {
  const node = document.createElement(tag)
  if (attrs) {
    for (const [key, value] of Object.entries(attrs)) {
      if (value == null || value === false) continue
      if (key === 'class') node.className = value
      else if (key === 'text') node.textContent = value
      else if (key === 'html') node.innerHTML = value
      else node.setAttribute(key, value === true ? '' : value)
    }
  }
  if (children) node.append(...children.filter(Boolean))
  return node
}

function downloadUrl(url, filename) {
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
}

// ---------- The editor ----------
// config:
//   title         Name shown in the toolbar, for example "Coffee Cup Editor".
//   fileName      Prefix for exported files, for example "coffee-cup-editor".
//   model         URL of the .gltf or .glb file.
//   loadingText   Shown while the model loads.
//   background    Starting background colour.
//   artwork       { label, wrap: 'around' | 'uv', seamTurn, size: [w, h], height, roughness, drawDefault(cx, w, h) }
//                 'around' wraps the design once around a round part and measures the part for its true shape.
//                 'uv' uses the model's own texture coordinates and the given size.
//   parts         Array of { id, match(mesh, materialName, meshName), artwork, fallback, colorLabel, color,
//                 roughness, gloss, metalness, prepare(mesh) }. The first part that matches a mesh takes it;
//                 the part marked fallback takes whatever is left. gloss is how much of the Shine slider the
//                 part takes (0 to 1).
//   sliders       Extra sliders: { id, label, min, max, step, value, decimals }. Shown above the standard ones.
//   roughness     { min, max, value } for the standard Roughness slider.
//   viewDistance(bounds)  Optional. Camera distance for the default view; bounds has height and radius.
//   finish(ctx)   Optional. Replaces the standard rule for turning slider values into material finish.
export function createMockup(config) {
  const $ = id => document.getElementById(id)
  const app = $('app')
  const background = config.background || '#d9d9d6'
  const artwork = Object.assign({ label: 'Artwork', wrap: 'around', seamTurn: 0.25, size: [1800, 900], height: 1024, roughness: 0.78 }, config.artwork)
  const roughness = Object.assign({ min: 0.12, max: 0.9, value: 0.42 }, config.roughness)
  const extraSliders = config.sliders || []
  const colorParts = config.parts.filter(part => part.colorLabel)

  // ---------- Page layout ----------
  const sliderRow = slider => el('div', { class: 'ctrl-row' }, [
    el('div', { class: 'ctrl-label', text: `${slider.label} ` }, [
      el('span', { id: `${slider.id}Val`, text: Number(slider.value).toFixed(slider.decimals == null ? 2 : slider.decimals) }),
    ]),
    el('input', { type: 'range', id: slider.id, min: slider.min, max: slider.max, step: slider.step == null ? 0.01 : slider.step, value: slider.value }),
  ])
  const colorRow = (id, label, value) => el('div', { class: 'color-row' }, [
    el('div', { class: 'ctrl-label', text: label }),
    el('input', { type: 'color', id, value, 'aria-label': label }),
  ])
  const exportRow = (label, format) => el('div', { class: 'export-row' }, [
    el('div', { class: 'export-format', text: label }),
    ...[[720, '720P'], [1080, '1080P'], [2160, '4K']].map(([height, text]) =>
      el('button', { class: 'export-option', type: 'button', 'data-format': format, 'data-height': height, 'data-fxkits-export': true, text })),
  ])

  app.append(
    el('div', { id: 'loading', text: config.loadingText || 'Loading' }),
    el('div', { id: 'hint', text: 'Drag to orbit - right drag to pan - scroll to zoom' }),
    el('div', { id: 'ui' }, [
      el('div', { id: 'toolName', text: config.title }),
      el('div', { class: 'sep' }),
      el('div', { class: 'mode-label', text: artwork.label }),
      el('div', { id: 'uploadSpec', class: 'upload-spec', text: `${artwork.size[0]} x ${artwork.size[1]} px` }),
      el('div', { class: 'sep' }),
      el('div', { class: 'upload-group' }, [
        el('button', { id: 'uploadWrapBtn', type: 'button', text: 'Upload Design' }),
        el('button', { id: 'clearWrapBtn', type: 'button', 'aria-label': 'Remove design', title: 'Remove design', html: '&times;' }),
      ]),
      el('input', { type: 'file', id: 'wrapFile', accept: 'image/*' }),
      el('div', { class: 'sep' }),
      el('button', { id: 'resetBtn', type: 'button', text: 'Reset View' }),
      el('div', { id: 'exportWrap', class: 'export-wrap' }, [
        el('button', { id: 'exportBtn', type: 'button', 'aria-haspopup': 'true', 'aria-expanded': 'false', text: 'Export' }),
        el('div', { id: 'exportMenu', class: 'export-menu', role: 'menu' }, [
          el('div', { class: 'export-title', text: 'Export Quality' }),
          el('div', { class: 'export-toggles' }, [
            el('label', { class: 'export-toggle', for: 'transparentExport', text: 'Transparent PNG ' }, [el('input', { id: 'transparentExport', type: 'checkbox' })]),
            el('label', { class: 'export-toggle', for: 'shadowExport', text: 'Hide Shadow ' }, [el('input', { id: 'shadowExport', type: 'checkbox' })]),
          ]),
          exportRow('PNG', 'png'),
          exportRow('JPG', 'jpg'),
          el('button', { id: 'export3dBtn', class: 'export-3d', type: 'button', 'data-fxkits-export': true, text: '3D File ' }, [el('span', { text: 'GLB' })]),
        ]),
      ]),
    ]),
    el('div', { id: 'panel' }, [
      ...extraSliders.map(sliderRow),
      sliderRow({ id: 'roughness', label: 'Roughness', min: roughness.min, max: roughness.max, value: roughness.value }),
      sliderRow({ id: 'shine', label: 'Shine', min: 0, max: 1, value: config.shine == null ? 0.3 : config.shine }),
      sliderRow({ id: 'tilt', label: 'Tilt', min: -0.45, max: 0.45, value: 0 }),
      colorRow('bgColor', 'Background', background),
      ...colorParts.map(part => colorRow(`${part.id}Color`, part.colorLabel, part.color)),
    ]),
  )

  // ---------- Scene ----------
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true })
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
  renderer.setSize(innerWidth, innerHeight)
  renderer.outputColorSpace = THREE.SRGBColorSpace
  renderer.toneMapping = THREE.ACESFilmicToneMapping
  renderer.toneMappingExposure = 1.05
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = THREE.PCFSoftShadowMap
  app.prepend(renderer.domElement)

  const scene = new THREE.Scene()
  scene.background = new THREE.Color(background)

  const camera = new THREE.PerspectiveCamera(36, innerWidth / innerHeight, 0.05, 100)
  camera.position.set(0, 0.55, 7.2)

  const controls = new OrbitControls(camera, renderer.domElement)
  controls.enableDamping = true
  controls.dampingFactor = 0.055
  controls.minDistance = 2.2
  controls.maxDistance = 24
  controls.target.set(0, 0, 0)

  const root = new THREE.Group()
  scene.add(root)

  const pmrem = new THREE.PMREMGenerator(renderer)
  const envTexture = studioEnvTexture()
  scene.environment = pmrem.fromEquirectangular(envTexture).texture
  envTexture.dispose()
  pmrem.dispose()

  scene.add(new THREE.HemisphereLight(0xffffff, 0xb6b6b0, 1.5))
  const key = new THREE.DirectionalLight(0xffffff, 2.6)
  key.position.set(-3, 4.5, 3.5)
  key.castShadow = true
  key.shadow.mapSize.set(2048, 2048)
  scene.add(key)
  const rim = new THREE.DirectionalLight(0xffffff, 1.5)
  rim.position.set(4, 3, -4)
  scene.add(rim)

  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(18, 18),
    new THREE.ShadowMaterial({ color: 0x000000, opacity: 0.13 })
  )
  floor.rotation.x = -Math.PI / 2
  floor.position.y = -2.18
  floor.receiveShadow = true
  scene.add(floor)

  // ---------- Materials ----------
  const materials = {}
  config.parts.forEach(part => {
    materials[part.id] = part.artwork
      ? new THREE.MeshPhysicalMaterial({
        color: 0xffffff, metalness: 0, roughness: artwork.roughness, envMapIntensity: ENV_LEVEL,
        clearcoat: 0, clearcoatRoughness: 0.4, side: THREE.DoubleSide,
      })
      : new THREE.MeshPhysicalMaterial({
        color: part.color || '#cccccc', metalness: part.metalness || 0,
        roughness: part.roughness == null ? roughness.value : part.roughness,
        envMapIntensity: part.metalness ? 1 : ENV_LEVEL, clearcoat: 0.3, clearcoatRoughness: 0.37,
      })
  })
  const artworkPart = config.parts.find(part => part.artwork)
  const artworkMaterial = artworkPart ? materials[artworkPart.id] : null

  // ---------- Artwork ----------
  const bounds = { center: new THREE.Vector3(), height: MODEL_SIZE, radius: 1 }
  let wrapImage = null
  let useDefaultArtwork = true
  let labelCanvas = null
  let labelTexture = null
  let labelWidth = artwork.size[0]
  let labelHeight = artwork.size[1]

  function makeDefaultLabelCanvas() {
    const cv = document.createElement('canvas')
    cv.width = labelWidth; cv.height = labelHeight
    const cx = cv.getContext('2d')
    cx.fillStyle = '#ffffff'
    cx.fillRect(0, 0, cv.width, cv.height)
    if (artwork.drawDefault) artwork.drawDefault(cx, cv.width, cv.height)
    return cv
  }

  function rebuildLabelTexture() {
    if (!artworkMaterial) return
    if (!labelCanvas) labelCanvas = makeDefaultLabelCanvas()
    const cx = labelCanvas.getContext('2d')
    cx.fillStyle = '#ffffff'
    cx.fillRect(0, 0, labelCanvas.width, labelCanvas.height)
    if (wrapImage) drawSmartFit(cx, wrapImage, 0, 0, labelCanvas.width, labelCanvas.height)
    else if (useDefaultArtwork) cx.drawImage(makeDefaultLabelCanvas(), 0, 0)

    if (!labelTexture) {
      labelTexture = new THREE.CanvasTexture(labelCanvas)
      labelTexture.colorSpace = THREE.SRGBColorSpace
      labelTexture.wrapS = THREE.RepeatWrapping
      labelTexture.wrapT = THREE.ClampToEdgeWrapping
      // A model's own texture coordinates count rows from the top; the wrapped ones count from the bottom.
      labelTexture.flipY = artwork.wrap !== 'uv'
      labelTexture.anisotropy = renderer.capabilities.getMaxAnisotropy()
    }
    artworkMaterial.map = labelTexture
    labelTexture.needsUpdate = true
    artworkMaterial.needsUpdate = true
  }

  function setArtworkShape(aspect) {
    labelHeight = artwork.height
    labelWidth = Math.round(labelHeight * aspect / 10) * 10
    labelCanvas = null
    if (labelTexture) { labelTexture.dispose(); labelTexture = null }
    $('uploadSpec').textContent = `${labelWidth} x ${labelHeight} px`
  }

  // ---------- Model ----------
  // How far back the camera sits in the default view: far enough to show the whole model with room around it.
  // The tool opens on this view and Reset View returns to it.
  function defaultViewDistance() {
    if (config.viewDistance) return config.viewDistance(bounds)
    // Far enough for the model's bounding sphere to fit the view, with room around it.
    const sphere = Math.hypot(bounds.height / 2, bounds.radius)
    return 1.6 * sphere / Math.sin(THREE.MathUtils.degToRad(camera.fov / 2))
  }
  function resetView() {
    camera.position.set(bounds.center.x, bounds.center.y + bounds.height * 0.08, bounds.center.z + defaultViewDistance())
    controls.target.copy(bounds.center)
    controls.update()
  }

  function normalizeModel(object) {
    const box = new THREE.Box3().setFromObject(object)
    const size = box.getSize(new THREE.Vector3())
    const center = box.getCenter(new THREE.Vector3())
    object.position.sub(center)
    object.scale.setScalar(MODEL_SIZE / Math.max(size.x, size.y, size.z))
    const scaledBox = new THREE.Box3().setFromObject(object)
    const scaledSize = scaledBox.getSize(new THREE.Vector3())
    bounds.height = scaledSize.y
    bounds.radius = Math.max(scaledSize.x, scaledSize.z) * 0.5
    scaledBox.getCenter(bounds.center)
    floor.position.y = scaledBox.min.y - 0.025
    resetView()
  }

  function partFor(mesh) {
    const materialName = (mesh.material && mesh.material.name ? mesh.material.name : '').toLowerCase()
    const meshName = mesh.name.toLowerCase()
    return config.parts.find(part => part.match && part.match(mesh, materialName, meshName))
      || config.parts.find(part => part.fallback)
      || null
  }

  function loadModel() {
    new GLTFLoader().load(
      config.model,
      gltf => {
        const object = gltf.scene
        object.traverse(child => {
          if (!child.isMesh) return
          const part = partFor(child)
          if (!part) return
          if (part.artwork && artwork.wrap === 'around') {
            const aspect = wrapAroundAxis(child, artwork.seamTurn)
            if (aspect) setArtworkShape(aspect)
          }
          if (part.prepare) part.prepare(child)
          child.material = materials[part.id]
          child.castShadow = true
          child.receiveShadow = true
          if (!child.geometry.attributes.normal) child.geometry.computeVertexNormals()
        })
        normalizeModel(object)
        root.add(object)
        rebuildLabelTexture()
        $('loading').classList.add('hidden')
      },
      undefined,
      error => {
        console.error(error)
        $('loading').textContent = 'Model failed'
      }
    )
  }

  // ---------- Controls ----------
  function bindSlider(id, decimals, apply) {
    const input = $(id), output = $(`${id}Val`)
    input.addEventListener('input', () => {
      const v = Number(input.value)
      output.textContent = v.toFixed(decimals)
      apply(v)
    })
  }
  function setSlider(id, value, decimals) {
    $(id).value = value
    $(`${id}Val`).textContent = Number(value).toFixed(decimals)
  }
  const sliderValues = () => {
    const values = { roughness: Number($('roughness').value), shine: Number($('shine').value) }
    extraSliders.forEach(slider => { values[slider.id] = Number($(slider.id).value) })
    return values
  }

  // Shine is the gloss layer: how strong it is and how sharp its reflections are. It never changes how much
  // light a surface receives, so the colours hold while the highlights tighten. Each part takes its own share.
  function applyFinish() {
    const values = sliderValues()
    if (config.finish) { config.finish({ values, materials, parts: config.parts }); return }
    config.parts.forEach(part => {
      if (part.artwork) return
      const material = materials[part.id]
      material.roughness = part.roughness == null ? values.roughness : part.roughness
      material.clearcoat = values.shine * (part.gloss == null ? 1 : part.gloss)
      material.clearcoatRoughness = 0.5 - 0.42 * values.shine
    })
  }
  extraSliders.forEach(slider => bindSlider(slider.id, slider.decimals == null ? 2 : slider.decimals, applyFinish))
  bindSlider('roughness', 2, applyFinish)
  bindSlider('shine', 2, applyFinish)
  bindSlider('tilt', 2, v => { root.rotation.z = v })
  applyFinish()

  function setSceneBackground(hex) {
    scene.background.set(hex)
    document.body.style.backgroundColor = hex
    $('loading').style.background = hex
    $('bgColor').value = hex
  }
  setSceneBackground(background)
  $('bgColor').addEventListener('input', e => setSceneBackground(e.target.value))
  colorParts.forEach(part => {
    $(`${part.id}Color`).addEventListener('input', e => materials[part.id].color.set(e.target.value))
  })

  $('uploadWrapBtn').addEventListener('click', () => $('wrapFile').click())
  $('wrapFile').addEventListener('change', e => {
    const file = e.target.files[0]
    if (!file) return
    const img = new Image()
    img.onload = () => {
      useDefaultArtwork = false
      wrapImage = img
      rebuildLabelTexture()
    }
    img.src = URL.createObjectURL(file)
  })
  $('clearWrapBtn').addEventListener('click', () => {
    useDefaultArtwork = false
    wrapImage = null
    $('wrapFile').value = ''
    rebuildLabelTexture()
  })

  $('resetBtn').addEventListener('click', () => {
    root.rotation.set(0, 0, 0)
    setSlider('tilt', 0, 2)
    resetView()
  })

  // ---------- Export ----------
  function closeExportMenu() {
    $('exportWrap').classList.remove('open')
    $('exportBtn').setAttribute('aria-expanded', 'false')
  }

  // Renders the scene larger than the requested size and scales it down, which smooths edges and fine print
  // far better than rendering at the final size. The oversize factor is 2 where the graphics card allows it.
  function exportImage(format, targetHeight) {
    const originalPixelRatio = renderer.getPixelRatio()
    const originalSize = renderer.getSize(new THREE.Vector2())
    const originalBackground = scene.background
    const originalFloorVisible = floor.visible
    const width = Math.round(targetHeight * innerWidth / innerHeight)
    const mime = format === 'jpg' ? 'image/jpeg' : 'image/png'
    const limit = Math.min(EXPORT_MAX_SIDE, renderer.capabilities.maxTextureSize || EXPORT_MAX_SIDE)
    const oversize = Math.max(1, Math.min(2, limit / Math.max(width, targetHeight)))

    if (format === 'png' && $('transparentExport').checked) scene.background = null
    if ($('shadowExport').checked) floor.visible = false
    renderer.setPixelRatio(1)
    renderer.setSize(Math.round(width * oversize), Math.round(targetHeight * oversize), false)
    renderer.render(scene, camera)

    const out = document.createElement('canvas')
    out.width = width
    out.height = targetHeight
    const cx = out.getContext('2d')
    cx.imageSmoothingEnabled = true
    cx.imageSmoothingQuality = 'high'
    cx.drawImage(renderer.domElement, 0, 0, width, targetHeight)

    scene.background = originalBackground
    floor.visible = originalFloorVisible
    renderer.setPixelRatio(originalPixelRatio)
    renderer.setSize(originalSize.x, originalSize.y, false)
    renderer.render(scene, camera)

    const label = targetHeight >= 2160 ? '4k' : `${targetHeight}p`
    out.toBlob(blob => {
      if (!blob) return
      const url = URL.createObjectURL(blob)
      downloadUrl(url, `${config.fileName}-${label}.${format === 'jpg' ? 'jpg' : 'png'}`)
      setTimeout(() => URL.revokeObjectURL(url), 4000)
    }, mime, 0.96)
  }

  function exportGlb() {
    new GLTFExporter().parse(
      root,
      result => {
        const binary = result instanceof ArrayBuffer
        const blob = binary
          ? new Blob([result], { type: 'model/gltf-binary' })
          : new Blob([JSON.stringify(result)], { type: 'model/gltf+json' })
        const url = URL.createObjectURL(blob)
        downloadUrl(url, `${config.fileName}.${binary ? 'glb' : 'gltf'}`)
        setTimeout(() => URL.revokeObjectURL(url), 4000)
      },
      error => console.error(error),
      { binary: true, embedImages: true, trs: false }
    )
  }

  $('exportBtn').addEventListener('click', event => {
    event.stopPropagation()
    const isOpen = $('exportWrap').classList.toggle('open')
    $('exportBtn').setAttribute('aria-expanded', String(isOpen))
  })
  document.querySelectorAll('.export-option[data-format]').forEach(btn => {
    btn.addEventListener('click', () => {
      exportImage(btn.dataset.format, Number(btn.dataset.height))
      closeExportMenu()
    })
  })
  $('export3dBtn').addEventListener('click', () => {
    exportGlb()
    closeExportMenu()
  })
  document.addEventListener('click', event => {
    if (!$('exportWrap').contains(event.target)) closeExportMenu()
  })

  // ---------- Motion and the render loop ----------
  const motion = createMotion({
    THREE, renderer, scene, camera, controls, root, floor,
    getBounds: () => ({ center: bounds.center, height: bounds.height, floorY: floor.position.y }),
    toolbarAnchor: $('exportWrap'),
    exportMenu: $('exportMenu'),
    exportMenuAnchor: $('export3dBtn'),
    closeExportMenu,
    hideShadow: () => $('shadowExport').checked,
    name: config.fileName,
  })

  window.addEventListener('resize', () => {
    if (motion.state.exporting) return
    camera.aspect = innerWidth / innerHeight
    camera.updateProjectionMatrix()
    renderer.setSize(innerWidth, innerHeight)
  })

  function animate(now) {
    requestAnimationFrame(animate)
    controls.update()
    motion.render(now)
  }

  loadModel()
  animate()

  return { THREE, renderer, scene, camera, controls, root, floor, materials, bounds, motion, rebuildLabelTexture }
}
