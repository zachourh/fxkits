// Click the product to edit it.
// Hovering a part of the product lights it up; clicking it opens a small card beside the pointer holding that
// part's own controls, so nobody has to hunt for them in the side panels.
//
// The page says what its parts are:
//   resolve(hit)        A raycast hit (three.js) to a part: any object with a `key`, or null when the hit is nothing
//                       editable, or false to look through this surface at whatever is behind it.
//   highlight(part)     Light this part up, or clear the light when part is null.
//   card(part)          { title, rows } for the card: rows are DOM nodes, usually made with the helpers below.
//   thin()              Optional. The meshes of parts too thin to hit easily (cords, stitching): a near miss on
//                       one of these still counts.
//
// The card's controls are copies that drive the page's real controls, so the side panels stay in step.

const STYLE = `
#pickCard {
  position: fixed; z-index: 30; min-width: 190px; max-width: 250px; padding: 12px 12px 13px;
  background: rgba(10,10,14,0.86); backdrop-filter: blur(20px);
  border: 1px solid rgba(255,255,255,0.14); border-radius: 13px; color: #fff;
  box-shadow: 0 14px 40px rgba(0,0,0,0.45);
  display: flex; flex-direction: column; gap: 11px;
  opacity: 0; transform: translateY(4px) scale(0.98); transition: opacity 0.12s ease, transform 0.12s ease;
}
#pickCard.shown { opacity: 1; transform: none; }
#pickCard[hidden] { display: none; }
#pickCard .pick-title {
  display: flex; align-items: center; justify-content: space-between; gap: 12px;
  font-size: 11px; letter-spacing: 0.1em; text-transform: uppercase; color: #fff;
}
#pickCard .pick-close {
  width: 20px; height: 20px; padding: 0; border: 0; border-radius: 6px; background: rgba(255,255,255,0.08);
  color: rgba(255,255,255,0.7); font-size: 14px; line-height: 1; cursor: pointer;
}
#pickCard .pick-close:hover { background: rgba(255,255,255,0.16); color: #fff; }
#pickCard .pick-row { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
#pickCard .pick-row[hidden] { display: none; }
#pickCard .pick-label { flex: 1; font-size: 10px; letter-spacing: 0.08em; text-transform: uppercase; color: rgba(255,255,255,0.6); white-space: nowrap; }
#pickCard input[type="color"] {
  -webkit-appearance: none; appearance: none; width: 44px; height: 26px; padding: 0;
  border: 1px solid rgba(255,255,255,0.2); border-radius: 8px; background: transparent; cursor: pointer; overflow: hidden;
}
#pickCard input[type="color"]::-webkit-color-swatch-wrapper { padding: 0; }
#pickCard input[type="color"]::-webkit-color-swatch { border: 0; border-radius: 7px; }
#pickCard input[type="checkbox"] { width: 14px; height: 14px; accent-color: #fff; cursor: pointer; }
#pickCard input[type="range"] { width: 110px; }
#pickCard select, #pickCard input[type="text"] {
  max-width: 130px; background: rgba(255,255,255,0.08); color: #fff; border: 1px solid rgba(255,255,255,0.18);
  border-radius: 7px; font: inherit; font-size: 11px; padding: 5px 6px;
}
#pickCard select { cursor: pointer; }
#pickCard select option { background: #16161a; }
#pickCard .pick-button {
  flex: 1; padding: 8px 10px; border: 0; border-radius: 8px; background: #fff; color: #111; cursor: pointer;
  font: inherit; font-size: 11px; font-weight: 600;
}
#pickCard .pick-button.quiet { flex: 0 0 auto; background: rgba(255,255,255,0.1); color: #fff; font-weight: 500; }
`

// ---------- Card rows ----------
function row(label, ...controls) {
  const line = document.createElement('div')
  line.className = 'pick-row'
  if (label) {
    const text = document.createElement('div')
    text.className = 'pick-label'
    text.textContent = label
    line.append(text)
  }
  line.append(...controls)
  return line
}

// A copy of one of the page's own controls. Changing the copy changes the real one and tells the page, exactly as
// if the real one had been used.
function mirror(original) {
  const copy = original.cloneNode(true)
  copy.removeAttribute('id')
  const checkable = original.type === 'checkbox' || original.type === 'radio'
  if (checkable) copy.checked = original.checked
  else copy.value = original.value
  for (const type of ['input', 'change']) {
    copy.addEventListener(type, () => {
      if (checkable) original.checked = copy.checked
      else original.value = copy.value
      original.dispatchEvent(new Event(type, { bubbles: true }))
    })
  }
  return copy
}

