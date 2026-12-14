// Shared motion and video export for the InitialConcept 3D mockups.
//
// A mockup hands over its three.js pieces once and gets two things back in its toolbar:
//   1. an Animate menu with preset moves that play live in the editor, and
//   2. a Video section in its Export menu that renders the chosen move to an MP4.
//
// The moves are applied to a wrapper group around the mockup, plus a temporary camera pull-back, so they
// never touch the mockup's own controls (tilt, orbit, zoom). The person can keep orbiting while a move plays.

const TAU = Math.PI * 2
const MUXER_URL = 'https://cdn.jsdelivr.net/npm/mp4-muxer@5.2.2/build/mp4-muxer.mjs'

const QUANTIZER = 17   // H.264 quality step, 0 to 51. Lower is sharper and larger; 17 is close to lossless to the eye.

const clamp01 = v => Math.max(0, Math.min(1, v))
const easeOut = t => 1 - Math.pow(1 - t, 3)
const easeInOut = t => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2)
const easeOutBack = t => 1 + 2.4 * Math.pow(t - 1, 3) + 1.4 * Math.pow(t - 1, 2)
function bounceOut(t) {
  const n = 7.5625, d = 2.75
  if (t < 1 / d) return n * t * t
  if (t < 2 / d) return n * (t -= 1.5 / d) * t + 0.75
  if (t < 2.5 / d) return n * (t -= 2.25 / d) * t + 0.9375
  return n * (t -= 2.625 / d) * t + 0.984375
}

// Each move maps time (0 to 1) to a pose.
//   rotX, rotY, rotZ: turns in radians.  lift: height off the floor, in mockup heights.
//   scale: size, from the floor up.       dolly: camera distance, as a multiple of where the person left it.
// Looping moves end exactly where they start. One-shot moves finish early and hold, so the video ends on the design.
const ALL_PRESETS = [
  { id: 'spin', label: 'Spin', loop: true, pose: t => ({ rotY: TAU * t }) },
  { id: 'sway', label: 'Sway', loop: true, pose: t => ({ rotY: 0.5 * Math.sin(TAU * t) }) },
  { id: 'float', label: 'Float', loop: true, pose: t => ({
    lift: 0.07 + 0.035 * Math.sin(TAU * t), rotY: 0.2 * Math.sin(TAU * t), rotZ: 0.035 * Math.sin(TAU * t + 1.2),
  }) },
  { id: 'rock', label: 'Rock', loop: true, pose: t => ({ rotZ: 0.1 * Math.sin(TAU * t), rotY: 0.22 * Math.sin(TAU * t + 0.6) }) },
  { id: 'drop', label: 'Drop In', loop: false, pose: t => {
    const u = clamp01(t / 0.62)
    return { lift: 1.7 * (1 - bounceOut(u)), rotY: -0.7 * (1 - easeOut(u)) }
  } },
  { id: 'zoom', label: 'Zoom In', loop: false, pose: t => {
    const e = easeInOut(clamp01(t / 0.8))
    return { dolly: 2.1 - 1.1 * e, rotY: -0.9 * (1 - e) }
  } },
  { id: 'pop', label: 'Pop', loop: false, pose: t => {
    const u = clamp01(t / 0.5)
    return { scale: Math.max(0.001, easeOutBack(u)), rotY: -1.3 * (1 - easeOut(u)) }
  } },
  { id: 'reveal', label: 'Reveal', loop: false, pose: t => {
    const e = easeOut(clamp01(t / 0.82))
    return { rotY: TAU * (1 - e), dolly: 1.3 - 0.3 * e }
  } },
]

const RATIOS = [
  { id: 'screen', label: 'Screen' },
  { id: '16:9', label: '16:9', value: 16 / 9 },
  { id: '1:1', label: '1:1', value: 1 },
  { id: '4:5', label: '4:5', value: 4 / 5 },
  { id: '9:16', label: '9:16', value: 9 / 16 },
]

