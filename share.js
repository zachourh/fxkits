(function () {
  const HASH_KEY = 's'
  const PANEL_SELECTORS = [
    '[data-fxkits-panel]',
    '#panel',
    '.panel',
    '.control-panel',
    '.controls-panel',
    '.settings-panel',
    '.controls',
    '.sidebar-right',
    '.sidebar',
    '.toolbar'
  ]

  let panel = null
  let controls = []
  let defaults = new Map()
  let restoredFromHash = false
  let updateTimer = 0
  let note = null

  // Saved designs. Nothing is kept until the person presses "Save design". That stores the tool's settings and
  // the file loaded into it, on this browser, so a refresh or a later visit lands on the saved design.
  // Settings go in localStorage, files in IndexedDB.
  const PAGE_KEY = window.location.pathname.replace(/index\.html$/, '')
  const STATE_KEY = 'fxkits_state:' + PAGE_KEY
  const FILE_DB = 'fxkits_saved'
  const FILE_STORE = 'files'
  const MAX_FILE_BYTES = 120 * 1024 * 1024
  let restoringFiles = false
  // The file currently loaded into each upload field: an array of files, or null once it has been removed.
  const currentFiles = new Map()

  function saveLocal() {
    try {
      const entries = buildEntries()
      if (entries.length) localStorage.setItem(STATE_KEY, JSON.stringify(entries))
      else localStorage.removeItem(STATE_KEY)
    } catch (_) {}
  }

  function readLocal() {
    try {
      const saved = JSON.parse(localStorage.getItem(STATE_KEY) || 'null')
      return Array.isArray(saved) ? saved : null
    } catch (_) {
      return null
    }
  }

  function openFiles() {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open(FILE_DB, 1)
      request.onupgradeneeded = () => request.result.createObjectStore(FILE_STORE)
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
  }

  async function fileStore(mode, run) {
    const db = await openFiles()
    try {
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(FILE_STORE, mode)
        const request = run(tx.objectStore(FILE_STORE))
        tx.oncomplete = () => resolve(request ? request.result : undefined)
        tx.onerror = () => reject(tx.error)
        tx.onabort = () => reject(tx.error)
      })
    } finally {
      db.close()
    }
  }

  function fileInputs() {
    return Array.from(document.querySelectorAll('input[type="file"]'))
  }

  function fileKey(input) {
    return PAGE_KEY + '|' + (input.id || input.name || fileInputs().indexOf(input))
  }

  async function saveFiles(input, files) {
    const list = Array.from(files).filter(file => file.size <= MAX_FILE_BYTES)
    if (!list.length) return
    try {
      await fileStore('readwrite', store => store.put(
        list.map(file => ({ blob: file, name: file.name, type: file.type, lastModified: file.lastModified })),
        fileKey(input)
      ))
    } catch (_) {}
  }

  async function clearSavedFiles() {
    try {
      const keys = fileInputs().map(fileKey)
      await fileStore('readwrite', store => { keys.forEach(key => store.delete(key)); return null })
    } catch (_) {}
  }

  // Hands each saved file back to its upload field, exactly as if the person had picked it again.
  async function restoreFiles() {
    let restored = 0
    for (const input of fileInputs()) {
      try {
        const saved = await fileStore('readonly', store => store.get(fileKey(input)))
        if (!Array.isArray(saved) || !saved.length) continue
        const transfer = new DataTransfer()
        saved.forEach(item => transfer.items.add(new File([item.blob], item.name, { type: item.type, lastModified: item.lastModified })))
        restoringFiles = true
        input.files = transfer.files
        input.dispatchEvent(new Event('change', { bubbles: true }))
        restoringFiles = false
        currentFiles.set(input, Array.from(transfer.files))
        restored += 1
      } catch (_) {
        restoringFiles = false
      }
    }
    return restored
  }

  // Keeps track of what is loaded, without saving it.
  function watchFiles() {
    // picked through the upload field
    document.addEventListener('change', event => {
      const input = event.target
      if (restoringFiles || !input || input.type !== 'file' || !input.files || !input.files.length) return
      currentFiles.set(input, Array.from(input.files))
    }, true)
    // dropped onto the page
    document.addEventListener('drop', event => {
      const files = event.dataTransfer && event.dataTransfer.files
      const input = fileInputs()[0]
      if (files && files.length && input) currentFiles.set(input, Array.from(files))
    }, true)
    // a tool's own "remove design" button
    document.addEventListener('click', event => {
      const button = event.target.closest('button, [role="button"]')
      if (!button || button.classList.contains('fxkits-copy-link')) return
      const label = (button.id + ' ' + (button.getAttribute('aria-label') || '') + ' ' + (button.title || '')).toLowerCase()
      if (/clear|remove/.test(label)) fileInputs().forEach(input => currentFiles.set(input, null))
    }, true)
  }

  async function saveDesign(button) {
    const original = button.textContent
    button.disabled = true
    saveLocal()
    let skipped = false
    for (const input of fileInputs()) {
      if (!currentFiles.has(input)) continue          // nothing loaded or removed since the last save
      const files = currentFiles.get(input)
      try {
        if (!files) await fileStore('readwrite', store => store.delete(fileKey(input)))
        else if (files.some(file => file.size > MAX_FILE_BYTES)) skipped = true
        else await saveFiles(input, files)
      } catch (_) {}
    }
    button.disabled = false
    button.textContent = skipped ? 'Saved, file too large' : 'Saved'
    window.setTimeout(() => { button.textContent = original }, skipped ? 2600 : 1400)
  }

  async function resetTool() {
    try { localStorage.removeItem(STATE_KEY) } catch (_) {}
    await clearSavedFiles()
    window.location.href = window.location.pathname
  }

  function findPanel() {
    for (const selector of PANEL_SELECTORS) {
      const element = document.querySelector(selector)
      if (element) return element
    }
    return null
  }

  function getControls() {
    if (!panel) return []
    return Array.from(panel.querySelectorAll('input[id], select[id], textarea[id]'))
      .filter(control => control.type !== 'file' && control.id)
  }

  function getControlValue(control) {
    if (control.type === 'checkbox' || control.type === 'radio') {
      return control.checked ? 1 : 0
    }
    return control.value
  }

  function setControlValue(control, value) {
    if (control.type === 'checkbox' || control.type === 'radio') {
      control.checked = value === 1 || value === true || value === '1'
      return true
    }

    if (control.tagName === 'SELECT') {
      const next = String(value)
      const exists = Array.from(control.options).some(option => option.value === next)
      if (!exists) return false
      control.value = next
      return true
    }

    if (control.type === 'range' || control.type === 'number') {
      const next = Number(value)
      if (!Number.isFinite(next)) return false
      const min = control.min === '' ? -Infinity : Number(control.min)
      const max = control.max === '' ? Infinity : Number(control.max)
      if (next < min || next > max) return false
      control.value = String(value)
      return true
    }

    if (control.type === 'color') {
      const next = String(value)
      if (!/^#[0-9a-f]{6}$/i.test(next)) return false
      control.value = next
      return true
    }

    control.value = String(value)
    return true
  }

  function dispatchControlEvents(control) {
    control.dispatchEvent(new Event('input', { bubbles: true }))
    control.dispatchEvent(new Event('change', { bubbles: true }))
  }

  function encodeState(entries) {
    const json = JSON.stringify(entries)
    const bytes = new TextEncoder().encode(json)
    let binary = ''
    bytes.forEach(byte => { binary += String.fromCharCode(byte) })
    return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '')
  }

  function decodeState(value) {
    const padded = value.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((value.length + 3) % 4)
    const binary = atob(padded)
    const bytes = new Uint8Array(binary.length)
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i)
    return JSON.parse(new TextDecoder().decode(bytes))
  }

  function readHash() {
    const raw = window.location.hash.replace(/^#/, '')
    if (!raw) return null

    const params = new URLSearchParams(raw)
    const value = params.get(HASH_KEY)
    if (!value) return null

    try {
      const decoded = decodeState(value)
      return Array.isArray(decoded) ? decoded : null
    } catch (_) {
      return null
    }
  }

  function buildEntries() {
    const entries = []
    controls.forEach(control => {
      const value = getControlValue(control)
      if (String(value) === String(defaults.get(control.id))) return
      entries.push([control.id, value])
    })
    return entries
  }

  function settingsLink() {
    const entries = buildEntries()
    const url = new URL(window.location.href)
    url.hash = entries.length ? `${HASH_KEY}=${encodeState(entries)}` : ''
    return url.href
  }

  function scheduleHashUpdate() {
    // Changes are not kept on their own. "Save design" stores them, "Copy settings link" puts them in a link.
  }

  function restoreHash() {
    const entries = readHash() || readLocal()
    if (!entries) return

    const byId = new Map(controls.map(control => [control.id, control]))
    entries.forEach(entry => {
      if (!Array.isArray(entry) || entry.length !== 2) return
      const control = byId.get(entry[0])
      if (!control) return
      if (!setControlValue(control, entry[1])) return
      dispatchControlEvents(control)
      restoredFromHash = true
    })
  }

  function needsUploadNotice() {
    if (!restoredFromHash || !panel) return false
    if (panel.querySelector('#char-input, [data-share-works-without-upload]')) return false
    const fileInputs = Array.from(document.querySelectorAll('input[type="file"]'))
    return fileInputs.length > 0 && fileInputs.every(input => !input.files || input.files.length === 0)
  }

  function addNotice() {
    if (!needsUploadNotice()) return
    note = document.createElement('p')
    note.className = 'fxkits-share-note'
    note.textContent = 'Settings loaded. Upload an image to see them on your asset.'

    const footer = panel.querySelector('.panel-footer, .footer, [class*="footer"]')
    if (footer && footer.parentNode === panel) {
      panel.insertBefore(note, footer)
    } else {
      panel.appendChild(note)
    }
  }

  function addStyles() {
    const style = document.createElement('style')
    style.textContent = `
      .fxkits-copy-link {
        white-space: nowrap;
        cursor: pointer;
      }
      button.fxkits-copy-link:not([class*="btn"]):not([class*="export"]):not([class*="option"]) {
        border: 1px solid rgba(255,255,255,0.16);
        border-radius: 8px;
        background: rgba(255,255,255,0.08);
        color: rgba(255,255,255,0.86);
        font: inherit;
        font-size: 12px;
        padding: 8px 13px;
      }
      button.fxkits-copy-link:not([class*="btn"]):not([class*="export"]):not([class*="option"]):hover {
        background: rgba(255,255,255,0.14);
        color: #fff;
      }
      .fxkits-share-note {
        margin: 8px 0 0;
        color: rgba(255,255,255,0.52);
        font-size: 11px;
        line-height: 1.35;
      }
    `
    document.head.appendChild(style)
  }

  // The link carries the settings only. A loaded file is far too large for a web address, so say so.
  let copyNote = null
  let copyNoteTimer = 0
  function showCopyNote(button) {
    const inputs = Array.from(document.querySelectorAll('input[type="file"]'))
    const imagesOnly = inputs.length > 0 && inputs.every(input => /image/.test(input.accept || '') && !/video|font|\.ttf|\.otf|\.woff/.test(input.accept || ''))
    const text = !inputs.length
      ? 'This link shares your settings.'
      : 'This link shares your settings. ' + (imagesOnly ? 'The image stays on your device.' : 'Your file stays on your device.')
    if (!copyNote) {
      copyNote = document.createElement('p')
      copyNote.className = 'fxkits-share-note'
      copyNote.setAttribute('aria-live', 'polite')
    }
    copyNote.textContent = text
    const last = button.parentNode.querySelector('.fxkits-copy-link:last-of-type') || button
    last.parentNode.insertBefore(copyNote, last.nextSibling)
    window.clearTimeout(copyNoteTimer)
    copyNoteTimer = window.setTimeout(() => { if (copyNote) copyNote.remove() }, 7000)
  }

  async function copyLink(button) {
    showCopyNote(button)   // shown straight away, so it never waits on the clipboard
    const original = button.textContent
    const url = settingsLink()

    try {
      await navigator.clipboard.writeText(url)
    } catch (_) {
      const textarea = document.createElement('textarea')
      textarea.value = url
      textarea.setAttribute('readonly', '')
      textarea.style.position = 'fixed'
      textarea.style.opacity = '0'
      document.body.appendChild(textarea)
      textarea.select()
      document.execCommand('copy')
      document.body.removeChild(textarea)
    }

    button.textContent = 'Copied'
    window.setTimeout(() => {
      button.textContent = original
    }, 1200)
  }

  function addCopyButton() {
    const button = document.createElement('button')
    const exportButton = panel.querySelector('[data-fxkits-export], [id*="export" i], [class*="export" i]')
    button.type = 'button'
    button.textContent = 'Copy settings link'
    button.className = exportButton && exportButton.className ? exportButton.className : 'fxkits-copy-link'
    button.classList.add('fxkits-copy-link')
    button.addEventListener('click', () => copyLink(button))

    const save = document.createElement('button')
    save.type = 'button'
    save.textContent = 'Save design'
    save.title = 'Keep these settings and this file for your next visit'
    save.className = button.className
    save.addEventListener('click', () => saveDesign(save))

    const reset = document.createElement('button')
    reset.type = 'button'
    reset.textContent = 'Reset tool'
    reset.title = 'Clear the saved settings and file for this tool'
    reset.className = button.className
    reset.addEventListener('click', resetTool)

    const footer = panel.querySelector('.panel-footer, .footer, [class*="footer"]')
    if (footer && footer.parentNode === panel) {
      const exportInFooter = footer.querySelector('[data-fxkits-export], [id*="export" i], [class*="export" i]')
      footer.insertBefore(save, exportInFooter || null)
      footer.insertBefore(button, exportInFooter || null)
      footer.insertBefore(reset, exportInFooter || null)
      return
    }

    panel.appendChild(save)
    panel.appendChild(button)
    panel.appendChild(reset)
  }

  function init() {
    panel = findPanel()
    if (!panel) return

    controls = getControls()
    if (!controls.length) return

    controls.forEach(control => {
      defaults.set(control.id, getControlValue(control))
      control.addEventListener('input', scheduleHashUpdate)
      control.addEventListener('change', scheduleHashUpdate)
    })

    addStyles()
    restoreHash()
    addCopyButton()
    watchFiles()
    // The "upload an image" reminder only makes sense when no saved file came back.
    restoreFiles().then(count => { if (!count) addNotice() }, () => addNotice())
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init)
  } else {
    init()
  }
})()
