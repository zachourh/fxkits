// The editor bar on every product maker. It works on the maker's own controls (#maker, ids mk-<id>), so it
// needs nothing from each product:
//   a command bar that changes the product from a sentence, undo and redo, automatic saving, versions,
//   compare with the last version, front / back / side / top views, fullscreen, keyboard shortcuts,
//   and reset and lock on every setting.
(function () {
  var slug = (window.location.pathname.match(/\/interactive-products\/([a-z-]+)\//) || [])[1]
  if (!slug) return
  var AUTO = 'ic_auto:' + slug, VERSIONS = 'ic_versions:' + slug
  var openedWithDesign = /(?:^#|&)craft=/.test(window.location.hash)
  var maker = null, bar = null, note = null
  var history = [], at = -1, applying = false, timer = 0
  var defaults = {}, locked = {}, comparing = null

  function controls() {
    return Array.prototype.filter.call(maker.querySelectorAll('[id^="mk-"]'), function (control) {
      if (control.tagName === 'SELECT') return true
      return control.tagName === 'INPUT' && ['checkbox', 'color', 'text', 'range', 'number'].indexOf(control.type) >= 0
    })
  }
  function valueOf(control) {
    if (control.type === 'checkbox') return control.checked ? 1 : 0
    if (control.type === 'range' || control.type === 'number') return Number(control.value)
    return control.value
  }
  function read() { return controls().map(function (control) { return [control.id.slice(3), valueOf(control)] }) }
  function fire(control, type) { control.dispatchEvent(new Event(type, { bubbles: true })) }
  // Sets the controls that differ. Locked settings are left alone. Returns how many changed.
  function write(entries, force) {
    var changed = 0
    applying = true
    entries.forEach(function (entry) {
      if (!Array.isArray(entry) || entry.length !== 2) return
      var control = document.getElementById('mk-' + entry[0])
      if (!control || !maker.contains(control) || control.type === 'file' || control.tagName === 'BUTTON') return
      if (locked[entry[0]] && !force) return
      if (control.type === 'checkbox') {
        var on = entry[1] === 1 || entry[1] === true
        if (control.checked === on) return
        control.checked = on
      } else {
        var value = String(entry[1])
        if (String(control.value).toLowerCase() === value.toLowerCase()) return
        if (control.tagName === 'SELECT' && !Array.prototype.some.call(control.options, function (option) { return option.value === value })) return
        control.value = value
      }
      changed += 1
      fire(control, 'input')
      fire(control, 'change')
    })
    applying = false
    return changed
  }
  function same(a, b) { return JSON.stringify(a) === JSON.stringify(b) }
  function say(message) {
    note.textContent = message || ''
    clearTimeout(say.timer)
    if (message) say.timer = setTimeout(function () { note.textContent = '' }, 3200)
  }

  // ---- Undo, redo and automatic saving ----
  function record() {
    var now = read()
    if (at >= 0 && same(history[at], now)) return
    history = history.slice(0, at + 1)
    history.push(now)
    if (history.length > 80) history.shift()
    at = history.length - 1
    try { localStorage.setItem(AUTO, JSON.stringify({ entries: now, locked: Object.keys(locked) })) } catch (_) {}
    buttons()
  }
  function step(by) {
    if (comparing || at + by < 0 || at + by >= history.length) return
    at += by
    write(history[at])
    try { localStorage.setItem(AUTO, JSON.stringify({ entries: read(), locked: Object.keys(locked) })) } catch (_) {}
    buttons()
  }
  function buttons() {
    bar.querySelector('[data-do="undo"]').disabled = at <= 0
    bar.querySelector('[data-do="redo"]').disabled = at >= history.length - 1
  }

  // ---- Versions ----
  function versions() {
    try { var list = JSON.parse(localStorage.getItem(VERSIONS) || '[]'); return Array.isArray(list) ? list : [] } catch (_) { return [] }
  }
  function saveVersion() {
    var list = versions()
    var style = document.getElementById('mk-style')
    list.unshift({ name: 'Version ' + (list.length + 1), style: style ? style.value : '', at: Date.now(), entries: read() })
    try { localStorage.setItem(VERSIONS, JSON.stringify(list.slice(0, 20))) } catch (_) {}
    drawVersions()
    say('Version saved')
  }
  function drawVersions() {
    var menu = bar.querySelector('.ic-menu'), list = versions()
    menu.textContent = ''
    var save = document.createElement('button')
    save.type = 'button'; save.textContent = 'Save this version'
    save.addEventListener('click', saveVersion)
    menu.appendChild(save)
    list.forEach(function (version, index) {
      var row = document.createElement('div')
      row.className = 'ic-version'
      var open = document.createElement('button')
      open.type = 'button'
      var when = new Date(version.at)
      open.textContent = String(version.name).slice(0, 30) + '  ' + when.toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) + ' ' + when.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
      open.title = 'Go back to this version'
      open.addEventListener('click', function () { write(version.entries); record(); say(version.name + ' restored'); menu.hidden = true })
      var remove = document.createElement('button')
      remove.type = 'button'; remove.className = 'ic-x'; remove.innerHTML = '&times;'
      remove.setAttribute('aria-label', 'Delete ' + version.name)
      remove.addEventListener('click', function () {
        var left = versions(); left.splice(index, 1)
        try { localStorage.setItem(VERSIONS, JSON.stringify(left)) } catch (_) {}
        drawVersions()
      })
      row.appendChild(open); row.appendChild(remove)
      menu.appendChild(row)
    })
    if (!list.length) {
      var empty = document.createElement('p')
      empty.textContent = 'No versions yet.'
      menu.appendChild(empty)
    }
  }

  // ---- Compare: while held, shows the last saved version, or the design as it was opened ----
  function compare(on) {
    if (on && !comparing) {
      var list = versions(), before = list.length ? list[0].entries : history[0]
      if (!before || same(before, read())) { say(list.length ? 'Nothing changed since the last version' : 'Nothing changed yet'); return }
      comparing = read()
      write(before, true)
      say(list.length ? 'Showing ' + list[0].name : 'Showing how it opened')
    } else if (!on && comparing) {
      write(comparing, true)
      comparing = null
      say('')
    }
  }

  // ---- Views and fullscreen ----
  var VIEWS = { front: [0, 4], back: [180, 4], side: [90, 4], top: [0, 89] }
  function view(name) {
    var mockup = window.icMockup
    if (!mockup) return
    if (name === 'reset') mockup.resetView()
    else if (mockup.view) mockup.view(VIEWS[name][0], VIEWS[name][1])
  }
  function fullscreen() {
    if (document.fullscreenElement) document.exitFullscreen()
    else if (document.documentElement.requestFullscreen) document.documentElement.requestFullscreen().catch(function () {})
  }

  // ---- Parts of the 3D model: isolate one, pull them apart ----
  function model() { return window.icMockup || null }
  function meshes() {
    var list = [], mockup = model()
    if (mockup) mockup.root.traverse(function (object) { if (object.isMesh) list.push(object) })
    return list
  }
  function partOf(mesh) {
    var materials = model().materials
    for (var id in materials) if (mesh.material === materials[id]) return id
    return mesh.userData && mesh.userData.part ? String(mesh.userData.part) : ''
  }
  function parts() {
    var seen = []
    meshes().forEach(function (mesh) { var id = partOf(mesh); if (id && mesh.visible && seen.indexOf(id) < 0) seen.push(id) })
    return seen
  }
  function nice(id) { var words = id.replace(/[-_]/g, ' '); return words.charAt(0).toUpperCase() + words.slice(1) }
  var isolated = '', exploded = false
  // A hidden mesh moves to a layer the camera does not draw, so the maker's own on/off switches stay as they are.
  function applyParts() {
    var mockup = model()
    if (!mockup) return
    var THREE = mockup.THREE
    meshes().forEach(function (mesh) {
      mesh.layers.set(isolated && partOf(mesh) !== isolated ? 1 : 0)
      if (mesh.userData.icHome) { mesh.position.copy(mesh.userData.icHome); mesh.userData.icHome = null }
    })
    if (!exploded) return
    mockup.root.updateMatrixWorld(true)
    var centre = new THREE.Box3().setFromObject(mockup.root).getCenter(new THREE.Vector3())
    var moves = meshes().map(function (mesh) {
      var own = new THREE.Box3().setFromObject(mesh).getCenter(new THREE.Vector3())
      return [mesh, own.sub(centre).multiplyScalar(0.7)]
    })
    moves.forEach(function (move) {
      var mesh = move[0]
      if (move[1].length() < mockup.bounds.height * 0.02) return
      mesh.userData.icHome = mesh.position.clone()
      var from = mesh.parent.worldToLocal(mesh.getWorldPosition(new THREE.Vector3()))
      var to = mesh.parent.worldToLocal(mesh.getWorldPosition(new THREE.Vector3()).add(move[1]))
      mesh.position.add(to.sub(from))
    })
  }
  function isolate(id) {
    isolated = id
    applyParts()
    bar.querySelector('[data-do="isolate"]').classList.toggle('ic-on', !!id)
    say(id ? 'Showing only: ' + nice(id) : '')
  }
  function explode(on) {
    exploded = on
    applyParts()
    bar.querySelector('[data-do="explode"]').classList.toggle('ic-on', on)
  }
  function drawParts() {
    var menu = bar.querySelector('.ic-parts')
    menu.textContent = ''
    var all = document.createElement('button')
    all.type = 'button'; all.textContent = 'Show everything'
    all.addEventListener('click', function () { isolate(''); menu.hidden = true })
    menu.appendChild(all)
    parts().forEach(function (id) {
      var button = document.createElement('button')
      button.type = 'button'; button.textContent = nice(id)
      button.addEventListener('click', function () { isolate(id); menu.hidden = true })
      menu.appendChild(button)
    })
  }

  // ---- Measurements drawn over the model, for the products whose size is set in millimetres ----
  // The control and the axis that give the scale: the model is that many millimetres along that axis.
  // A part named third sits outside that measure and is left out of the scale.
  var SCALE = { mug: ['height', 'y'], bottle: ['height', 'y', 'loop'], 'tote-bag': ['width', 'x'], box: ['dimH', 'y'] }
  var measuring = false, overlay = null, box3 = null, boxAt = 0, perUnit = 0
  function measure(on) {
    measuring = on
    bar.querySelector('[data-do="measure"]').classList.toggle('ic-on', on)
    if (!overlay) {
      overlay = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
      overlay.setAttribute('class', 'ic-measure')
      document.body.appendChild(overlay)
    }
    overlay.style.display = on ? 'block' : 'none'
    box3 = null
    if (on) requestAnimationFrame(drawMeasure)
  }
  function drawMeasure(now) {
    if (!measuring) return
    requestAnimationFrame(drawMeasure)
    var mockup = model(), rule = SCALE[slug], control = rule && document.getElementById('mk-' + rule[0])
    if (!mockup || !control) return
    var THREE = mockup.THREE
    if (!box3 || now - boxAt > 400) {
      // Only what is drawn counts: parts switched off or hidden are left out.
      box3 = new THREE.Box3()
      var whole = new THREE.Box3()
      meshes().forEach(function (mesh) {
        if (!mesh.visible) return
        if (mesh.layers.mask & 1) box3.expandByObject(mesh)
        if (partOf(mesh) !== rule[2]) whole.expandByObject(mesh)
      })
      if (!whole.isEmpty()) perUnit = Number(control.value) / whole.getSize(new THREE.Vector3())[rule[1]]
      boxAt = now
    }
    // Pulled apart, the parts are not where they are measured.
    if (box3.isEmpty() || exploded || !perUnit) { overlay.textContent = ''; return }
    var size = box3.getSize(new THREE.Vector3())
    var rect = mockup.renderer.domElement.getBoundingClientRect()
    function point(x, y, z) {
      var v = new THREE.Vector3(x, y, z).project(mockup.camera)
      return [rect.left + (v.x + 1) / 2 * rect.width, rect.top + (1 - v.y) / 2 * rect.height]
    }
    var lo = box3.min, hi = box3.max
    // Measure along the edges of the box that face the camera.
    var nearX = mockup.camera.position.x >= (lo.x + hi.x) / 2 ? hi.x : lo.x
    var nearZ = mockup.camera.position.z >= (lo.z + hi.z) / 2 ? hi.z : lo.z
    var lines = [
      [point(lo.x, lo.y, nearZ), point(hi.x, lo.y, nearZ), size.x],
      [point(nearX, lo.y, nearZ), point(nearX, hi.y, nearZ), size.y],
      [point(nearX, lo.y, lo.z), point(nearX, lo.y, hi.z), size.z]
    ]
    var html = ''
    lines.forEach(function (line) {
      var a = line[0], b = line[1], mm = Math.round(line[2] * perUnit)
      var length = Math.hypot(b[0] - a[0], b[1] - a[1])
      if (length < 24) return
      var mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2, text = mm + ' mm', w = text.length * 6.4 + 12
      html += '<line x1="' + a[0].toFixed(1) + '" y1="' + a[1].toFixed(1) + '" x2="' + b[0].toFixed(1) + '" y2="' + b[1].toFixed(1) + '"/>' +
        '<circle cx="' + a[0].toFixed(1) + '" cy="' + a[1].toFixed(1) + '" r="2.5"/><circle cx="' + b[0].toFixed(1) + '" cy="' + b[1].toFixed(1) + '" r="2.5"/>' +
        '<rect x="' + (mx - w / 2).toFixed(1) + '" y="' + (my - 9).toFixed(1) + '" width="' + w.toFixed(1) + '" height="18" rx="5"/>' +
        '<text x="' + mx.toFixed(1) + '" y="' + (my + 4).toFixed(1) + '">' + text + '</text>'
    })
    overlay.innerHTML = html
  }

  // ---- The logo: drop an image on the product to place it, hold Shift and drag to move it ----
  function logoInput() { return document.getElementById('mk-logo-file') || document.getElementById('wrapFile') }
  function logoTools() {
    window.addEventListener('dragover', function (event) {
      if (logoInput() && event.dataTransfer && Array.prototype.indexOf.call(event.dataTransfer.types, 'Files') >= 0) event.preventDefault()
    })
    window.addEventListener('drop', function (event) {
      var input = logoInput(), file = event.dataTransfer && event.dataTransfer.files[0]
      if (!input || !file) return
      event.preventDefault()
      if (!/^image\//.test(file.type)) { say('Drop a PNG, JPG or SVG image.'); return }
      var files = new DataTransfer()
      files.items.add(file)
      input.files = files.files
      fire(input, 'change')
      var shown = document.getElementById('mk-logo-on')
      if (shown && !shown.checked) { shown.checked = true; fire(shown, 'input'); fire(shown, 'change') }
      say('Logo placed')
    })
    var across = document.getElementById('mk-logo-across'), up = document.getElementById('mk-logo-up')
    if (!across || !up) return
    var drag = null
    window.addEventListener('pointerdown', function (event) {
      var mockup = model()
      if (!event.shiftKey || !mockup || event.target !== mockup.renderer.domElement || locked['logo-across'] || locked['logo-up']) return
      drag = { x: event.clientX, y: event.clientY, across: Number(across.value), up: Number(up.value), size: mockup.renderer.domElement.getBoundingClientRect().height }
      mockup.controls.enabled = false
    }, true)
    window.addEventListener('pointermove', function (event) {
      if (!drag) return
      var limit = function (value) { return Math.max(-1, Math.min(1, value)) }
      across.value = limit(drag.across + (event.clientX - drag.x) / (drag.size * 0.12))
      up.value = limit(drag.up - (event.clientY - drag.y) / (drag.size * 0.12))
      applying = true; fire(across, 'input'); fire(up, 'input'); applying = false
    })
    window.addEventListener('pointerup', function () {
      if (!drag) return
      drag = null
      model().controls.enabled = true
      record()
    })
  }

  // ---- The command bar ----
  async function command(text) {
    var input = bar.querySelector('.ic-ask input'), send = bar.querySelector('.ic-ask button')
    text = text.trim()
    if (!text || send.disabled) return
    send.disabled = true
    say('Working on it...')
    try {
      var token = window.fxkitsToken ? await window.fxkitsToken() : null
      if (!token) throw new Error('sign_in')
      var response = await fetch('/api/craft', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ product: slug, prompt: text, idToken: token })
      })
      var data = await response.json().catch(function () { return null })
      if (response.status === 401) throw new Error('sign_in')
      if (!response.ok || !data || !data.ok) throw new Error('failed')
      var held = data.settings.filter(function (entry) { return locked[entry[0]] }).length
      var changed = write(data.settings)
      if (changed) { record(); input.value = ''; say(changed === 1 ? '1 setting changed' : changed + ' settings changed') }
      else if (held) say('Those settings are locked')
      else say('Nothing to change. Name a part and a colour, for example "red handle".')
      if (window.gtag) gtag('event', 'editor_command', { product: slug, changed: changed, source: data.source })
    } catch (error) {
      say(error && error.message === 'sign_in' ? 'Sign in again to use this.' : 'That did not work. Try again.')
    }
    send.disabled = false
  }

  // ---- Reset and lock on every setting ----
  function tools() {
    Array.prototype.forEach.call(maker.querySelectorAll('.maker-row'), function (row) {
      if (row.querySelector('.ic-row-tools')) return
      var mine = Array.prototype.filter.call(row.querySelectorAll('[id^="mk-"]'), function (control) { return controls().indexOf(control) >= 0 && control.id !== 'mk-style' })
      if (!mine.length) return
      var box = document.createElement('span')
      box.className = 'ic-row-tools'
      var reset = document.createElement('button')
      reset.type = 'button'; reset.textContent = '\u21BA'; reset.title = 'Reset this setting'
      reset.setAttribute('aria-label', 'Reset this setting')
      reset.addEventListener('click', function () {
        if (write(mine.map(function (control) { return [control.id.slice(3), defaults[control.id]] }))) record()
      })
      var lock = document.createElement('button')
      lock.type = 'button'; lock.className = 'ic-lock'
      function draw() {
        var on = mine.every(function (control) { return locked[control.id.slice(3)] })
        row.classList.toggle('ic-locked', on)
        lock.textContent = on ? 'Unlock' : 'Lock'
        lock.title = on ? 'Unlock this setting' : 'Lock this setting, so nothing changes it by accident'
        mine.forEach(function (control) { control.disabled = on })
      }
      lock.addEventListener('click', function () {
        var on = !row.classList.contains('ic-locked')
        mine.forEach(function (control) { if (on) locked[control.id.slice(3)] = true; else delete locked[control.id.slice(3)] })
        draw()
        try { localStorage.setItem(AUTO, JSON.stringify({ entries: read(), locked: Object.keys(locked) })) } catch (_) {}
      })
      box.appendChild(reset); box.appendChild(lock)
      row.appendChild(box)
      draw()
    })
  }

  function build() {
    var style = document.createElement('style')
    style.textContent = [
      '.ic-bar{position:fixed;top:14px;left:50%;transform:translateX(-50%);z-index:40;width:min(760px,calc(100vw - 32px));font-family:Inter,system-ui,sans-serif;color:#fff}',
      '.ic-ask{max-width:560px;margin:0 auto;display:flex;align-items:center;gap:6px;background:#141414;border:1px solid rgba(255,255,255,0.14);border-radius:12px;padding:5px 5px 5px 12px}',
      '.ic-ask:focus-within{border-color:rgba(255,255,255,0.4)}',
      '.ic-ask input{flex:1;min-width:0;background:none;border:0;outline:0;color:#ededed;font:inherit;font-size:13px}',
      '.ic-ask input::placeholder{color:#6a6a6a}',
      '.ic-ask button{width:28px;height:28px;border-radius:50%;border:0;background:#fff;color:#000;font-size:13px;cursor:pointer}',
      '.ic-ask button:disabled{opacity:0.35;cursor:default}',
      '.ic-row{display:flex;flex-wrap:wrap;align-items:center;justify-content:center;gap:2px;margin-top:6px;position:relative}',
      '.ic-row button.ic-on{color:#fff;background:rgba(255,255,255,0.12)}',
      '.ic-row button{height:26px;padding:0 8px;white-space:nowrap;border-radius:7px;border:0;background:none;color:#9a9a9a;font:inherit;font-size:12px;font-weight:500;cursor:pointer}',
      '.ic-row button:hover:not(:disabled){color:#fff;background:rgba(255,255,255,0.08)}',
      '.ic-row button[hidden]{display:none}',
      '.ic-row button:disabled{opacity:0.3;cursor:default}',
      '.ic-sep{width:1px;height:14px;background:rgba(255,255,255,0.14);margin:0 4px}',
      '.ic-note{min-height:16px;margin-top:4px;text-align:center;font-size:12px;color:#9a9a9a}',
      '.ic-menu{position:absolute;top:30px;right:0;width:250px;background:#141414;border:1px solid rgba(255,255,255,0.14);border-radius:10px;padding:6px;box-shadow:0 20px 50px rgba(0,0,0,0.6);text-align:left}',
      '.ic-menu[hidden]{display:none}',
      '.ic-parts{right:auto;left:50%;transform:translateX(-50%);width:190px;max-height:300px;overflow:auto}',
      '.ic-measure{position:fixed;inset:0;width:100vw;height:100vh;z-index:20;pointer-events:none;display:none}',
      '.ic-measure line{stroke:#fff;stroke-width:1;stroke-dasharray:4 3}.ic-measure circle{fill:#fff}.ic-measure rect{fill:#000;stroke:rgba(255,255,255,0.5)}.ic-measure text{fill:#fff;font:500 11px Inter,system-ui,sans-serif;text-anchor:middle}',
      // The card of the part that was clicked sits beside the right panel, as the settings of that part.
      '@media (min-width:1000px){#pickCard{left:auto!important;right:196px!important;top:50%!important;transform:translateY(-50%)!important;width:230px}}',
      '.ic-menu button{display:block;width:100%;text-align:left;height:30px}',
      '.ic-menu p{font-size:12px;color:#6a6a6a;padding:6px 9px}',
      '.ic-version{display:flex;align-items:center}',
      '.ic-version button{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.ic-version .ic-x{width:26px;flex:0 0 26px;padding:0;text-align:center}',
      '#maker .maker-row{position:relative}',
      '.ic-row-tools{position:absolute;left:0;top:50%;transform:translateY(-50%);display:none;gap:2px;background:#101012;padding:2px 4px 2px 0;z-index:2}',
      '#maker .maker-row:hover .ic-row-tools{display:flex}',
      '.ic-row-tools button{height:18px;padding:0 5px;border-radius:5px;border:1px solid rgba(255,255,255,0.18);background:#101012;color:#cfcfcf;font:inherit;font-size:10px;line-height:1;cursor:pointer}',
      '.ic-row-tools button:hover{color:#fff;border-color:#fff}',
      '#maker .maker-row.ic-locked > :not(.ic-row-tools){opacity:0.4}',
      '@media (max-width:1100px){.ic-bar{top:58px}}',
      '@media (max-width:760px){.ic-bar{top:54px}.ic-row [data-view],.ic-row .ic-sep,.ic-row [data-do="full"],.ic-row [data-do="compare"]{display:none}}'
    ].join('\n')
    document.head.appendChild(style)

    bar = document.createElement('div')
    bar.className = 'ic-bar'
    bar.innerHTML =
      '<form class="ic-ask"><input type="text" maxlength="200" autocomplete="off" spellcheck="false" placeholder="Tell it what to change" aria-label="Tell it what to change"><button type="submit" aria-label="Apply">&rarr;</button></form>' +
      '<div class="ic-row">' +
      '<button type="button" data-do="undo" title="Undo (Ctrl+Z)" disabled>Undo</button>' +
      '<button type="button" data-do="redo" title="Redo (Ctrl+Shift+Z)" disabled>Redo</button>' +
      '<span class="ic-sep"></span>' +
      '<button type="button" data-view="front" title="Front view (1)">Front</button>' +
      '<button type="button" data-view="back" title="Back view (2)">Back</button>' +
      '<button type="button" data-view="side" title="Side view (3)">Side</button>' +
      '<button type="button" data-view="top" title="Top view (4)">Top</button>' +
      '<span class="ic-sep"></span>' +
      '<button type="button" data-do="isolate" title="Show one part on its own">Isolate</button>' +
      '<button type="button" data-do="explode" title="Pull the parts apart (E)">Explode</button>' +
      '<button type="button" data-do="measure" title="Show the size on the model (M)">Measure</button>' +
      '<span class="ic-sep"></span>' +
      '<button type="button" data-do="compare" title="Hold to see the last version (hold C)">Compare</button>' +
      '<button type="button" data-do="versions" title="Saved versions of this design">Versions</button>' +
      '<button type="button" data-do="full" title="Fullscreen (F)">Fullscreen</button>' +
      '<div class="ic-menu" hidden></div><div class="ic-menu ic-parts" hidden></div>' +
      '</div><div class="ic-note" aria-live="polite"></div>'
    document.body.appendChild(bar)
    note = bar.querySelector('.ic-note')

    var ask = bar.querySelector('.ic-ask')
    ask.querySelector('input').placeholder = 'Tell it what to change, for example "make the ' + ({ mug: 'handle red', bottle: 'cap orange', 'tote-bag': 'straps navy', box: 'tape green', hoodie: 'cuffs cream', tshirt: 'collar navy' }[slug] || 'brim cream') + '"'
    ask.addEventListener('submit', function (event) { event.preventDefault(); command(ask.querySelector('input').value) })
    bar.querySelector('[data-do="undo"]').addEventListener('click', function () { step(-1) })
    bar.querySelector('[data-do="redo"]').addEventListener('click', function () { step(1) })
    bar.querySelector('[data-do="full"]').addEventListener('click', fullscreen)
    Array.prototype.forEach.call(bar.querySelectorAll('[data-view]'), function (button) { button.addEventListener('click', function () { view(button.dataset.view) }) })
    var menu = bar.querySelector('.ic-menu')
    bar.querySelector('[data-do="versions"]').addEventListener('click', function () { drawVersions(); menu.hidden = !menu.hidden })
    var partsMenu = bar.querySelector('.ic-parts')
    document.addEventListener('pointerdown', function (event) { if (!bar.contains(event.target)) { menu.hidden = true; partsMenu.hidden = true } })
    // Each of these shows only where the product supports it.
    var separate = parts().length >= 2
    bar.querySelector('[data-do="isolate"]').hidden = !separate
    bar.querySelector('[data-do="explode"]').hidden = !separate
    bar.querySelector('[data-do="measure"]').hidden = !(SCALE[slug] && document.getElementById('mk-' + SCALE[slug][0]))
    bar.querySelector('[data-do="isolate"]').addEventListener('click', function () { drawParts(); partsMenu.hidden = !partsMenu.hidden; menu.hidden = true })
    bar.querySelector('[data-do="explode"]').addEventListener('click', function () { explode(!exploded) })
    bar.querySelector('[data-do="measure"]').addEventListener('click', function () { measure(!measuring) })
    // The tech pack is drawn from the whole product, so the special views switch off first.
    var pack = document.getElementById('mk-techpack')
    if (pack) pack.addEventListener('click', function () { if (isolated) isolate(''); if (exploded) explode(false) }, true)
    logoTools()
    var hold = bar.querySelector('[data-do="compare"]')
    hold.addEventListener('pointerdown', function () { compare(true) })
    ;['pointerup', 'pointerleave', 'pointercancel'].forEach(function (type) { hold.addEventListener(type, function () { compare(false) }) })

    document.addEventListener('keydown', function (event) {
      var typing = /^(INPUT|TEXTAREA|SELECT)$/.test(event.target.tagName) && !/^(checkbox|range|color)$/.test(event.target.type || '')
      var mod = event.ctrlKey || event.metaKey
      if (mod && !typing && event.key.toLowerCase() === 'z') { event.preventDefault(); step(event.shiftKey ? 1 : -1); return }
      if (mod && !typing && event.key.toLowerCase() === 'y') { event.preventDefault(); step(1); return }
      if (mod && event.key.toLowerCase() === 's') { event.preventDefault(); saveVersion(); return }
      if (typing || mod || event.altKey) return
      var key = event.key.toLowerCase()
      if (key === '/') { event.preventDefault(); ask.querySelector('input').focus() }
      else if (key === 'f') fullscreen()
      else if (key === '1') view('front')
      else if (key === '2') view('back')
      else if (key === '3') view('side')
      else if (key === '4') view('top')
      else if (key === '0') view('reset')
      else if (key === 'e' && !bar.querySelector('[data-do="explode"]').hidden) explode(!exploded)
      else if (key === 'm' && !bar.querySelector('[data-do="measure"]').hidden) measure(!measuring)
      else if (key === 'escape') { if (isolated) isolate(''); if (exploded) explode(false) }
      else if (key === 'c' && !event.repeat) compare(true)
    })
    document.addEventListener('keyup', function (event) { if (event.key.toLowerCase() === 'c') compare(false) })
  }

  function start() {
    maker = document.getElementById('maker')
    if (!maker) return
    // What each setting was before any design was applied to it.
    controls().forEach(function (control) {
      if (control.type === 'checkbox') defaults[control.id] = control.defaultChecked ? 1 : 0
      else if (control.tagName === 'SELECT') {
        var first = Array.prototype.filter.call(control.options, function (option) { return option.defaultSelected })[0] || control.options[0]
        defaults[control.id] = first ? first.value : control.value
      } else defaults[control.id] = control.defaultValue !== '' ? control.defaultValue : valueOf(control)
    })
    build()
    // A design opened from a link is shown as sent. Otherwise the last automatic save comes back.
    var saved = null
    try { saved = JSON.parse(localStorage.getItem(AUTO) || 'null') } catch (_) {}
    if (saved && Array.isArray(saved.locked)) saved.locked.forEach(function (id) { locked[id] = true })
    if (saved && Array.isArray(saved.entries) && !openedWithDesign) { if (write(saved.entries, true)) say('Your last design is back') }
    tools()
    record()
    var changed = function () {
      if (applying || comparing) return
      clearTimeout(timer)
      timer = setTimeout(function () { tools(); record(); box3 = null; if (isolated || exploded) applyParts() }, 350)
    }
    maker.addEventListener('input', changed)
    maker.addEventListener('change', changed)
  }

  // The maker is ready once its tech pack button is switched on. The short wait lets a design link apply first.
  var tries = 0
  var wait = setInterval(function () {
    var ready = document.getElementById('mk-techpack')
    tries += 1
    if (ready && !ready.disabled) { clearInterval(wait); setTimeout(start, 500) }
    else if (tries > 300) clearInterval(wait)
  }, 200)
})()