const CSS = `
.fxm-wrap { position: relative; }
.fxm-menu {
  position: absolute; left: 50%; transform: translateX(-50%); bottom: 40px; width: 232px;
  display: none; flex-direction: column; gap: 10px;
  background: rgba(14,14,18,0.92); backdrop-filter: blur(20px);
  border: 1px solid rgba(255,255,255,0.12); border-radius: 14px;
  padding: 12px; box-shadow: 0 18px 44px rgba(0,0,0,0.35);
}
.fxm-wrap.open .fxm-menu { display: flex; }
.fxm-title { color: rgba(255,255,255,0.38); font-size: 10px; letter-spacing: 0.11em; text-transform: uppercase; }
.fxm-grid { display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 6px; }
.fxm-grid button, .fxm-seg button { padding: 7px 4px; text-align: center; font-size: 10px; }
.fxm-grid button.active, .fxm-seg button.active, .fxm-btn.active {
  border-color: rgba(255,255,255,0.3); background: rgba(255,255,255,0.14); color: #fff;
}
.fxm-row { display: flex; flex-direction: column; gap: 7px; }
.fxm-label {
  display: flex; justify-content: space-between; color: rgba(255,255,255,0.4);
  font-size: 10px; letter-spacing: 0.1em; text-transform: uppercase;
}
.fxm-label span { color: rgba(255,255,255,0.62); font-variant-numeric: tabular-nums; }
.fxm-video { display: flex; flex-direction: column; gap: 8px; padding-top: 10px; border-top: 1px solid rgba(255,255,255,0.08); }
.fxm-seg { display: grid; gap: 4px; }
.fxm-seg.ratio { grid-template-columns: 1.35fr 1fr 1fr 1fr 1fr; }
.fxm-seg.three { grid-template-columns: 44px 1fr 1fr 1fr; align-items: center; }
.fxm-seg.fps { grid-template-columns: 44px 1fr 1fr; align-items: center; }
.fxm-seg .fxm-key { color: rgba(255,255,255,0.68); font-size: 11px; letter-spacing: 0.08em; text-transform: uppercase; }
.fxm-note { color: rgba(255,255,255,0.34); font-size: 10px; line-height: 1.4; }
.fxm-overlay {
  position: fixed; inset: 0; z-index: 400; display: none; align-items: center; justify-content: center;
  background: rgba(8,8,10,0.94); color: #fff; font-family: system-ui, sans-serif;
}
.fxm-overlay.open { display: flex; }
.fxm-card { width: 300px; display: flex; flex-direction: column; gap: 14px; text-align: center; }
.fxm-card b { font-size: 15px; font-weight: 600; letter-spacing: 0.02em; }
.fxm-card small { color: rgba(255,255,255,0.5); font-size: 12px; line-height: 1.5; }
.fxm-bar { height: 3px; border-radius: 3px; background: rgba(255,255,255,0.14); overflow: hidden; }
.fxm-bar i { display: block; height: 100%; width: 0; background: #fff; }
.fxm-card button { align-self: center; }
`

function el(tag, className, text) {
  const node = document.createElement(tag)
  if (className) node.className = className
  if (text != null) node.textContent = text
  return node
}

function button(label, className) {
  const node = el('button', className, label)
  node.type = 'button'
  return node
}

// Yields to the browser without the one-second delay that timers get in a background tab.
const tickChannel = new MessageChannel()
const tickQueue = []
tickChannel.port1.onmessage = () => { const resolve = tickQueue.shift(); if (resolve) resolve() }
const nextTick = () => new Promise(resolve => { tickQueue.push(resolve); tickChannel.port2.postMessage(0) })

