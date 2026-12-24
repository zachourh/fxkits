// Opens a product maker with settings already applied. The crafting page sends them in the address,
// as #craft=<settings>, where the settings are a list of [control, value] pairs.
(function () {
  var match = window.location.hash.match(/(?:^#|&)craft=([^&]+)/)
  if (!match) return
  var entries
  try {
    var padded = match[1].replace(/-/g, '+').replace(/_/g, '/')
    var binary = atob(padded + '==='.slice((padded.length + 3) % 4))
    var bytes = new Uint8Array(binary.length)
    for (var i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i)
    entries = JSON.parse(new TextDecoder().decode(bytes))
  } catch (_) { return }
  if (!Array.isArray(entries)) return

  function fire(control, type) { control.dispatchEvent(new Event(type, { bubbles: true })) }

  function apply() {
    entries.forEach(function (entry) {
      if (!Array.isArray(entry) || entry.length !== 2) return
      var control = document.getElementById('mk-' + entry[0])
      if (!control) return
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
    history.replaceState(null, '', window.location.pathname + window.location.search)
  }

  // The maker is ready once its tech pack button is switched on.
  var tries = 0
  var timer = setInterval(function () {
    var ready = document.getElementById('mk-techpack')
    tries += 1
    if (ready && !ready.disabled) { clearInterval(timer); apply() }
    else if (tries > 300) clearInterval(timer)
  }, 200)
})()
