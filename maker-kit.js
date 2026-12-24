// The maker kit: one product maker, built from a short description of the product.
//
// A product page gives its sizes, options, parts and a build() that returns the product's shapes in
// millimetres. The kit turns that into the same maker the hand-built products have: the 3D view, a panel
// with every setting, a logo print, click-to-edit, and a tech pack PDF with views, colours and a measured
// drawing. Controls keep the ids the rest of the site expects (mk-<id>, mk-<part>-on, mk-style, mk-techpack).
//
// spec:
//   title, fileName, loadingText, stylePrefix
//   reference      A product this many millimetres across fills the view.
//   viewAngle      { turn, rise } for the opening view.
//   sizes          [{ id, label, min, max, step, value }]   sliders, in millimetres
//   options        [{ id, label, choices: [[value, label]], value }]
//   parts          [{ id, label, color, roughness, metalness, gloss, fabric, toggle }]
//                  toggle: true or false gives the part an on/off switch and its starting state.
//   logo           { label, base, area(state) }   area returns { geometry, width, height } in millimetres,
//                  with texture coordinates running 0 to 1 across the print area. base names the part it sits on.
//   build(state)   Returns [{ part, key, geometry }]. Shapes stand on y = 0. key tells two shapes of one part apart.
//   facts(state)   Returns [[label, text]] for the tech pack.
//   drawing(state) Returns { lines: [[[x, y], ...]], measures: [{ a: [x, y], b: [x, y], label, side }], note }
//                  a front view in millimetres, y up, for the measured drawing.
//   notes          One line for the foot of the tech pack.
// state: { size: { id: number }, option: { id: value }, on: { part: boolean } }
import { createMockup, THREE } from '/mockup-engine.js?v=30'
import { createPicker, createLight, rows as cardRows } from '/mockup-pick.js?v=1'

export { THREE }

const STYLE = `
#maker {
  position: fixed; left: 22px; top: 50%; transform: translateY(-50%);
  width: 216px; max-height: calc(100vh - 190px); overflow-y: auto;
  background: rgba(10,10,14,0.76); backdrop-filter: blur(20px);
  border: 1px solid rgba(255,255,255,0.1); border-radius: 14px;
  padding: 8px; z-index: 10; color: #fff; font-family: inherit;
}
#maker::-webkit-scrollbar { width: 0; }
.maker-group { border-radius: 10px; }
.maker-group + .maker-group { margin-top: 2px; }
.maker-head {
  width: 100%; display: flex; align-items: center; justify-content: space-between;
  padding: 11px 10px; background: none; border: 0; border-radius: 9px; cursor: pointer;
  color: rgba(255,255,255,0.72); font: inherit; font-size: 11px; letter-spacing: 0.1em; text-transform: uppercase;
}
.maker-head:hover { background: rgba(255,255,255,0.06); color: #fff; }
.maker-group.open .maker-head { color: #fff; }
.maker-head::after { content: '+'; font-size: 14px; color: rgba(255,255,255,0.4); }
.maker-group.open .maker-head::after { content: '\\2212'; }
.maker-body { display: none; flex-direction: column; gap: 11px; padding: 4px 10px 14px; }
.maker-group.open .maker-body { display: flex; }
.maker-row { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
.maker-row .ctrl-label { flex: 1; }
.maker-row .ctrl-label span { color: rgba(255,255,255,0.45); margin-left: 4px; }
.maker-row input[type="color"] {
  -webkit-appearance: none; appearance: none; width: 32px; height: 22px; padding: 0;
  border: 1px solid rgba(255,255,255,0.18); border-radius: 7px; background: transparent; cursor: pointer; overflow: hidden;
}
.maker-row input[type="color"]::-webkit-color-swatch-wrapper { padding: 0; }
.maker-row input[type="color"]::-webkit-color-swatch { border: 0; border-radius: 6px; }
.maker-row input[type="checkbox"] { width: 14px; height: 14px; accent-color: #fff; cursor: pointer; }
.maker-row.off input[type="color"], .maker-row.off input[type="range"], .maker-row.off button { opacity: 0.25; pointer-events: none; }
.maker-row select {
  background: rgba(255,255,255,0.08); color: #fff; border: 1px solid rgba(255,255,255,0.18); border-radius: 7px;
  font: inherit; font-size: 11px; padding: 4px 6px; cursor: pointer;
}
.maker-row select option { background: #16161a; }
.maker-row input[type="text"] {
  width: 96px; background: rgba(255,255,255,0.08); color: #fff; border: 1px solid rgba(255,255,255,0.18);
  border-radius: 7px; font: inherit; font-size: 11px; padding: 4px 6px;
}
.maker-row input[type="range"] { width: 96px; }
.maker-btn {
  flex: 1; padding: 7px 8px; border: 1px solid rgba(255,255,255,0.18); border-radius: 7px;
  background: rgba(255,255,255,0.08); color: #fff; font: inherit; font-size: 11px; cursor: pointer;
}
.maker-btn:hover { background: rgba(255,255,255,0.14); }
.maker-btn.small { flex: 0 0 28px; }
.maker-pack { margin-top: 8px; padding: 12px 10px 6px; border-top: 1px solid rgba(255,255,255,0.1); display: flex; flex-direction: column; gap: 10px; }
.maker-pack button {
  width: 100%; padding: 10px; border: 0; border-radius: 9px; background: #fff; color: #111; cursor: pointer;
  font: inherit; font-size: 12px; font-weight: 600;
}
.maker-pack button:disabled { opacity: 0.5; cursor: default; }
@media (max-width: 780px) { #maker { width: 168px; left: 12px; } }
#ui .mode-label, #ui .upload-spec, #ui .upload-group, #ui .upload-spec + .sep, #ui #wrapFile + .sep { display: none; }
`

