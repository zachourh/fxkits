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
      '.ic-bar{position:fixed;top:14px;left:50%;transform:translateX(-50%);z-index:40;width:min(560px,calc(100vw - 32px));font-family:Inter,system-ui,sans-serif;color:#fff}',
      '.ic-ask{display:flex;align-items:center;gap:6px;background:#141414;border:1px solid rgba(255,255,255,0.14);border-radius:12px;padding:5px 5px 5px 12px}',
      '.ic-ask:focus-within{border-color:rgba(255,255,255,0.4)}',
      '.ic-ask input{flex:1;min-width:0;background:none;border:0;outline:0;color:#ededed;font:inherit;font-size:13px}',
      '.ic-ask input::placeholder{color:#6a6a6a}',
      '.ic-ask button{width:28px;height:28px;border-radius:50%;border:0;background:#fff;color:#000;font-size:13px;cursor:pointer}',
      '.ic-ask button:disabled{opacity:0.35;cursor:default}',
      '.ic-row{display:flex;align-items:center;justify-content:center;gap:2px;margin-top:6px;position:relative}',
      '.ic-row button{height:26px;padding:0 9px;border-radius:7px;border:0;background:none;color:#9a9a9a;font:inherit;font-size:12px;font-weight:500;cursor:pointer}',
      '.ic-row button:hover:not(:disabled){color:#fff;background:rgba(255,255,255,0.08)}',
      '.ic-row button:disabled{opacity:0.3;cursor:default}',
      '.ic-sep{width:1px;height:14px;background:rgba(255,255,255,0.14);margin:0 4px}',
      '.ic-note{min-height:16px;margin-top:4px;text-align:center;font-size:12px;color:#9a9a9a}',
      '.ic-menu{position:absolute;top:30px;right:0;width:250px;background:#141414;border:1px solid rgba(255,255,255,0.14);border-radius:10px;padding:6px;box-shadow:0 20px 50px rgba(0,0,0,0.6);text-align:left}',
      '.ic-menu[hidden]{display:none}',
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
      '@media (max-width:760px){.ic-row [data-view],.ic-row .ic-sep,.ic-row [data-do="full"]{display:none}}'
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
      '<button type="button" data-do="compare" title="Hold to see the last version (hold C)">Compare</button>' +
      '<button type="button" data-do="versions" title="Saved versions of this design">Versions</button>' +
      '<button type="button" data-do="full" title="Fullscreen (F)">Fullscreen</button>' +
      '<div class="ic-menu" hidden></div>' +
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
    document.addEventListener('pointerdown', function (event) { if (!menu.hidden && !bar.contains(event.target)) menu.hidden = true })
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
      timer = setTimeout(function () { tools(); record() }, 350)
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
