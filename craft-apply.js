// Runs on every product maker.
// 1. Opens the maker with settings already applied. The crafting page sends them in the address,
//    as #craft=<settings>, where the settings are a list of [control, value] pairs. With &logo=1 the logo
//    attached on the crafting page is placed on the product too.
// 2. Adds a "Copy design link" button. The link holds every setting, so a design can be opened again,
//    shared, or used as the start of a new one.
(function () {
  var LOGO = 'ic_craft_logo', DESIGNS = 'ic_designs'
  var match = window.location.hash.match(/(?:^#|&)craft=([^&]+)/)
  var wantsLogo = /(?:^#|&)logo=1(?:&|$)/.test(window.location.hash)
  var entries = []
  if (match) {
    try {
      var padded = match[1].replace(/-/g, '+').replace(/_/g, '/')
      var binary = atob(padded + '==='.slice((padded.length + 3) % 4))
      var bytes = new Uint8Array(binary.length)
      for (var i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i)
      entries = JSON.parse(new TextDecoder().decode(bytes))
    } catch (_) { entries = [] }
    if (!Array.isArray(entries)) entries = []
  }

  function fire(control, type) { control.dispatchEvent(new Event(type, { bubbles: true })) }

  function apply() {
    entries.forEach(function (entry) {
      if (!Array.isArray(entry) || entry.length !== 2) return
      var control = document.getElementById('mk-' + entry[0])
      if (!control || control.type === 'file' || control.tagName === 'BUTTON') return
      if (control.type === 'checkbox') {
        var on = entry[1] === 1 || entry[1] === true
        if (control.checked === on) return
        control.checked = on
      } else if (control.tagName === 'SELECT') {
        var value = String(entry[1])
        if (!Array.prototype.some.call(control.options, function (option) { return option.value === value })) return
        control.value = value
      } else {
        control.value = String(entry[1])
      }
      fire(control, 'input')
      fire(control, 'change')
    })
    if (wantsLogo) placeLogo()
    if (match || wantsLogo) history.replaceState(null, '', window.location.pathname + window.location.search)
  }

  // Hands the stored logo to the maker's own upload control, as if the person had chosen the file.
  function placeLogo() {
    var stored = ''
    try { stored = localStorage.getItem(LOGO) || '' } catch (_) {}
    var input = document.getElementById('mk-logo-file') || document.getElementById('wrapFile')
    if (!input || stored.indexOf('data:image/') !== 0) return
    try {
      var parts = stored.split(','), binary = atob(parts[1]), bytes = new Uint8Array(binary.length)
      for (var i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i)
      var type = (parts[0].match(/data:([^;]+)/) || [])[1] || 'image/png'
      var files = new DataTransfer()
      files.items.add(new File([bytes], 'logo.' + (type.split('/')[1] || 'png'), { type: type }))
      input.files = files.files
      fire(input, 'change')
    } catch (_) {}
  }

  // Every setting on the maker, in the order the controls appear.
  function read() {
    var out = []
    document.querySelectorAll('#maker [id^="mk-"]').forEach(function (control) {
      var id = control.id.slice(3)
      if (control.tagName === 'SELECT') out.push([id, control.value])
      else if (control.tagName !== 'INPUT') return
      else if (control.type === 'checkbox') out.push([id, control.checked ? 1 : 0])
      else if (control.type === 'color' || control.type === 'text') out.push([id, control.value])
      else if (control.type === 'range' || control.type === 'number') out.push([id, Number(control.value)])
    })
    return out
  }
  function encode(list) {
    var bytes = new TextEncoder().encode(JSON.stringify(list)), binary = ''
    bytes.forEach(function (byte) { binary += String.fromCharCode(byte) })
    return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '')
  }
  function addCopy(pack) {
    if (document.getElementById('ic-copy')) return
    var button = document.createElement('button')
    button.type = 'button'
    button.id = 'ic-copy'
    button.textContent = 'Copy design link'
    button.title = 'A link that opens this design again, to share it or to start a new one from it'
    button.style.cssText = 'width:100%;margin-top:8px;height:38px;border-radius:8px;border:1px solid rgba(255,255,255,0.22);background:none;color:#fff;font:inherit;font-size:13px;font-weight:500;cursor:pointer'
    button.addEventListener('click', function () {
      var link = window.location.pathname + '#craft=' + encode(read())
      var style = document.getElementById('mk-style')
      var name = (style && style.value.trim()) || document.title.split(':')[0]
      try {
        var list = JSON.parse(localStorage.getItem(DESIGNS) || '[]')
        if (!Array.isArray(list)) list = []
        list = list.filter(function (item) { return item && item.link !== link && !(item.name === name && item.path === window.location.pathname) })
        list.unshift({ name: name, path: window.location.pathname, link: link, at: Date.now() })
        localStorage.setItem(DESIGNS, JSON.stringify(list.slice(0, 12)))
      } catch (_) {}
      var full = window.location.origin + link
      var done = function () { button.textContent = 'Link copied'; setTimeout(function () { button.textContent = 'Copy design link' }, 1800) }
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(full).then(done, function () { window.prompt('Copy this link', full) })
      else window.prompt('Copy this link', full)
      if (window.gtag) gtag('event', 'design_link_copy', { page: window.location.pathname })
    })
    pack.insertAdjacentElement('afterend', button)
    // The older "Copy settings link" only holds the lighting, so the design link replaces it here.
    var hide = function () { document.querySelectorAll('.fxkits-copy-link').forEach(function (other) { if (other.textContent === 'Copy settings link') other.style.display = 'none' }) }
    hide(); setTimeout(hide, 2000)
  }

  // The maker is ready once its tech pack button is switched on.
  var tries = 0
  var timer = setInterval(function () {
    var ready = document.getElementById('mk-techpack')
    tries += 1
    if (ready && !ready.disabled) { clearInterval(timer); apply(); addCopy(ready) }
    else if (tries > 300) clearInterval(timer)
  }, 200)
})()