// One of a set of the page's radio buttons, as a dropdown: options are [radio element, text].
function choice(options) {
  const select = document.createElement('select')
  options.forEach(([radio, text], index) => {
    select.append(new Option(text, String(index)))
    if (radio.checked) select.value = String(index)
  })
  select.addEventListener('change', () => {
    const radio = options[Number(select.value)][0]
    radio.checked = true
    radio.dispatchEvent(new Event('change', { bubbles: true }))
  })
  return select
}

function button(text, onClick, quiet) {
  const element = document.createElement('button')
  element.type = 'button'
  element.className = 'pick-button' + (quiet ? ' quiet' : '')
  element.textContent = text
  element.addEventListener('click', onClick)
  return element
}

export const rows = { row, mirror, choice, button }

// ---------- Lighting a part up ----------
// The soft light a part takes on while the pointer is over it, as red, green, blue.
export const GLOW = [176, 156, 255]

// Lights whole materials up. tint(material) shifts a material's colour toward the light and puts back the one lit
// before it; tint(null) only puts back. glow(material, on) is for a see-through print layer, whose own colour is
// never changed by the page.
export function createLight(THREE) {
  const color = new THREE.Color(`rgb(${GLOW.join(',')})`)
  let lit = null
  return {
    color,
    tint(material) {
      if (lit) { lit.material.color.copy(lit.color); lit = null }
      if (material) {
        lit = { material, color: material.color.clone() }
        // a soft lift: a dark colour shows a small push plainly, a pale one needs far more before it shows at all
        const hex = material.color.getHex(THREE.SRGBColorSpace)
        const bright = ((hex >> 16) + ((hex >> 8) & 255) + (hex & 255)) / 765
        material.color.lerp(color, 0.012 + 0.62 * bright * bright * bright)
      }
    },
    // light ink takes the tint and dark ink takes the shine, so a design of any colour shows it
    glow(material, on) {
      if (!material.userData.pickBase) material.userData.pickBase = material.color.clone()
      material.color.copy(material.userData.pickBase)
      if (on) material.color.copy(color)
      material.emissive.copy(color)
      material.emissiveIntensity = on ? 0.35 : 0
    },
  }
}

// Tells where a print layer's picture has ink, so a click on the bare surface around a design reaches whatever
// is under it. getTexture returns the layer's texture, whose image is a canvas; the answer takes the hit's
// texture coordinates.
export function createInk(getTexture) {
  const W = 340
  let alpha = null, version = -1, height = 0
  return uv => {
    const map = getTexture()
    if (!map || !map.image || !map.image.width) return false
    if (map.version !== version || !alpha) {
      version = map.version
      height = Math.max(1, Math.round(W * map.image.height / map.image.width))
      const canvas = document.createElement('canvas')
      canvas.width = W
      canvas.height = height
      const context = canvas.getContext('2d', { willReadFrequently: true })
      context.drawImage(map.image, 0, 0, W, height)
      alpha = context.getImageData(0, 0, W, height).data
    }
    const v = map.flipY ? 1 - uv.y : uv.y
    const x = Math.floor(uv.x * W), y = Math.floor(v * height)
    // a little reach around the ink, so thin lettering is easy to hit
    for (const [dx, dy] of [[0, 0], [5, 0], [-5, 0], [0, 5], [0, -5]]) {
      const px = x + dx, py = y + dy
      if (px < 0 || py < 0 || px >= W || py >= height) continue
      if (alpha[(py * W + px) * 4 + 3] > 24) return true
    }
    return false
  }
}