// ---------- Shapes a product can use ----------
// A shape turned around the upright axis, from a side profile of [radius, height] points.
export function lathe(profile, segments = 96) {
  const geometry = new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(Math.max(0.001, r), y)), segments)
  geometry.computeVertexNormals()
  return geometry
}

// A box with rounded edges, standing on y = 0, with texture coordinates in tiles of the given size.
export function softBox(w, h, d, r, tile = 60, step = 24) {
  const half = [w / 2, h / 2, d / 2]
  const lists = half.map(side => {
    const inner = Math.max(0.5, side - r), n = Math.max(1, Math.round(2 * inner / step))
    const list = [-side, -side + 0.3 * r, -side + 0.65 * r]
    for (let i = 0; i <= n; i++) list.push(-inner + 2 * inner * i / n)
    list.push(side - 0.65 * r, side - 0.3 * r, side)
    return list
  })
  const pos = [], nor = [], uv = [], idx = []
  const faces = [[2, 1, 0, 1, -1], [2, 1, 0, -1, -1], [0, 2, 1, 1, -1], [0, 2, 1, -1, -1], [0, 1, 2, 1, 1], [0, 1, 2, -1, 1]]
  for (const [u, v, n, sign, turn] of faces) {
    const base = pos.length / 3, U = lists[u], V = lists[v]
    for (const b of V) for (const a of U) {
      const p = [0, 0, 0]
      p[u] = a; p[v] = b; p[n] = sign * half[n]
      const q = p.map((c, i) => Math.max(-(half[i] - r), Math.min(half[i] - r, c)))
      const out = p.map((c, i) => c - q[i])
      const len = Math.hypot(out[0], out[1], out[2]) || 1
      pos.push(q[0] + out[0] / len * r, q[1] + out[1] / len * r + h / 2, q[2] + out[2] / len * r)
      nor.push(out[0] / len, out[1] / len, out[2] / len)
      uv.push(a / tile, b / tile)
    }
    for (let j = 0; j < V.length - 1; j++) for (let i = 0; i < U.length - 1; i++) {
      const a = base + j * U.length + i, b = a + 1, c = a + U.length, e = c + 1
      if (turn * sign > 0) idx.push(a, b, e, a, e, c)
      else idx.push(a, e, b, a, c, e)
    }
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3))
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2))
  geometry.setIndex(idx)
  return geometry
}

// A print area that follows a round product: an arc of the given angle, centred on the front (towards +z).
// radius(y) gives the product's radius at a height, so the area sits on a tapered wall too.
export function arcArea(radius, bottom, top, arcDegrees, lift = 0.35) {
  const arc = THREE.MathUtils.degToRad(arcDegrees), across = 48, up = 12
  const pos = [], nor = [], uv = [], idx = []
  for (let j = 0; j <= up; j++) for (let i = 0; i <= across; i++) {
    const angle = -arc / 2 + arc * i / across, y = bottom + (top - bottom) * j / up, r = radius(y) + lift
    pos.push(Math.sin(angle) * r, y, Math.cos(angle) * r)
    nor.push(Math.sin(angle), 0, Math.cos(angle))
    uv.push(i / across, j / up)
  }
  for (let j = 0; j < up; j++) for (let i = 0; i < across; i++) {
    const a = j * (across + 1) + i, b = a + 1, c = a + across + 1, e = c + 1
    idx.push(a, b, e, a, e, c)
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3))
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2))
  geometry.setIndex(idx)
  const middle = radius((bottom + top) / 2)
  return { geometry, width: arc * middle, height: top - bottom }
}