export function createMotion(options) {
  // options.presets: optional list of preset ids to offer, in the usual order. Left out, every preset is offered.
  const PRESETS = options.presets ? ALL_PRESETS.filter(p => options.presets.includes(p.id)) : ALL_PRESETS
  const {
    THREE, renderer, scene, camera, controls, root,
    getBounds,          // () => ({ center: Vector3, height, floorY })
    toolbarAnchor,      // the Animate button is inserted before this element
    exportMenu,         // the Video section is added to this menu
    exportMenuAnchor,   // ... before this element (optional)
    closeExportMenu,    // closes the export menu
    hideShadow,         // () => true when the floor shadow should be left out of the video
    floor,
    name,               // file name prefix
  } = options

  // The wrapper group that the moves act on.
  const rig = new THREE.Group()
  root.parent.add(rig)
  rig.add(root)

  const state = { preset: null, duration: 4, started: 0, exporting: false, ratio: 'screen', fps: 30 }
  const euler = new THREE.Euler()
  const pivot = new THREE.Vector3()
  const turned = new THREE.Vector3()
  const savedCamera = new THREE.Vector3()

  function setPose(pose) {
    const bounds = getBounds()
    const scale = pose.scale == null ? 1 : pose.scale
    euler.set(pose.rotX || 0, pose.rotY || 0, pose.rotZ || 0, 'YXZ')
    rig.quaternion.setFromEuler(euler)
    rig.scale.setScalar(scale)
    // Turn and scale around the point where the mockup meets the floor, so it never slides or sinks.
    pivot.set(bounds.center.x, bounds.floorY, bounds.center.z)
    turned.copy(pivot).multiplyScalar(scale).applyQuaternion(rig.quaternion)
    rig.position.copy(pivot).sub(turned)
    rig.position.y += (pose.lift || 0) * bounds.height
  }

  // Pulls the camera back for this one frame; put back straight after the frame is drawn.
  function pushCamera(dolly) {
    savedCamera.copy(camera.position)
    if (dolly && dolly !== 1) camera.position.sub(controls.target).multiplyScalar(dolly).add(controls.target)
  }
  function popCamera() { camera.position.copy(savedCamera) }

  function presetById(id) { return PRESETS.find(p => p.id === id) || null }

  // The mockup's own render loop calls this in place of renderer.render().
  function render(now) {
    if (state.exporting) return
    const preset = presetById(state.preset)
    if (!preset) {
      setPose({})
      renderer.render(scene, camera)
      return
    }
    const elapsed = ((now == null ? performance.now() : now) - state.started) / 1000
    const pose = preset.pose((elapsed / state.duration) % 1)
    setPose(pose)
    pushCamera(pose.dolly)
    renderer.render(scene, camera)
    popCamera()
  }

  // ---------- Interface ----------
  const style = el('style')
  style.textContent = CSS
  document.head.appendChild(style)

  const wrap = el('div', 'fxm-wrap')
  const animateBtn = button('Animate', 'fxm-btn')
  animateBtn.setAttribute('aria-haspopup', 'true')
  const menu = el('div', 'fxm-menu')
  menu.appendChild(el('div', 'fxm-title', 'Motion'))
  const grid = el('div', 'fxm-grid')
  const presetButtons = new Map()
  const noneBtn = button('None', 'active')
  grid.appendChild(noneBtn)
  presetButtons.set(null, noneBtn)
  PRESETS.forEach(preset => {
    const b = button(preset.label)
    presetButtons.set(preset.id, b)
    grid.appendChild(b)
    b.addEventListener('click', () => choosePreset(preset.id))
  })
  noneBtn.addEventListener('click', () => choosePreset(null))
  menu.appendChild(grid)

  const durationRow = el('div', 'fxm-row')
  const durationLabel = el('div', 'fxm-label', 'Duration ')
  const durationValue = el('span', null, '4.0 s')
  durationLabel.appendChild(durationValue)
  const durationInput = el('input')
  durationInput.type = 'range'
  durationInput.min = '1.5'; durationInput.max = '10'; durationInput.step = '0.5'; durationInput.value = '4'
  durationInput.setAttribute('aria-label', 'Animation duration in seconds')
  durationRow.append(durationLabel, durationInput)
  menu.appendChild(durationRow)
  menu.appendChild(el('div', 'fxm-note', 'Export the move as a video from the Export menu.'))
  wrap.append(animateBtn, menu)
  toolbarAnchor.parentNode.insertBefore(wrap, toolbarAnchor)

  function choosePreset(id) {
    state.preset = id
    state.started = performance.now()
    presetButtons.forEach((b, key) => b.classList.toggle('active', key === id))
    animateBtn.classList.toggle('active', id != null)
  }
  durationInput.addEventListener('input', () => {
    state.duration = Number(durationInput.value)
    durationValue.textContent = `${state.duration.toFixed(1)} s`
    state.started = performance.now()
  })
  animateBtn.addEventListener('click', event => {
    event.stopPropagation()
    if (closeExportMenu) closeExportMenu()
    wrap.classList.toggle('open')
  })
  // Capture phase, so it still closes when another menu's button stops the click from bubbling.
  document.addEventListener('click', event => { if (!wrap.contains(event.target)) wrap.classList.remove('open') }, true)

  // Video section inside the mockup's Export menu
  const video = el('div', 'fxm-video')
  video.appendChild(el('div', 'fxm-title', 'Video'))
  const ratioSeg = el('div', 'fxm-seg ratio')
  RATIOS.forEach(ratio => {
    const b = button(ratio.label, ratio.id === state.ratio ? 'active' : '')
    b.addEventListener('click', event => {
      event.stopPropagation()
      state.ratio = ratio.id
      ratioSeg.querySelectorAll('button').forEach(other => other.classList.toggle('active', other === b))
    })
    ratioSeg.appendChild(b)
  })
  video.appendChild(ratioSeg)
  const fpsSeg = el('div', 'fxm-seg fps')
  fpsSeg.appendChild(el('div', 'fxm-key', 'FPS'))
  ;[30, 60].forEach(fps => {
    const b = button(String(fps), fps === state.fps ? 'active' : '')
    b.addEventListener('click', event => {
      event.stopPropagation()
      state.fps = fps
      fpsSeg.querySelectorAll('button').forEach(other => other.classList.toggle('active', other === b))
    })
    fpsSeg.appendChild(b)
  })
  video.appendChild(fpsSeg)
  const sizeSeg = el('div', 'fxm-seg three')
  sizeSeg.appendChild(el('div', 'fxm-key', 'MP4'))
  ;[[720, '720P'], [1080, '1080P'], [2160, '4K']].forEach(([height, label]) => {
    const b = button(label)
    b.setAttribute('data-fxkits-export', '')
    b.addEventListener('click', () => {
      if (closeExportMenu) closeExportMenu()
      exportVideo(height)
    })
    sizeSeg.appendChild(b)
  })
  video.appendChild(sizeSeg)
  if (exportMenu) exportMenu.insertBefore(video, exportMenuAnchor || null)

  // Progress screen
  const overlay = el('div', 'fxm-overlay')
  const card = el('div', 'fxm-card')
  const overlayTitle = el('b', null, 'Rendering video')
  const overlayText = el('small', null, '')
  const bar = el('div', 'fxm-bar')
  const barFill = el('i')
  bar.appendChild(barFill)
  const cancelBtn = button('Cancel')
  card.append(overlayTitle, bar, overlayText, cancelBtn)
  overlay.appendChild(card)
  document.body.appendChild(overlay)
  let cancelled = false
  cancelBtn.addEventListener('click', () => {
    if (state.exporting) cancelled = true
    else overlay.classList.remove('open')
  })

  function showProgress(title, text, fraction, done) {
    overlay.classList.add('open')
    overlayTitle.textContent = title
    overlayText.textContent = text
    barFill.style.width = `${Math.round(clamp01(fraction) * 100)}%`
    bar.style.display = done ? 'none' : ''
    cancelBtn.textContent = done ? 'Close' : 'Cancel'
  }

  // ---------- Video export ----------
  // Every frame is posed, drawn and encoded one at a time, so the video is exact and smooth however slow the
  // computer is. Sizes up to 1080p are drawn at double size and scaled down, which smooths edges and fine print.
  async function pickCodec(width, height, fps, bitrate) {
    const candidates = ['avc1.640034', 'avc1.640033', 'avc1.64002A', 'avc1.640028', 'avc1.4D4028', 'avc1.42E028', 'avc1.42E01F']
    // Fixed-quality encoding first: every frame is held to the same sharpness whatever it costs in file size.
    // Encoders that cannot do it get a generous fixed bitrate instead.
    for (const bitrateMode of ['quantizer', 'constant']) {
      for (const codec of candidates) {
        const config = { codec, width, height, bitrate, framerate: fps, latencyMode: 'quality', bitrateMode }
        try {
          const result = await VideoEncoder.isConfigSupported(config)
          if (result && result.supported) return config
        } catch (_) {}
      }
    }
    return null
  }

  async function exportVideo(targetHeight) {
    if (state.exporting) return
    if (typeof VideoEncoder === 'undefined' || typeof VideoFrame === 'undefined') {
      showProgress('Video export is not available', 'This browser cannot encode video. Use a recent Chrome, Edge, Brave, Safari or Firefox.', 0, true)
      return
    }
    const preset = presetById(state.preset) || PRESETS[0]
    const fps = state.fps
    const ratio = RATIOS.find(r => r.id === state.ratio)
    const aspect = ratio && ratio.value ? ratio.value : innerWidth / innerHeight
    // The chosen size is the short side for wide videos and the width for tall ones, as video platforms count it.
    let width = aspect >= 1 ? targetHeight * aspect : targetHeight
    let height = aspect >= 1 ? targetHeight : targetHeight / aspect
    width = Math.round(width / 2) * 2
    height = Math.round(height / 2) * 2
    const megapixels = width * height / 1e6
    // Generous on purpose: flat studio backgrounds band and block badly when the encoder is starved.
    const bitrate = Math.min(120e6, Math.round(megapixels * 11e6 * (fps > 30 ? 1.4 : 1)))

    state.exporting = true
    cancelled = false
    showProgress('Rendering video', 'Preparing...', 0)
    await nextTick()

    const saved = {
      pixelRatio: renderer.getPixelRatio(),
      size: renderer.getSize(new THREE.Vector2()),
      aspect: camera.aspect,
      fov: camera.fov,
      floorVisible: floor ? floor.visible : true,
    }
    let encoder = null
    let failure = null
    try {
      const config = await pickCodec(width, height, fps, bitrate)
      if (!config) throw new Error(`This computer cannot encode ${width} x ${height} video. Try a smaller size.`)
      const { Muxer, ArrayBufferTarget } = await import(MUXER_URL)
      const target = new ArrayBufferTarget()
      const muxer = new Muxer({ target, video: { codec: 'avc', width, height, frameRate: fps }, fastStart: 'in-memory' })
      encoder = new VideoEncoder({
        output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
        error: error => { failure = error },
      })
      encoder.configure(config)

      const limit = Math.min(8192, renderer.capabilities.maxTextureSize || 8192)
      const oversize = targetHeight <= 1080 && Math.max(width, height) * 2 <= limit ? 2 : 1
      const scaled = document.createElement('canvas')
      scaled.width = width
      scaled.height = height
      const cx = scaled.getContext('2d', { alpha: false })
      cx.imageSmoothingEnabled = true
      cx.imageSmoothingQuality = 'high'

      renderer.setPixelRatio(1)
      renderer.setSize(width * oversize, height * oversize, false)
      camera.aspect = width / height
      // A tall frame keeps the same view across as a square one, so the mockup is never cut off at the sides.
      if (camera.aspect < 1) {
        camera.fov = THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(saved.fov) / 2) / camera.aspect))
      }
      camera.updateProjectionMatrix()
      if (floor && hideShadow && hideShadow()) floor.visible = false

      const total = Math.max(2, Math.round(state.duration * fps))
      const frameMicros = 1e6 / fps
      for (let i = 0; i < total; i++) {
        if (cancelled) break
        if (failure) throw failure
        const pose = preset.pose(i / total)
        setPose(pose)
        pushCamera(pose.dolly)
        renderer.render(scene, camera)
        popCamera()
        let source = renderer.domElement
        if (oversize > 1) {
          cx.drawImage(renderer.domElement, 0, 0, width, height)
          source = scaled
        }
        const frame = new VideoFrame(source, { timestamp: Math.round(i * frameMicros), duration: Math.round(frameMicros) })
        const frameOptions = { keyFrame: i % (fps * 2) === 0 }
        if (config.bitrateMode === 'quantizer') frameOptions.avc = { quantizer: QUANTIZER }
        encoder.encode(frame, frameOptions)
        frame.close()
        while (encoder.encodeQueueSize > 3) await nextTick()
        if (i % 3 === 0) {
          showProgress('Rendering video', `Frame ${i + 1} of ${total}  -  ${width} x ${height}, ${fps} fps`, (i + 1) / total)
          await nextTick()
        }
      }

      if (!cancelled) {
        showProgress('Rendering video', 'Finishing the file...', 1)
        await encoder.flush()
        if (failure) throw failure
        muxer.finalize()
        const blob = new Blob([target.buffer], { type: 'video/mp4' })
        const url = URL.createObjectURL(blob)
        const label = targetHeight >= 2160 ? '4k' : `${targetHeight}p`
        const a = document.createElement('a')
        a.href = url
        a.download = `${name || 'mockup'}-${preset.id}-${label}.mp4`
        document.body.appendChild(a)
        a.click()
        document.body.removeChild(a)
        setTimeout(() => URL.revokeObjectURL(url), 8000)
      }
    } catch (error) {
      failure = error
      console.error(error)
    } finally {
      try { if (encoder && encoder.state !== 'closed') encoder.close() } catch (_) {}
      renderer.setPixelRatio(saved.pixelRatio)
      renderer.setSize(saved.size.x, saved.size.y, false)
      camera.aspect = saved.aspect
      camera.fov = saved.fov
      camera.updateProjectionMatrix()
      if (floor) floor.visible = saved.floorVisible
      state.exporting = false
      state.started = performance.now()
    }
    if (failure) showProgress('The video could not be made', String(failure.message || failure), 0, true)
    else overlay.classList.remove('open')
  }

  return { render, choosePreset, exportVideo, state, presets: PRESETS }
}