// ---------- The picker ----------
export function createPicker(mockup, { resolve, highlight, card, thin }) {
  const { THREE, renderer, camera, root } = mockup
  const canvas = renderer.domElement
  const raycaster = new THREE.Raycaster()
  const pointer = new THREE.Vector2()

  const style = document.createElement('style')
  style.textContent = STYLE
  document.head.append(style)
  const box = document.createElement('div')
  box.id = 'pickCard'
  box.hidden = true
  box.setAttribute('role', 'dialog')
  document.body.append(box)

  const shown = object => {
    for (let at = object; at; at = at.parent) if (!at.visible) return false
    return true
  }

  // The part under this point of the screen, or null.
  function partAt(clientX, clientY) {
    const rect = canvas.getBoundingClientRect()
    pointer.set(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1)
    raycaster.setFromCamera(pointer, camera)
    let found = null, reach = Infinity, on = null
    for (const hit of raycaster.intersectObject(root, true)) {
      if (!hit.object.isMesh || !shown(hit.object)) continue
      const part = resolve(hit)
      if (part === false) continue
      found = part || null
      reach = hit.distance
      on = hit.object
      break
    }
    const fine = thin ? thin().filter(shown) : []
    if (!fine.length || (found && fine.includes(on))) return found
    // a few pixels to each side, against the thin parts only; one counts unless something else is in front of it
    const slips = [[0, 0]]
    for (const slip of [3, 6, 9, 12]) {
      const d = Math.round(slip * 0.7)
      slips.push([slip, 0], [-slip, 0], [0, slip], [0, -slip], [d, d], [-d, d], [d, -d], [-d, -d])
    }
    for (const [dx, dy] of slips) {
      pointer.set(((clientX + dx - rect.left) / rect.width) * 2 - 1, -((clientY + dy - rect.top) / rect.height) * 2 + 1)
      raycaster.setFromCamera(pointer, camera)
      const hit = raycaster.intersectObjects(fine, false)[0]
      if (!hit || hit.distance > reach * 1.02) continue
      const part = resolve(hit)
      if (part) return part
    }
    return found
  }

  let lit = null
  function light(part) {
    const key = part ? part.key : null
    if (key === lit) return
    lit = key
    highlight(part)
    canvas.style.cursor = part ? 'pointer' : ''
  }

  // ---------- The card ----------
  let open = null           // the part whose card is showing
  let anchor = [0, 0]
  function place() {
    const gap = 16, edge = 10
    const width = box.offsetWidth, height = box.offsetHeight
    let left = anchor[0] + gap
    if (left + width > innerWidth - edge) left = anchor[0] - gap - width
    let top = anchor[1] - height / 2
    left = Math.max(edge, Math.min(left, innerWidth - edge - width))
    top = Math.max(edge, Math.min(top, innerHeight - edge - height))
    box.style.left = `${left}px`
    box.style.top = `${top}px`
  }
  function fill() {
    const content = card(open)
    box.replaceChildren()
    const title = document.createElement('div')
    title.className = 'pick-title'
    const name = document.createElement('span')
    name.textContent = content.title
    const shut = document.createElement('button')
    shut.type = 'button'
    shut.className = 'pick-close'
    shut.setAttribute('aria-label', 'Close')
    shut.innerHTML = '&times;'
    shut.addEventListener('click', hide)
    title.append(name, shut)
    box.append(title, ...content.rows)
    box.setAttribute('aria-label', content.title)
  }
  function show(part, clientX, clientY) {
    open = part
    anchor = [clientX, clientY]
    box.hidden = false
    fill()
    place()
    requestAnimationFrame(() => box.classList.add('shown'))
  }
  function hide() {
    if (!open) return
    open = null
    box.classList.remove('shown')
    box.hidden = true
  }
  // rebuild the open card in place, for when one of its controls changes which controls it should hold
  function refresh() {
    if (!open) return
    fill()
    place()
  }

  // ---------- Pointer ----------
  // Finding the part under the pointer takes longer on a detailed model, so the next look waits in step with
  // how long the last one took and the picture keeps moving smoothly.
  let queued = null, waiting = null, nextLook = 0
  function look() {
    waiting = null
    if (!queued) return
    const [x, y] = queued
    queued = null
    const began = performance.now()
    light(partAt(x, y))
    const took = performance.now() - began
    nextLook = performance.now() + Math.min(140, took * 2.5)
  }
  canvas.addEventListener('pointermove', event => {
    if (event.pointerType !== 'mouse') return
    if (event.buttons) { queued = null; light(null); return }          // a drag turns the product; nothing lights up meanwhile
    queued = [event.clientX, event.clientY]
    if (waiting == null) waiting = setTimeout(look, Math.max(0, nextLook - performance.now()))
  })
  canvas.addEventListener('pointerleave', () => { queued = null; light(null) })

  // A click is a press and release in nearly the same spot; anything longer or further is a drag.
  let press = null
  canvas.addEventListener('pointerdown', event => {
    press = event.button === 0 ? { x: event.clientX, y: event.clientY, at: performance.now(), id: event.pointerId } : null
  })
  canvas.addEventListener('pointerup', event => {
    const from = press
    press = null
    if (!from || from.id !== event.pointerId) return
    if (Math.hypot(event.clientX - from.x, event.clientY - from.y) > 6 || performance.now() - from.at > 600) return
    const part = partAt(event.clientX, event.clientY)
    if (!part) { hide(); return }
    if (event.pointerType !== 'mouse') {
      // no hover on a touch screen: flash the part so the tap is seen to land
      light(part)
      setTimeout(() => light(null), 450)
    } else {
      light(null)       // show the part's true colour while it is being changed
    }
    show(part, event.clientX, event.clientY)
  })

  document.addEventListener('pointerdown', event => {
    if (open && !box.contains(event.target) && event.target !== canvas) hide()
  })
  document.addEventListener('keydown', event => { if (event.key === 'Escape') hide() })
  window.addEventListener('resize', () => { if (open) place() })

  return { show, hide, refresh, partAt }
}