// A flat print area facing the front, centred at (x, y) on the plane z.
export function flatArea(x, y, z, width, height) {
  const geometry = new THREE.PlaneGeometry(width, height, 8, 8)
  geometry.translate(x, y, z)
  return { geometry, width, height }
}

// ---------- The maker ----------
export function createKit(spec) {
  const style = document.createElement('style')
  style.textContent = STYLE
  document.head.append(style)

  const state = { size: {}, option: {}, on: {} }
  for (const size of spec.sizes || []) state.size[size.id] = size.value
  for (const option of spec.options || []) state.option[option.id] = option.value
  for (const part of spec.parts) state.on[part.id] = part.toggle !== false
  const toggles = spec.parts.filter(part => typeof part.toggle === 'boolean')
  const partById = Object.fromEntries(spec.parts.map(part => [part.id, part]))

  const group = new THREE.Group()
  const meshes = {}
  let mockup = null, scene = null, unit = null
  const size = { height: 1, radius: 1 }          // of the product, in millimetres

  const named = name => { const material = new THREE.MeshStandardMaterial(); material.name = name; return material }
  function rebuild() {
    const seen = new Set()
    for (const piece of spec.build(state)) {
      const key = piece.key || piece.part
      seen.add(key)
      let mesh = meshes[key]
      if (!mesh) {
        mesh = meshes[key] = new THREE.Mesh(new THREE.BufferGeometry(), scene ? scene.materials[piece.part] : named(piece.part))
        mesh.userData.part = piece.part
        mesh.castShadow = mesh.receiveShadow = true
        group.add(mesh)
      }
      mesh.geometry.dispose()
      mesh.geometry = piece.geometry
    }
    let top = 1, wide = 1
    for (const [key, mesh] of Object.entries(meshes)) {
      mesh.visible = seen.has(key) && state.on[mesh.userData.part]
      if (!seen.has(key)) continue
      mesh.geometry.computeBoundingBox()
      const box = mesh.geometry.boundingBox
      top = Math.max(top, box.max.y)
      wide = Math.max(wide, Math.abs(box.min.x), Math.abs(box.max.x), Math.abs(box.min.z), Math.abs(box.max.z))
    }
    size.height = top
    size.radius = wide
    if (logo) placeLogo()
  }

  // ---------- The logo ----------
  const logo = spec.logo ? { canvas: document.createElement('canvas'), image: null, cleared: false, area: null, placed: null } : null
  if (logo) {
    logo.texture = new THREE.CanvasTexture(logo.canvas)
    logo.texture.colorSpace = THREE.SRGBColorSpace
    logo.mesh = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshStandardMaterial({
      map: logo.texture, transparent: true, depthWrite: false, roughness: 0.6, metalness: 0, side: THREE.DoubleSide,
      polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3,
    }))
    logo.mesh.material.name = 'kit-logo'
    logo.mesh.renderOrder = 2
    logo.mesh.castShadow = false
    group.add(logo.mesh)
  }
  const field = id => document.getElementById(`mk-${id}`)
  function placeLogo() {
    logo.area = spec.logo.area(state)
    logo.mesh.geometry.dispose()
    logo.mesh.geometry = logo.area.geometry
    drawLogo()
  }
  // The colour a placeholder is drawn in: light on a dark product, dark on a light one.
  function contrast(hex) {
    const v = [1, 3, 5].map(at => parseInt(hex.slice(at, at + 2), 16))
    return (0.299 * v[0] + 0.587 * v[1] + 0.114 * v[2]) > 150 ? '#16161a' : '#f4f3ef'
  }
  function drawLogo() {
    if (!logo.area || !field('logo-size')) return
    const { width, height } = logo.area
    const W = 1024, H = Math.max(64, Math.round(W * height / width))
    // a texture cannot change size once it is on the graphics card, so a resized canvas starts a new one
    if (logo.canvas.width !== W || logo.canvas.height !== H) { logo.canvas.width = W; logo.canvas.height = H; logo.texture.dispose() }
    const cx = logo.canvas.getContext('2d')
    cx.clearRect(0, 0, W, H)
    const on = field('logo-on').checked
    logo.mesh.visible = on && state.on[spec.logo.base] !== false
    logo.placed = null
    if (on) {
      const scale = Number(field('logo-size').value), across = Number(field('logo-across').value), up = Number(field('logo-up').value)
      let image = logo.image, placeholder = false
      if (!image && !logo.cleared) {
        // a stand-in wordmark, so the print area shows before a logo is uploaded
        const cv = document.createElement('canvas')
        cv.width = 600; cv.height = 200
        const c = cv.getContext('2d')
        c.fillStyle = contrast(field(spec.logo.base).value)
        c.font = '800 96px system-ui, sans-serif'
        c.textAlign = 'center'
        c.textBaseline = 'middle'
        c.fillText('YOUR LOGO', 300, 104)
        image = cv
        placeholder = true
      }
      if (image) {
        const fit = Math.min(W / image.width, H / image.height) * scale
        const w = image.width * fit, h = image.height * fit
        const x = (W - w) / 2 + across * (W - w) / 2, y = (H - h) / 2 - up * (H - h) / 2
        cx.drawImage(image, x, y, w, h)
        const mm = width / W
        logo.placed = { image, placeholder, width: w * mm, height: h * mm, left: x * mm, top: y * mm }
      }
    }
    logo.texture.needsUpdate = true
  }

  // ---------- The scene ----------
  rebuild()
  mockup = createMockup({
    title: spec.title,
    fileName: spec.fileName,
    build: () => group,
    loadingText: spec.loadingText || 'Loading',
    background: '#1b1b1b',
    parts: spec.parts.map(part => ({
      id: part.id, color: part.color, roughness: part.roughness == null ? 0.6 : part.roughness, gloss: part.gloss == null ? 0 : part.gloss,
      metalness: part.metalness || 0, fabric: part.fabric, match: (mesh, material) => material === part.id,
    })),
    roughness: false,
    shine: spec.shine == null ? false : spec.shine,
    tilt: false,
    lightLevel: spec.lightLevel == null ? 0.8 : spec.lightLevel,
    viewAngle: spec.viewAngle || { turn: 28, rise: 14 },
    onReady: ready => {
      scene = ready
      for (const part of spec.parts) scene.materials[part.id].side = THREE.DoubleSide
      if (logo) {
        logo.texture.anisotropy = ready.renderer.capabilities.getMaxAnisotropy()
        logo.mesh.material.envMapIntensity = scene.materials[spec.logo.base].envMapIntensity
      }
      layout()
      mockup.resetView()
      document.getElementById('mk-techpack').disabled = false
    },
  })

  // The product keeps one scale on screen whatever its size, so a bigger one looks bigger, and it stands on the floor.
  function layout() {
    const object = scene.object, { bounds, floor, controls } = mockup
    if (unit == null) {
      unit = object.scale.x * Math.max(size.height, size.radius * 2) / spec.reference
      floor.position.y = -spec.reference * unit * 0.36
    }
    const foot = floor.position.y + 0.02
    object.scale.setScalar(unit)
    object.position.set(0, foot, 0)
    bounds.height = size.height * unit
    bounds.radius = size.radius * unit
    bounds.center.set(0, foot + bounds.height / 2, 0)
    controls.target.copy(bounds.center)
  }
  function refresh() { rebuild(); if (scene) layout() }

  // ---------- The panel ----------
  const maker = document.getElementById('maker')
  function section(title, html, open) {
    const box = document.createElement('div')
    box.className = 'maker-group' + (open ? ' open' : '')
    box.innerHTML = `<button type="button" class="maker-head">${title}</button><div class="maker-body">${html}</div>`
    box.querySelector('.maker-head').addEventListener('click', () => box.classList.toggle('open'))
    maker.append(box)
  }
  const on = (id, type, run) => document.getElementById(id).addEventListener(type, run)
  const slider = (id, label, min, max, step, start, shows) => `
    <div class="maker-row"><div class="ctrl-label">${label} <span id="mk-${id}-val">${shows ? start : ''}</span></div>
    <input type="range" id="mk-${id}" min="${min}" max="${max}" step="${step}" value="${start}" aria-label="${label}"></div>`

  if (spec.sizes && spec.sizes.length) {
    section('Size (mm)', spec.sizes.map(s => slider(s.id, s.label, s.min, s.max, s.step || 1, s.value, true)).join(''), true)
    for (const s of spec.sizes) on(`mk-${s.id}`, 'input', event => {
      state.size[s.id] = Number(event.target.value)
      field(`${s.id}-val`).textContent = state.size[s.id]
      refresh()
    })
  }
  if (spec.options && spec.options.length) {
    section('Options', spec.options.map(option => `
      <div class="maker-row"><div class="ctrl-label">${option.label}</div><select id="mk-${option.id}" aria-label="${option.label}">
      ${option.choices.map(([value, label]) => `<option value="${value}"${value === option.value ? ' selected' : ''}>${label}</option>`).join('')}</select></div>`).join(''), true)
    for (const option of spec.options) {
      const apply = event => { state.option[option.id] = event.target.value; refresh() }
      on(`mk-${option.id}`, 'change', apply)
    }
  }
  section('Parts and colours', spec.parts.map(part => `
    <div class="maker-row" id="mk-${part.id}-row"><div class="ctrl-label">${part.label}</div>
    ${typeof part.toggle === 'boolean' ? `<input type="checkbox" id="mk-${part.id}-on" ${part.toggle ? 'checked' : ''} aria-label="Show ${part.label.toLowerCase()}">` : ''}
    <input type="color" id="mk-${part.id}" value="${part.color}" aria-label="${part.label} colour"></div>`).join(''), true)
  for (const part of spec.parts) {
    on(`mk-${part.id}`, 'input', event => {
      if (scene) scene.materials[part.id].color.set(event.target.value)
      if (logo && spec.logo.base === part.id) drawLogo()
    })
    // settings sent before the scene is ready still land: the colour is read again once it is
    if (typeof part.toggle !== 'boolean') continue
    on(`mk-${part.id}-on`, 'change', event => {
      state.on[part.id] = event.target.checked
      field(`${part.id}-row`).classList.toggle('off', !state.on[part.id])
      refresh()
    })
    field(`${part.id}-row`).classList.toggle('off', !state.on[part.id])
  }
  if (logo) {
    section(spec.logo.label || 'Logo', `
      <div class="maker-row"><div class="ctrl-label">Show logo</div><input type="checkbox" id="mk-logo-on" checked aria-label="Show logo"></div>
      <div class="maker-row"><button type="button" class="maker-btn" id="mk-logo-upload">Upload logo</button><button type="button" class="maker-btn small" id="mk-logo-clear" aria-label="Remove logo" title="Remove logo">&times;</button></div>
      <input type="file" id="mk-logo-file" accept="image/*" hidden>`
      + slider('logo-size', 'Size', 0.1, 1, 0.01, 0.6) + slider('logo-up', 'Up / Down', -1, 1, 0.01, 0) + slider('logo-across', 'Left / Right', -1, 1, 0.01, 0))
    const file = field('logo-file')
    file.addEventListener('change', () => {
      if (!file.files[0]) return
      const url = URL.createObjectURL(file.files[0])
      const image = new Image()
      image.onload = () => { logo.image = image; drawLogo(); URL.revokeObjectURL(url) }
      image.src = url
      file.value = ''
    })
    on('mk-logo-upload', 'click', () => file.click())
    on('mk-logo-clear', 'click', () => { logo.image = null; logo.cleared = true; drawLogo() })
    for (const id of ['logo-on', 'logo-size', 'logo-up', 'logo-across']) on(`mk-${id}`, 'input', drawLogo)
    on('mk-logo-on', 'change', drawLogo)
    drawLogo()
  }

  // ---------- Click the product to edit it ----------
  const light = createLight(THREE)
  const picker = createPicker(mockup, {
    resolve: hit => {
      if (logo && hit.object === logo.mesh) return { key: 'logo' }
      return hit.object.userData.part ? { key: hit.object.userData.part } : false
    },
    highlight: part => light.tint(part && part.key !== 'logo' ? mockup.materials[part.key] : null),
    card: part => {
      const { row, mirror, button } = cardRows
      if (part.key === 'logo') return { title: spec.logo.label || 'Logo', rows: [
        row('', button('Upload logo', () => field('logo-upload').click()), button('Remove', () => field('logo-clear').click(), true)),
        row('Size', mirror(field('logo-size'))),
        row('Up / Down', mirror(field('logo-up'))),
        row('Left / Right', mirror(field('logo-across'))),
      ] }
      const item = partById[part.key]
      const controls = [mirror(field(item.id))]
      if (typeof item.toggle === 'boolean') controls.unshift(mirror(field(`${item.id}-on`)))
      return { title: item.label, rows: [row('Color', ...controls)] }
    },
  })
  document.getElementById('hint').textContent = 'Click a part to edit it - drag to orbit - scroll to zoom'

  // ---------- Tech pack ----------
  let pantoneList = null
  function toLab(hex) {
    const channel = at => {
      const v = parseInt(hex.slice(at, at + 2), 16) / 255
      return v > 0.04045 ? Math.pow((v + 0.055) / 1.055, 2.4) : v / 12.92
    }
    const r = channel(1), g = channel(3), b = channel(5)
    const curve = v => v > 0.008856 ? Math.cbrt(v) : (903.3 * v + 16) / 116
    const x = curve((0.4124564 * r + 0.3575761 * g + 0.1804375 * b) / 0.95047)
    const y = curve(0.2126729 * r + 0.7151522 * g + 0.072175 * b)
    const z = curve((0.0193339 * r + 0.119192 * g + 0.9503041 * b) / 1.08883)
    return [116 * y - 16, 500 * (x - y), 200 * (y - z)]
  }
  async function loadPantone() {
    if (pantoneList) return
    const list = await (await fetch('/interactive-products/cap-maker/assets/pantone-tcx.json?v=1')).json()
    pantoneList = list.map(([code, name, hex]) => ({ code, name, hex, lab: toLab(hex) }))
  }
  function nearestPantone(hex) {
    const [l, a, b] = toLab(hex)
    let best = null, bestGap = Infinity
    for (const entry of pantoneList) {
      const gap = (entry.lab[0] - l) ** 2 + (entry.lab[1] - a) ** 2 + (entry.lab[2] - b) ** 2
      if (gap < bestGap) { bestGap = gap; best = entry }
    }
    return best
  }
  function loadScript(src) {
    return new Promise((resolve, reject) => {
      const tag = document.createElement('script')
      tag.src = src
      tag.onload = resolve
      tag.onerror = () => reject(new Error(`Could not load ${src}`))
      document.head.append(tag)
    })
  }

  // Pictures of the product from set angles, on white, without disturbing the view on screen.
  function captureViews(views, side) {
    const { renderer, scene: stage, camera, controls, floor, bounds } = mockup
    const before = {
      position: camera.position.clone(), aspect: camera.aspect, background: stage.background,
      floor: floor.visible, ratio: renderer.getPixelRatio(), size: renderer.getSize(new THREE.Vector2()),
    }
    const target = new THREE.Vector3().copy(bounds.center)
    const reach = 1.02 * Math.hypot(bounds.height / 2, bounds.radius) / Math.sin(THREE.MathUtils.degToRad(18))
    stage.background = new THREE.Color('#ffffff')
    floor.visible = false
    light.tint(null)
    renderer.setPixelRatio(1)
    renderer.setSize(side, side, false)
    camera.aspect = 1
    camera.updateProjectionMatrix()
    const pictures = views.map(view => {
      const turn = THREE.MathUtils.degToRad(view.turn), rise = THREE.MathUtils.degToRad(view.rise)
      camera.position.set(
        target.x + Math.sin(turn) * Math.cos(rise) * reach,
        target.y + Math.sin(rise) * reach,
        target.z + Math.cos(turn) * Math.cos(rise) * reach)
      camera.lookAt(target)
      renderer.render(stage, camera)
      return renderer.domElement.toDataURL('image/jpeg', 0.92)
    })
    stage.background = before.background
    floor.visible = before.floor
    renderer.setPixelRatio(before.ratio)
    renderer.setSize(before.size.x, before.size.y, false)
    camera.aspect = before.aspect
    camera.updateProjectionMatrix()
    camera.position.copy(before.position)
    controls.update()
    renderer.render(stage, camera)
    return pictures
  }

  function thumbnail(image) {
    const cv = document.createElement('canvas')
    cv.width = 500
    cv.height = 300
    const cx = cv.getContext('2d')
    cx.fillStyle = '#b9b9b9'
    cx.fillRect(0, 0, 500, 300)
    const fit = Math.min(440 / image.width, 240 / image.height)
    const w = image.width * fit, h = image.height * fit
    cx.drawImage(image, (500 - w) / 2, (300 - h) / 2, w, h)
    return cv.toDataURL('image/png')
  }

  async function buildTechPack() {
    await loadPantone()
    if (!window.jspdf) await loadScript('https://cdn.jsdelivr.net/npm/jspdf@2.5.1/dist/jspdf.umd.min.js')
    const styleName = field('style').value.trim() || `${spec.stylePrefix}-001`
    const today = new Date().toISOString().slice(0, 10)
    const views = [
      { name: 'Front', turn: 0, rise: 3 },
      { name: 'Side', turn: 90, rise: 3 },
      { name: 'Back', turn: 180, rise: 3 },
      { name: 'Three-quarter', turn: 32, rise: 20 },
    ]
    const pictures = captureViews(views, 1100)

    const doc = new window.jspdf.jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' })
    const W = 297, H = 210, M = 14
    const INK = [22, 22, 26], SOFT = [120, 120, 128], LINE = [214, 214, 218], RED = [208, 52, 44]
    let pageNumber = 0
    function page(title) {
      if (pageNumber) doc.addPage()
      pageNumber += 1
      doc.setTextColor(...INK)
      doc.setFont('helvetica', 'bold').setFontSize(17).text('TECH PACK', M, 19)
      doc.setFont('helvetica', 'normal').setFontSize(9).setTextColor(...SOFT).text(title.toUpperCase(), M + 43, 19, { charSpace: 0.4 })
      doc.setTextColor(...INK).setFontSize(9)
      doc.text(`Style ${styleName}`, W - M, 15, { align: 'right' })
      doc.setTextColor(...SOFT).text(`${today}  |  Page ${pageNumber} of 3`, W - M, 20, { align: 'right' })
      doc.setDrawColor(...INK).setLineWidth(0.4).line(M, 24, W - M, 24)
      doc.setFontSize(7).setTextColor(...SOFT)
      doc.text(`Colour references are the nearest calculated match, not official values: confirm against a physical swatch. ${spec.notes || ''}`, M, H - 12)
      doc.text('PANTONE is a trademark of Pantone LLC. This document is not affiliated with or endorsed by Pantone.', M, H - 8)
      doc.text('Made with InitialConcept', W - M, H - 9, { align: 'right' })
    }
    function heading(text, x, y) {
      doc.setFont('helvetica', 'bold').setFontSize(8).setTextColor(...SOFT).text(text.toUpperCase(), x, y, { charSpace: 0.5 })
      doc.setFont('helvetica', 'normal')
    }
    function fact(label, text, x, y, gap = 34) {
      doc.setFontSize(9).setTextColor(...SOFT).text(label, x, y)
      doc.setTextColor(...INK).text(String(text), x + gap, y, { maxWidth: 100 })
    }

    // Page 1: the product from four sides, what it is, and its logo
    page('Views and specification')
    const cell = (W - 2 * M - 3 * 6) / 4
    views.forEach((view, i) => {
      const x = M + i * (cell + 6)
      doc.addImage(pictures[i], 'JPEG', x, 31, cell, cell)
      doc.setDrawColor(...LINE).setLineWidth(0.2).rect(x, 31, cell, cell)
      doc.setFontSize(8).setTextColor(...SOFT).text(view.name.toUpperCase(), x, 31 + cell + 5, { charSpace: 0.4 })
    })
    let y = 31 + cell + 17
    heading('Product', M, y)
    spec.facts(state).forEach(([label, text], i) => fact(label, text, M, y + 7 + i * 6))
    const dx = M + 2 * (cell + 6)
    if (logo) {
      heading(spec.logo.label || 'Logo', dx, y)
      const placed = logo.placed
      if (!placed) doc.setFontSize(9).setTextColor(...INK).text('None', dx, y + 7)
      else {
        doc.addImage(thumbnail(placed.image), 'PNG', dx, y + 3, 30, 18)
        if (placed.placeholder) doc.setFontSize(9).setTextColor(180, 60, 40).text('Placeholder shown. Upload the logo to get its size and placement.', dx + 36, y + 9, { maxWidth: W - M - dx - 36 })
        else {
          fact('Size', `${Math.round(placed.width)} x ${Math.round(placed.height)} mm`, dx + 36, y + 8, 16)
          fact('Place', `${Math.round(placed.left)} mm from the left of the print area, ${Math.round(placed.top)} mm from its top`, dx + 36, y + 14, 16)
        }
        fact('Print area', `${Math.round(logo.area.width)} x ${Math.round(logo.area.height)} mm`, dx + 36, y + 24, 16)
      }
    }

    // Page 2: colours
    page('Colours')
    const parts = spec.parts.filter(part => state.on[part.id]).map(part => ({ name: part.label, hex: field(part.id).value.toUpperCase(), note: part.note || '' }))
    const columns = { name: M, swatch: 78, hex: 97, match: 122, matchText: 140, note: 204 }
    y = 34
    heading('Component', columns.name, y)
    heading('Colour', columns.swatch, y)
    heading('Hex', columns.hex, y)
    heading('Nearest Pantone TCX', columns.match, y)
    heading('Notes', columns.note, y)
    doc.setDrawColor(...LINE).setLineWidth(0.2).line(M, y + 2.5, W - M, y + 2.5)
    const rgb = hex => [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)]
    parts.forEach((part, i) => {
      const rowY = y + 9 + i * 11
      const match = nearestPantone(part.hex)
      doc.setFontSize(9).setTextColor(...INK).text(part.name, columns.name, rowY)
      doc.setFillColor(...rgb(part.hex)).setDrawColor(...LINE).rect(columns.swatch, rowY - 4, 14, 5.4, 'FD')
      doc.text(part.hex, columns.hex, rowY)
      doc.setFillColor(...rgb(match.hex)).rect(columns.match, rowY - 4, 14, 5.4, 'FD')
      doc.text(`${match.code} TCX  ${match.name}`, columns.matchText, rowY)
      doc.setTextColor(...SOFT).setFontSize(8).text(part.note, columns.note, rowY - 1, { maxWidth: W - M - columns.note })
      doc.setDrawColor(...LINE).line(M, rowY + 4.5, W - M, rowY + 4.5)
    })
    const off = toggles.filter(part => !state.on[part.id]).map(part => part.label)
    if (off.length) doc.setFontSize(9).setTextColor(...SOFT).text(`Left out: ${off.join(', ')}`, M, y + 14 + parts.length * 11)

    // Page 3: the measured drawing, a front view
    page('Measured drawing')
    const drawing = spec.drawing(state)
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity
    const reach = ([x, py]) => { minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, py); maxY = Math.max(maxY, py) }
    drawing.lines.forEach(line => line.forEach(reach))
    drawing.measures.forEach(m => { reach(m.a); reach(m.b) })
    const areaW = W - 2 * M - 40, areaH = 132
    const s = Math.min(areaW / (maxX - minX), areaH / (maxY - minY))
    const ox = M + 20 + (areaW - (maxX - minX) * s) / 2, oy = 38 + (areaH - (maxY - minY) * s) / 2
    const px = x => ox + (x - minX) * s, py = v => oy + (maxY - v) * s
    doc.setDrawColor(...INK).setLineWidth(0.35)
    for (const line of drawing.lines) for (let i = 1; i < line.length; i++) doc.line(px(line[i - 1][0]), py(line[i - 1][1]), px(line[i][0]), py(line[i][1]))
    for (const m of drawing.measures) {
      const ax = px(m.a[0]), ay = py(m.a[1]), bx = px(m.b[0]), by = py(m.b[1])
      doc.setDrawColor(...RED).setLineWidth(0.25)
      doc.line(ax, ay, bx, by)
      const flat = Math.abs(by - ay) < 0.01
      if (flat) { doc.line(ax, ay - 1.2, ax, ay + 1.2); doc.line(bx, by - 1.2, bx, by + 1.2) }
      else { doc.line(ax - 1.2, ay, ax + 1.2, ay); doc.line(bx - 1.2, by, bx + 1.2, by) }
      doc.setFontSize(7.5).setTextColor(...RED)
      const side = m.side || 1
      if (flat) doc.text(m.label, (ax + bx) / 2, ay + side * 3.2 + (side > 0 ? 0 : 1), { align: 'center' })
      else doc.text(m.label, ax + (side > 0 ? 4.6 : -1.6), (ay + by) / 2, { align: 'center', angle: 90 })
    }
    doc.setFontSize(7.5).setTextColor(...SOFT).text(drawing.note || 'Front view. All sizes in millimetres.', W - M, 31, { align: 'right' })

    return { doc, name: `tech-pack-${styleName.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.pdf` }
  }

  const packBox = document.createElement('div')
  packBox.className = 'maker-pack'
  packBox.innerHTML = `
    <div class="maker-row"><div class="ctrl-label">Style name</div><input type="text" id="mk-style" value="${spec.stylePrefix}-001" maxlength="24" aria-label="Style name"></div>
    <button type="button" id="mk-techpack" disabled>Download tech pack</button>`
  maker.append(packBox)
  const packButton = document.getElementById('mk-techpack')
  packButton.addEventListener('click', async () => {
    packButton.disabled = true
    packButton.textContent = 'Building...'
    try {
      const pack = await buildTechPack()
      pack.doc.save(pack.name)
    } catch (error) {
      console.error('Tech pack failed', error)
      alert('The tech pack could not be built. Check your connection and try again.')
    }
    packButton.disabled = false
    packButton.textContent = 'Download tech pack'
  })

  return { state, mockup, picker, refresh, buildTechPack }
}
