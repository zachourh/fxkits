// The shared engine behind the InitialConcept 3D mockup editors.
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
import { createMotion } from '/mockup-motion.js?v=4'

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

// A small repeating normal map of twill weave: fine diagonal ribs broken into threads. It gives cloth parts
// their texture under the studio lights without needing an image file.
let weaveTexture = null
function fabricWeave(renderer) {
  if (weaveTexture) return weaveTexture
  const size = 256, rib = 8
  const height = (x, y) => {
    const diagonal = Math.sin((x + y) * Math.PI * 2 / rib)
    const thread = Math.sin((x - y) * Math.PI * 2 / (rib * 4))
    return 0.5 + 0.38 * diagonal + 0.12 * thread * diagonal
  }
  const cv = document.createElement('canvas')
  cv.width = cv.height = size
  const cx = cv.getContext('2d')
  const image = cx.createImageData(size, size)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (height(x + 1, y) - height(x - 1, y)) * 1.6
      const dy = (height(x, y + 1) - height(x, y - 1)) * 1.6
      const inv = 1 / Math.hypot(dx, dy, 1)
      const i = (y * size + x) * 4
      image.data[i] = (-dx * inv * 0.5 + 0.5) * 255
      image.data[i + 1] = (-dy * inv * 0.5 + 0.5) * 255
      image.data[i + 2] = (inv * 0.5 + 0.5) * 255
      image.data[i + 3] = 255
    }
  }
  cx.putImageData(image, 0, 0)
  weaveTexture = new THREE.CanvasTexture(cv)
  weaveTexture.wrapS = weaveTexture.wrapT = THREE.RepeatWrapping
  weaveTexture.anisotropy = renderer.capabilities.getMaxAnisotropy()
  return weaveTexture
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
//   build()       Optional, instead of model: returns a THREE.Object3D made in code. Its meshes are matched to
//                 parts the same way, by the name of the material they are created with.
//   loadingText   Shown while the model loads.
//   background    Starting background colour.
//   artwork       { label, wrap: 'around' | 'uv', seamTurn, size: [w, h], height, roughness, drawDefault(cx, w, h),
//                   base, padding, fabric: [u, v] }
//                 'around' wraps the design once around a round part and measures the part for its true shape.
//                 'uv' uses the model's own texture coordinates and the given size.
//                 base names a part: the artwork area is filled with that part's colour before the design is
//                 drawn, so a logo with a transparent background sits on the product's own colour.
//                 padding keeps a design that does not match the area's shape away from its edges (0 to 0.4).
//                 fabric gives the artwork area a cloth weave, repeated [u, v] times across it.
//                 decal: the artwork part is a thin layer lying over another part. It is see-through wherever
//                 the design is, so the product shows around a logo. Its flat texture coordinates are the
//                 model's second set; textures { normal, normalScale } use the first set.
//                 sideways (with controls): adds a Left / Right slider and allows a smaller logo.
//                 controls (decal only): adds Logo Size and Logo Position sliders and a Print choice of
//                 Flat, Stitched (raised embroidery with thread texture) or Patch (a bordered badge).
//   parts         Array of { id, match(mesh, materialName, meshName), artwork, fallback, colorLabel, color,
//                 roughness, gloss, metalness, fabric, sheen, textures, prepare(mesh) }. textures is
//                 { shade, normal, normalScale }: image files laid out on the model's own texture coordinates.
//                 shade is a grey image of folds and seams that the part's colour is multiplied over; normal is
//                 the surface relief. sheen (0 to 1) is the soft glow cloth has at glancing angles.
//                 fabric is how many times the cloth
//                 weave repeats per unit of the part's texture coordinates; it also gives the part a soft sheen. The first part that matches a mesh takes it;
//                 the part marked fallback takes whatever is left. gloss is how much of the Shine slider the
//                 part takes (0 to 1).
//   sliders       Extra sliders: { id, label, min, max, step, value, decimals }. Shown above the standard ones.
//   roughness     { min, max, value } for the standard Roughness slider. false leaves the slider out; each
//                 part then needs its own roughness.
//   shine         Starting value of the Shine slider. false leaves the slider out, for products with no glossy surface.
//   tilt          false leaves the Tilt slider out.
//   viewDistance(bounds)  Optional. Camera distance for the default view; bounds has height and radius.
//   viewAngle     Optional { turn, rise } in degrees for the default view. Without it the view is straight on.
//   lightLevel    Optional. Strength of the direct lights, 1 by default. Pale products want about 0.6.
//   credit        Optional HTML shown small in a corner, for models whose licence asks for attribution.
//   onReady(ctx)  Optional. Called once the model is in the scene, with { object, materials, renderer }.
//   finish(ctx)   Optional. Replaces the standard rule for turning slider values into material finish.
export function createMockup(config) {
  const $ = id => document.getElementById(id)
  const app = $('app')
  const background = config.background || '#d9d9d6'
  const artwork = Object.assign({ label: 'Artwork', wrap: 'around', seamTurn: 0.25, size: [1800, 900], height: 1024, roughness: 0.78 }, config.artwork)
  const roughness = Object.assign({ min: 0.12, max: 0.9, value: 0.42 }, config.roughness)
  const extraSliders = config.sliders || []
  const colorParts = config.parts.filter(part => part.colorLabel)
  const hasShine = config.shine !== false
  const hasRoughness = config.roughness !== false
  const hasTilt = config.tilt !== false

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

  const logoControls = Boolean(artwork.decal && artwork.controls)
  const printChoice = (id, text, checked) => el('label', { class: 'seg-option', for: id }, [
    el('input', { type: 'radio', name: 'printMethod', id, checked }),
    el('span', { text }),
  ])
  const logoRows = logoControls ? [
    sliderRow({ id: 'logoSize', label: 'Logo Size', min: artwork.sideways ? 0.15 : 0.3, max: 1, value: 0.75 }),
    sliderRow({ id: 'logoPosition', label: 'Logo Position', min: -1, max: 1, value: 0 }),
    artwork.sideways ? sliderRow({ id: 'logoSide', label: 'Left / Right', min: -1, max: 1, value: 0 }) : null,
    el('div', { id: 'logoDepthRow', hidden: true }, [
      sliderRow({ id: 'logoDepth', label: 'Depth', min: 0, max: 1, value: 0.5 }),
    ]),
    el('div', { class: 'ctrl-row' }, [
      el('div', { class: 'ctrl-label', text: 'Print' }),
      el('div', { class: 'seg' }, [
        printChoice('printFlat', 'Flat', true),
        printChoice('printStitched', 'Stitched', false),
        printChoice('printPatch', 'Patch', false),
      ]),
    ]),
    el('div', { id: 'patchMarginRow', hidden: true }, [
      sliderRow({ id: 'patchMargin', label: 'Patch Margin', min: 0.04, max: 0.16, value: 0.075, decimals: 3, step: 0.005 }),
    ]),
    el('div', { class: 'color-row', id: 'patchColorRow', hidden: true }, [
      el('div', { class: 'ctrl-label', text: 'Patch Color' }),
      el('input', { type: 'color', id: 'patchColor', value: '#f2f0ea', 'aria-label': 'Patch Color' }),
    ]),
  ] : []

  app.append(
    el('div', { id: 'loading', text: config.loadingText || 'Loading' }),
    el('div', { id: 'hint', text: 'Drag to orbit - right drag to pan - scroll to zoom' }),
    config.credit ? el('div', { id: 'credit', html: config.credit }) : null,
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
      ...logoRows,
      hasRoughness ? sliderRow({ id: 'roughness', label: 'Roughness', min: roughness.min, max: roughness.max, value: roughness.value }) : null,
      hasShine ? sliderRow({ id: 'shine', label: 'Shine', min: 0, max: 1, value: config.shine == null ? 0.3 : config.shine }) : null,
      hasTilt ? sliderRow({ id: 'tilt', label: 'Tilt', min: -0.45, max: 0.45, value: 0 }) : null,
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

  // lightLevel dims the direct lights for pale products, which otherwise burn out to flat white.
  const lightLevel = config.lightLevel == null ? 1 : config.lightLevel
  scene.add(new THREE.HemisphereLight(0xffffff, 0xb6b6b0, 1.5 * lightLevel))
  const key = new THREE.DirectionalLight(0xffffff, 2.6 * lightLevel)
  key.position.set(-3, 4.5, 3.5)
  key.castShadow = true
  key.shadow.mapSize.set(2048, 2048)
  key.shadow.normalBias = 0.03          // stops thin parts from casting speckled shadows on themselves
  scene.add(key)
  const rim = new THREE.DirectionalLight(0xffffff, 1.5 * lightLevel)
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
        clearcoat: 0, clearcoatRoughness: 0.4, side: artwork.decal ? THREE.FrontSide : THREE.DoubleSide,
      })
      : new THREE.MeshPhysicalMaterial({
        color: part.color || '#cccccc', metalness: part.metalness || 0,
        roughness: part.roughness == null ? roughness.value : part.roughness,
        envMapIntensity: part.metalness ? 1 : ENV_LEVEL, clearcoat: 0.3, clearcoatRoughness: 0.37,
      })
  })
  const artworkPart = config.parts.find(part => part.artwork)
  const artworkMaterial = artworkPart ? materials[artworkPart.id] : null

  // Cloth: a woven surface texture and a soft sheen at glancing angles, with no gloss layer.
  function makeFabric(material, repeat) {
    const weave = fabricWeave(renderer).clone()
    weave.repeat.set(repeat[0], repeat[1])
    weave.needsUpdate = true
    material.normalMap = weave
    material.normalScale = new THREE.Vector2(0.45, 0.45)
    material.sheen = 0.22           // kept low: a strong sheen turns dark cloth grey
    material.sheenRoughness = 0.8
    material.sheenColor = new THREE.Color(0xffffff)
    material.clearcoat = 0
  }
  config.parts.forEach(part => {
    if (part.fabric && !part.artwork) makeFabric(materials[part.id], [part.fabric, part.fabric])
  })
  if (artworkMaterial && artwork.fabric) makeFabric(artworkMaterial, artwork.fabric)

  // Image textures drawn for the model itself. Parts that share a file share one loaded texture.
  const textureLoader = new THREE.TextureLoader()
  const loadedTextures = {}
  function modelTexture(url, isColor) {
    if (!loadedTextures[url]) {
      const texture = textureLoader.load(url)
      texture.flipY = false                       // glTF texture coordinates count rows from the top
      texture.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace
      texture.anisotropy = renderer.capabilities.getMaxAnisotropy()
      loadedTextures[url] = texture
    }
    return loadedTextures[url]
  }
  function applyTextures(material, textures) {
    if (textures.shade) material.map = modelTexture(textures.shade, true)
    if (textures.normal) {
      material.normalMap = modelTexture(textures.normal, false)
      const strength = textures.normalScale == null ? 1 : textures.normalScale
      material.normalScale = new THREE.Vector2(strength, strength)
    }
  }
  const isCloth = part => Boolean(part.fabric || part.sheen)
  // Cloth glows in its own colour at glancing angles. A white glow would turn dark cloth grey.
  function tintSheen(part) {
    const material = materials[part.id]
    material.sheenColor.copy(material.color).lerp(new THREE.Color(0xffffff), 0.25)
  }
  config.parts.forEach(part => {
    const material = materials[part.id]
    if (part.textures && !part.artwork) applyTextures(material, part.textures)
    if (part.sheen) {
      material.sheen = part.sheen
      material.sheenRoughness = 0.8
      material.sheenColor = new THREE.Color()
      material.clearcoat = 0
      tintSheen(part)
    }
  })
  if (artworkMaterial && artwork.decal) {
    artworkMaterial.transparent = true
    artworkMaterial.depthWrite = false
    artworkMaterial.polygonOffset = true
    artworkMaterial.polygonOffsetFactor = -2
    artworkMaterial.polygonOffsetUnits = -2
    if (artwork.textures) applyTextures(artworkMaterial, { normal: artwork.textures.normal, normalScale: artwork.textures.normalScale })
  }

  // ---------- Artwork ----------
  const bounds = { center: new THREE.Vector3(), height: MODEL_SIZE, radius: 1 }
  let wrapImage = null
  let useDefaultArtwork = true
  let labelCanvas = null
  let labelTexture = null
  let labelWidth = artwork.size[0]
  let labelHeight = artwork.size[1]

  function rebuildLabelTexture() {
    if (!artworkMaterial) return
    if (!labelCanvas) {
      labelCanvas = document.createElement('canvas')
      labelCanvas.width = labelWidth
      labelCanvas.height = labelHeight
    }
    const cx = labelCanvas.getContext('2d')
    const w = labelCanvas.width, h = labelCanvas.height
    cx.save()
    if (artwork.decal) {
      // A layer over the product: empty wherever there is no design, with a clear rim so the design's
      // edge pixels cannot smear past the artwork area.
      cx.clearRect(0, 0, w, h)
      cx.beginPath()
      cx.rect(2, 2, w - 4, h - 4)
      cx.clip()
    } else {
      cx.fillStyle = artwork.base ? $(`${artwork.base}Color`).value : '#ffffff'
      cx.fillRect(0, 0, w, h)
    }
    if (logoControls) {
      drawLogo(cx, w, h)
    } else if (wrapImage) {
      const fits = Math.abs(wrapImage.width / wrapImage.height - w / h) / (w / h) <= 0.04
      const pad = fits ? 0 : (artwork.padding || 0)
      drawSmartFit(cx, wrapImage, w * pad, h * pad, w * (1 - 2 * pad), h * (1 - 2 * pad))
    } else if (useDefaultArtwork && artwork.drawDefault) {
      artwork.drawDefault(cx, w, h)
    }
    cx.restore()

    if (!labelTexture) {
      labelTexture = new THREE.CanvasTexture(labelCanvas)
      labelTexture.colorSpace = THREE.SRGBColorSpace
      labelTexture.wrapS = artwork.decal ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping
      if (artwork.decal) labelTexture.channel = 1
      labelTexture.wrapT = THREE.ClampToEdgeWrapping
      // A model's own texture coordinates count rows from the top; the wrapped ones count from the bottom.
      labelTexture.flipY = artwork.wrap !== 'uv'
      labelTexture.anisotropy = renderer.capabilities.getMaxAnisotropy()
    }
    artworkMaterial.map = labelTexture
    labelTexture.needsUpdate = true
    artworkMaterial.needsUpdate = true
  }

  // ---------- Logo placement and print method ----------
  // The logo is drawn at the chosen size and height. Stitched and Patch also build a relief texture, so the
  // studio lights pick out raised thread and a raised badge instead of a flat print.
  let defaultLogo = null
  let reliefCanvas = null
  let reliefTexture = null
  const printMethod = () => $('printPatch').checked ? 'patch' : $('printStitched').checked ? 'stitched' : 'flat'

  function logoSource(w, h) {
    if (wrapImage) return wrapImage
    if (!useDefaultArtwork || !artwork.drawDefault) return null
    if (!defaultLogo) {
      // defaultSize lets the stand-in logo be its own shape, so it can travel the whole area like an upload
      const [lw, lh] = artwork.defaultSize || [w, h]
      defaultLogo = document.createElement('canvas')
      defaultLogo.width = lw
      defaultLogo.height = lh
      artwork.drawDefault(defaultLogo.getContext('2d'), lw, lh)
    }
    return defaultLogo
  }

  // The logo's shape filled with one flat colour, for drawing into the relief.
  function silhouette(image, dw, dh, color) {
    const cv = document.createElement('canvas')
    cv.width = Math.max(1, Math.round(dw))
    cv.height = Math.max(1, Math.round(dh))
    const c = cv.getContext('2d')
    c.drawImage(image, 0, 0, cv.width, cv.height)
    c.globalCompositeOperation = 'source-in'
    c.fillStyle = color
    c.fillRect(0, 0, cv.width, cv.height)
    return cv
  }

  // The logo's shape grown outward by a radius, as a mask: the outline a patch is cut to. It is made by
  // stamping the shape all the way round a circle. The mask is larger than the logo by radius on every side.
  const grownCache = { image: null, entries: {} }
  function grownShape(image, dw, dh, radius) {
    // Moving the logo or recolouring the patch reuses the outline; only a new logo or size redraws it.
    if (grownCache.image !== image) { grownCache.image = image; grownCache.entries = {} }
    const key = `${Math.round(dw)}x${Math.round(dh)}r${Math.round(radius)}`
    if (grownCache.entries[key]) return grownCache.entries[key]
    const room = Math.ceil(radius) + 2
    const width = Math.round(dw) + room * 2, height = Math.round(dh) + room * 2
    // stamped at half size, which is four times less work, then enlarged
    const half = 0.5
    const shape = silhouette(image, dw * half, dh * half, '#ffffff')
    const small = document.createElement('canvas')
    small.width = Math.ceil(width * half)
    small.height = Math.ceil(height * half)
    const c = small.getContext('2d')
    c.drawImage(shape, room * half, room * half)
    for (const [reach, steps] of [[1, 48], [0.66, 24], [0.33, 12]]) {
      for (let i = 0; i < steps; i++) {
        const angle = i / steps * Math.PI * 2
        c.drawImage(shape, (room + Math.cos(angle) * radius * reach) * half, (room + Math.sin(angle) * radius * reach) * half)
      }
    }
    const cv = document.createElement('canvas')
    cv.width = width
    cv.height = height
    const full = cv.getContext('2d')
    full.imageSmoothingQuality = 'high'
    full.drawImage(small, 0, 0, small.width / half, small.height / half)
    const keys = Object.keys(grownCache.entries)
    if (keys.length > 6) delete grownCache.entries[keys[0]]
    return (grownCache.entries[key] = { canvas: cv, room })
  }
  function tinted(mask, color) {
    const cv = document.createElement('canvas')
    cv.width = mask.width
    cv.height = mask.height
    const c = cv.getContext('2d')
    c.drawImage(mask, 0, 0)
    c.globalCompositeOperation = 'source-in'
    c.fillStyle = color
    c.fillRect(0, 0, cv.width, cv.height)
    return cv
  }

  // Where the logo last landed in the artwork area, for anything that needs to report it (a spec sheet).
  let logoPlacement = null
  function drawLogo(cx, w, h) {
    const method = printMethod()
    const image = logoSource(w, h)
    // how far the patch reaches past the logo, as a share of the artwork area's height
    const margin = method === 'patch' ? Number($('patchMargin').value) : 0
    const edge = h * (method === 'patch' ? margin + 0.07 : (artwork.padding || 0.04))   // room kept clear around the logo
    let box = null, logoBox = null
    if (image) {
      const size = Number($('logoSize').value)
      const position = Number($('logoPosition').value)
      const ratio = Math.min((w - 2 * edge) / image.width, (h - 2 * edge) / image.height) * size
      const dw = image.width * ratio, dh = image.height * ratio
      const side = $('logoSide') ? Number($('logoSide').value) : 0
      const x = (w - dw) / 2 + side * (w - 2 * edge - dw) / 2
      const y = (h - dh) / 2 - position * (h - 2 * edge - dh) / 2
      box = logoBox = { x, y, dw, dh }
      const pad = h * (margin || 0.075), line = h * 0.034
      let patchShape = null
      if (method === 'patch') {
        // The patch is cut to the logo's own outline: a border band around a face, both following the shape.
        const patch = $('patchColor').value
        const outer = grownShape(image, dw, dh, pad)
        const face = grownShape(image, dw, dh, pad - line)
        patchShape = { outer, face }
        cx.save()
        cx.shadowColor = 'rgba(0,0,0,0.5)'
        cx.shadowBlur = h * 0.02
        cx.shadowOffsetY = h * 0.008
        cx.drawImage(tinted(outer.canvas, '#' + new THREE.Color(patch).multiplyScalar(0.62).getHexString()), x - outer.room, y - outer.room)
        cx.restore()
        cx.drawImage(tinted(face.canvas, patch), x - face.room, y - face.room)
        cx.drawImage(image, x, y, dw, dh)
        box = { x: x - pad, y: y - pad, dw: dw + 2 * pad, dh: dh + 2 * pad }
      } else if (method === 'stitched') {
        cx.save()
        cx.shadowColor = 'rgba(0,0,0,0.55)'
        cx.shadowBlur = h * 0.012
        cx.shadowOffsetY = h * 0.005
        cx.drawImage(image, x, y, dw, dh)
        cx.restore()
      } else {
        cx.drawImage(image, x, y, dw, dh)
      }
      if (method !== 'flat') buildRelief(image, method, w, h, { x, y, dw, dh }, box, patchShape)
    }
    // logo is the design itself, outer includes a patch's border; both in the area's own pixels (w by h)
    logoPlacement = image ? { method, image, placeholder: !wrapImage, logo: logoBox, outer: box, w, h } : null
    applyPrintFinish(image ? method : 'flat')
    raiseLogo(image ? method : 'flat')
  }

  // Really lifts the stitched logo or patch off the cap by moving the artwork layer's points outward, each by
  // the relief's height at that point. Seen from the side the logo then stands proud of the fabric.
  let decalMesh = null
  let decalRest = null             // the layer's points lying flat on the cap
  let reliefHeights = null         // { x0, y0, w, h, data, canvasW, canvasH }: heights 0 to 1 over the logo's area
  function raiseLogo(method) {
    if (!decalMesh) return
    const positions = decalMesh.geometry.attributes.position
    const flat = method === 'flat' || !reliefHeights
    if (flat) {
      positions.array.set(decalRest)
      positions.needsUpdate = true
      return
    }
    const normals = decalMesh.geometry.attributes.normal
    const uvs = decalMesh.geometry.attributes.uv1
    const field = reliefHeights
    // depth in the model's own units; the layer is measured against the artwork area's real width
    const reach = Number($('logoDepth').value) * decalMesh.userData.artworkWidth * 0.045 * (artwork.depth == null ? 1 : artwork.depth)
    const out = positions.array
    for (let i = 0; i < positions.count; i++) {
      const fx = uvs.getX(i) * field.canvasW - field.x0 - 0.5
      const fy = uvs.getY(i) * field.canvasH - field.y0 - 0.5
      let height = 0
      if (fx >= 0 && fy >= 0 && fx < field.w - 1 && fy < field.h - 1) {
        const ix = Math.floor(fx), iy = Math.floor(fy), tx = fx - ix, ty = fy - iy
        const a = iy * field.w + ix, b = a + field.w
        height = (field.data[a] * (1 - tx) + field.data[a + 1] * tx) * (1 - ty)
          + (field.data[b] * (1 - tx) + field.data[b + 1] * tx) * ty
      }
      const lift = height * reach
      out[i * 3] = decalRest[i * 3] + normals.getX(i) * lift
      out[i * 3 + 1] = decalRest[i * 3 + 1] + normals.getY(i) * lift
      out[i * 3 + 2] = decalRest[i * 3 + 2] + normals.getZ(i) * lift
    }
    positions.needsUpdate = true
    decalMesh.geometry.computeBoundingSphere()
  }

  // Paints heights into the red channel and "this is thread" into the green one, softens them into a bevel,
  // then turns the result into a normal map: raised areas catch light on their edges, thread shows as fine ribs.
  // Blurs a grid of numbers in place: two passes of a running average, across then down.
  function softenField(field, w, h, reach) {
    const pass = new Float32Array(w * h)
    for (let round = 0; round < 2; round++) {
      for (let y = 0; y < h; y++) {
        let sum = 0, count = 0
        for (let x = -reach; x < w; x++) {
          if (x + reach < w) { sum += field[y * w + x + reach]; count++ }
          if (x - reach - 1 >= 0) { sum -= field[y * w + x - reach - 1]; count-- }
          if (x >= 0) pass[y * w + x] = sum / count
        }
      }
      for (let x = 0; x < w; x++) {
        let sum = 0, count = 0
        for (let y = -reach; y < h; y++) {
          if (y + reach < h) { sum += pass[(y + reach) * w + x]; count++ }
          if (y - reach - 1 >= 0) { sum -= pass[(y - reach - 1) * w + x]; count-- }
          if (y >= 0) field[y * w + x] = sum / count
        }
      }
    }
  }

  function buildRelief(image, method, fullW, fullH, logo, box, patch) {
    // Worked at half the artwork's size: relief needs less detail than colour, and it keeps the sliders quick.
    const k = 0.5
    const w = Math.round(fullW * k), h = Math.round(fullH * k)
    if (!reliefCanvas) {
      reliefCanvas = document.createElement('canvas')
      reliefCanvas.width = w
      reliefCanvas.height = h
    }
    const sharp = document.createElement('canvas')
    sharp.width = w
    sharp.height = h
    const sc = sharp.getContext('2d', { willReadFrequently: true })   // its pixels are read back below
    sc.fillStyle = '#000000'
    sc.fillRect(0, 0, w, h)
    const place = (canvas, x, y) => sc.drawImage(canvas, x * k, y * k, canvas.width * k, canvas.height * k)
    if (method === 'patch') {
      place(tinted(patch.outer.canvas, 'rgb(215,255,0)'), logo.x - patch.outer.room, logo.y - patch.outer.room)
      place(tinted(patch.face.canvas, 'rgb(120,0,0)'), logo.x - patch.face.room, logo.y - patch.face.room)
      sc.drawImage(silhouette(image, logo.dw * k, logo.dh * k, 'rgb(175,255,0)'), logo.x * k, logo.y * k)
    } else {
      sc.drawImage(silhouette(image, logo.dw * k, logo.dh * k, 'rgb(230,255,0)'), logo.x * k, logo.y * k)
    }
    // shrinking and enlarging again softens every edge into a slope
    const soft = document.createElement('canvas')
    soft.width = Math.round(w / 2)
    soft.height = Math.round(h / 2)
    soft.getContext('2d').drawImage(sharp, 0, 0, soft.width, soft.height)
    sc.drawImage(soft, 0, 0, w, h)

    const margin = 6
    const x0 = Math.max(0, Math.floor(box.x * k) - margin), y0 = Math.max(0, Math.floor(box.y * k) - margin)
    const x1 = Math.min(w, Math.ceil((box.x + box.dw) * k) + margin), y1 = Math.min(h, Math.ceil((box.y + box.dh) * k) + margin)
    const rw = x1 - x0, rh = y1 - y0
    const rc = reliefCanvas.getContext('2d')
    rc.fillStyle = 'rgb(128,128,255)'
    rc.fillRect(0, 0, w, h)
    if (rw < 3 || rh < 3) return
    const src = sc.getImageData(x0, y0, rw, rh).data
    const heights = new Float32Array(rw * rh)
    const raised = new Float32Array(rw * rh)
    reliefHeights = { x0, y0, w: rw, h: rh, data: raised, canvasW: w, canvasH: h }
    const step = Math.PI * 2 / (h / 105)         // one thread, about half a millimetre on the cap
    for (let y = 0; y < rh; y++) {
      const row = (y0 + y) * 0.6 + x0
      for (let x = 0; x < rw; x++) {
        const i = y * rw + x
        const thread = src[i * 4 + 1]
        raised[i] = src[i * 4] / 255
        heights[i] = src[i * 4] * 0.0137 + (thread ? thread * 0.0026 * Math.sin((x + row) * step) : 0)
      }
    }
    // The raised shape gets gentler sides than the shading does: the layer has far fewer points than the
    // texture has pixels, and a sheer wall across them would show as steps.
    // The sides must also stand wholly inside the visible shape. Outside it the layer is see-through, so a
    // side that reached the edge would be half invisible and the shape would seem to float. "inside" measures
    // how deep each point is within the shape, and nothing rises until it is a few pixels in.
    const inside = new Float32Array(rw * rh)
    for (let i = 0; i < raised.length; i++) inside[i] = raised[i] > 0.02 ? 1 : 0
    softenField(raised, rw, rh, 4)
    softenField(inside, rw, rh, 6)
    for (let i = 0; i < raised.length; i++) {
      const t = Math.min(1, Math.max(0, (inside[i] - 0.78) / 0.22))
      raised[i] *= t * t * (3 - 2 * t)
    }

    const out = rc.createImageData(rw, rh)
    const data = out.data
    for (let y = 0; y < rh; y++) {
      const up = (y > 0 ? y - 1 : 0) * rw, down = (y < rh - 1 ? y + 1 : y) * rw
      for (let x = 0; x < rw; x++) {
        const i = y * rw + x
        const dx = heights[x < rw - 1 ? i + 1 : i] - heights[x > 0 ? i - 1 : i]
        const dy = heights[down + x] - heights[up + x]
        const inv = 1 / Math.sqrt(dx * dx + dy * dy + 1)
        const o = i * 4
        data[o] = (0.5 - dx * inv * 0.5) * 255
        data[o + 1] = (0.5 - dy * inv * 0.5) * 255
        data[o + 2] = (inv * 0.5 + 0.5) * 255
        data[o + 3] = 255
      }
    }
    rc.putImageData(out, x0, y0)
    if (!reliefTexture) {
      reliefTexture = new THREE.CanvasTexture(reliefCanvas)
      reliefTexture.flipY = false
      reliefTexture.channel = 1
      reliefTexture.wrapS = reliefTexture.wrapT = THREE.ClampToEdgeWrapping
      reliefTexture.anisotropy = renderer.capabilities.getMaxAnisotropy()
    }
    reliefTexture.needsUpdate = true
  }

  // Flat print takes the fabric's own relief. Thread is a little shinier than the cloth it sits on.
  function applyPrintFinish(method) {
    const flat = method === 'flat'
    const fabricNormal = artwork.textures && artwork.textures.normal ? modelTexture(artwork.textures.normal, false) : null
    const wanted = flat ? fabricNormal : reliefTexture
    const strength = flat ? (artwork.textures && artwork.textures.normalScale != null ? artwork.textures.normalScale : 1) : 1
    if (artworkMaterial.normalMap !== wanted) {
      artworkMaterial.normalMap = wanted
      artworkMaterial.needsUpdate = true
    }
    artworkMaterial.normalScale.set(strength, strength)
    artworkMaterial.roughness = flat ? artwork.roughness : method === 'patch' ? 0.8 : 0.66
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
    const distance = defaultViewDistance()
    if (config.viewAngle) {
      // turn: degrees around the model, 0 is straight on. rise: degrees above eye level.
      const turn = THREE.MathUtils.degToRad(config.viewAngle.turn || 0)
      const rise = THREE.MathUtils.degToRad(config.viewAngle.rise || 0)
      camera.position.set(
        bounds.center.x + distance * Math.sin(turn) * Math.cos(rise),
        bounds.center.y + distance * Math.sin(rise),
        bounds.center.z + distance * Math.cos(turn) * Math.cos(rise))
    } else {
      camera.position.set(bounds.center.x, bounds.center.y + bounds.height * 0.08, bounds.center.z + distance)
    }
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
    // build() hands over a model made in code. It is placed a moment later, once createMockup has returned,
    // so onReady can use the mockup the page is holding.
    if (config.build) {
      setTimeout(() => placeModel(config.build()), 0)
      return
    }
    new GLTFLoader().load(
      config.model,
      gltf => placeModel(gltf.scene),
      undefined,
      error => {
        console.error(error)
        $('loading').textContent = 'Model failed'
      }
    )
  }

  function placeModel(object) {
    {
      {
        object.traverse(child => {
          if (!child.isMesh) return
          const part = partFor(child)
          if (!part) return
          if (part.artwork && artwork.wrap === 'around') {
            const aspect = wrapAroundAxis(child, artwork.seamTurn)
            if (aspect) setArtworkShape(aspect)
          }
          if (part.artwork && logoControls && child.geometry.attributes.uv1) {
            decalMesh = child
            decalRest = child.geometry.attributes.position.array.slice()
            // how wide the artwork area is in the model's units: the layer's width per unit of texture coordinate
            child.geometry.computeBoundingBox()
            const box = child.geometry.boundingBox
            let minU = Infinity, maxU = -Infinity
            const uv = child.geometry.attributes.uv1
            for (let i = 0; i < uv.count; i++) { minU = Math.min(minU, uv.getX(i)); maxU = Math.max(maxU, uv.getX(i)) }
            child.userData.artworkWidth = (box.max.x - box.min.x) / Math.max(0.01, maxU - minU)
          }
          if (part.prepare) part.prepare(child)
          child.material = materials[part.id]
          child.castShadow = !(part.artwork && artwork.decal)
          child.receiveShadow = true
          if (!child.geometry.attributes.normal) child.geometry.computeVertexNormals()
        })
        normalizeModel(object)
        root.add(object)
        rebuildLabelTexture()
        if (config.onReady) config.onReady({ object, materials, renderer })
        $('loading').classList.add('hidden')
      }
    }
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
    const values = { roughness: hasRoughness ? Number($('roughness').value) : roughness.value, shine: hasShine ? Number($('shine').value) : 0.3 }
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
      material.clearcoat = isCloth(part) ? 0 : values.shine * (part.gloss == null ? 1 : part.gloss)
      material.clearcoatRoughness = 0.5 - 0.42 * values.shine
    })
  }
  extraSliders.forEach(slider => bindSlider(slider.id, slider.decimals == null ? 2 : slider.decimals, applyFinish))
  if (hasRoughness) bindSlider('roughness', 2, applyFinish)
  if (hasShine) bindSlider('shine', 2, applyFinish)
  if (hasTilt) bindSlider('tilt', 2, v => { root.rotation.z = v })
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
    $(`${part.id}Color`).addEventListener('input', e => {
      materials[part.id].color.set(e.target.value)
      if (part.sheen) tintSheen(part)
      if (artwork.base === part.id) rebuildLabelTexture()
    })
  })

  if (logoControls) {
    bindSlider('logoSize', 2, rebuildLabelTexture)
    bindSlider('logoPosition', 2, rebuildLabelTexture)
    if ($('logoSide')) bindSlider('logoSide', 2, rebuildLabelTexture)
    bindSlider('logoDepth', 2, () => raiseLogo(printMethod()))
    bindSlider('patchMargin', 3, rebuildLabelTexture)
    const methodChanged = () => {
      $('patchColorRow').hidden = printMethod() !== 'patch'
      $('patchMarginRow').hidden = printMethod() !== 'patch'
      $('logoDepthRow').hidden = printMethod() === 'flat'
      rebuildLabelTexture()
    }
    ;['printFlat', 'printStitched', 'printPatch'].forEach(id => {
      $(id).addEventListener('change', methodChanged)
      $(id).addEventListener('input', methodChanged)
    })
    $('patchColor').addEventListener('input', rebuildLabelTexture)
  }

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
    if (hasTilt) setSlider('tilt', 0, 2)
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
    presets: config.animations,   // optional list of animation ids; every animation when left out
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

  // Looks at the model from a set side, keeping the current zoom. turn: degrees around, rise: degrees above.
  function view(turnDegrees, riseDegrees) {
    const distance = camera.position.distanceTo(controls.target)
    const turn = THREE.MathUtils.degToRad(turnDegrees), rise = THREE.MathUtils.degToRad(riseDegrees)
    controls.target.copy(bounds.center)
    camera.position.set(
      bounds.center.x + distance * Math.sin(turn) * Math.cos(rise),
      bounds.center.y + distance * Math.sin(rise),
      bounds.center.z + distance * Math.cos(turn) * Math.cos(rise))
    controls.update()
  }

  const made = { THREE, renderer, scene, camera, controls, root, floor, materials, bounds, motion, rebuildLabelTexture, resetView, view,
    logoPlacement: () => logoPlacement }
  // The editor bar on the product makers uses this for its view buttons.
  window.icMockup = made
  return made
}
