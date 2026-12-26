// Cloudflare Pages Function: POST /api/craft
// Turns a short description of a product ("black corduroy cap, cream brim, gold buckle") into settings
// for one of the product makers. The answer is a list of [control, value] pairs that the maker applies.
//
// Needs a Workers AI binding named AI on the Pages project (Settings > Bindings).
// If the AI is unavailable, or the day's free allowance is used up, a simple word matcher answers instead,
// so the page keeps working.

const FIREBASE_API_KEY = 'AIzaSyBrTrB8rsNdUQOwXb-1Iflg9iyoSx29BEg'
const MODEL = '@cf/meta/llama-3.3-70b-instruct-fp8-fast'
const MAX_PROMPT = 400

const METALS = { silver: '#c9c9c9', gold: '#c9a24a', 'antique brass': '#8f7a4a', 'rose gold': '#c98f7a', gunmetal: '#4a4c50', 'matte black': '#1e1e20' }

// What the AI may set for each product. `to` lists the maker's controls a key writes to.
//   color:  a hex colour          toggle: on or off          choice: one of a list
//   text:   a short text           size:   a number in millimetres
const color = (label, to, words) => ({ kind: 'color', label, to, words })
const toggle = (label, to, words) => ({ kind: 'toggle', label, to, words })

const CAP = {
  name: 'cap',
  main: ['front', 'side', 'back', 'bill', 'button', 'eyelets'],
  keys: {
    front: color('front panels of the crown', ['front'], ['front']),
    side: color('side panels of the crown', ['side'], ['side', 'sides']),
    back: color('back panels of the crown', ['back']),
    bill: color('top of the brim', ['bill'], ['brim', 'bill', 'visor', 'peak']),
    underbrim: color('underside of the brim', ['underbrim'], ['underbrim', 'under-brim', 'undervisor', 'under brim']),
    button: color('button on top', ['button'], ['button']),
    eyelets: color('eyelets, the small vent holes', ['eyelets'], ['eyelet', 'eyelets']),
    lining: color('inside lining', ['lining'], ['lining', 'inside']),
    seamtape: color('seam tape inside', ['seamtape'], ['seam tape', 'taping']),
    sweatband: color('sweatband', ['sweatband'], ['sweatband']),
    strap: color('back strap', ['webbing', 'strap', 'leather'], ['strap']),
    stitching: color('stitching on the strap', ['stitch'], ['stitch', 'stitching']),
    closure: { kind: 'choice', label: 'back closure', to: ['closure'], options: { buckle: 'buckle', leather: 'leather', velcro: 'velcro', snap: 'snap' }, words: { buckle: ['buckle'], leather: ['leather strap', 'leather'], velcro: ['velcro'], snap: ['snap', 'snapback'] } },
    metal: { kind: 'choice', label: 'metal finish of the buckle', to: ['buckle'], options: METALS },
    rope: color('rope across the front of the brim', ['rope'], ['rope']),
    rope_on: toggle('rope across the brim, on or off', ['rope-on'], ['rope']),
    side_label: color('small woven label on the side', ['label']),
    side_label_on: toggle('side label, on or off', ['label-on'], ['side label', 'woven label']),
    label_text: { kind: 'text', label: 'text on the side label, a brand name', to: ['labeltext'], max: 16 },
  },
}

const PRODUCTS = {
  'cap-maker': CAP,
  'flat-cap': { ...CAP, name: 'flat-brim cap (snapback style)' },
  hoodie: {
    name: 'hoodie',
    main: ['body', 'sleeves', 'hood', 'cuffs', 'hem', 'pocket'],
    keys: {
      body: color('body', ['body'], ['body']),
      sleeves: color('sleeves', ['sleeves'], ['sleeve', 'sleeves', 'arms']),
      hood: color('outside of the hood', ['hood'], ['hood']),
      lining: color('lining inside the hood', ['lining'], ['hood lining', 'lining']),
      cuffs: color('rib cuffs', ['cuffs'], ['cuff', 'cuffs']),
      hem: color('rib hem at the bottom', ['hem'], ['hem', 'rib']),
      pocket: color('kangaroo pocket', ['pocket'], ['pocket']),
      pocket_on: toggle('kangaroo pocket, on or off', ['pocket-on'], ['pocket']),
      cords: color('drawcords', ['cord'], ['cord', 'cords', 'drawcord', 'drawcords', 'drawstring', 'drawstrings', 'strings']),
      cords_on: toggle('drawcords, on or off', ['cord-on'], ['cord', 'cords', 'drawcord', 'drawcords', 'drawstring', 'drawstrings']),
      metal: { kind: 'choice', label: 'metal finish of the eyelets and cord tips', to: ['metal'], options: METALS },
    },
  },
  tshirt: {
    name: 't-shirt',
    main: ['body', 'sleeves', 'collar', 'sleeve_ends', 'hem', 'pocket'],
    keys: {
      body: color('body', ['body'], ['body']),
      sleeves: color('sleeves', ['sleeves'], ['sleeve', 'sleeves']),
      collar: color('collar rib', ['collar'], ['collar', 'neck', 'neckline']),
      sleeve_ends: color('ends of the sleeves', ['sleevehem'], ['sleeve ends', 'sleeve hem', 'sleeve hems']),
      hem: color('bottom hem', ['hem'], ['hem']),
      topstitch: color('topstitching', ['stitch'], ['stitch', 'stitching', 'topstitch', 'topstitching']),
      topstitch_on: toggle('visible topstitching, on or off', ['stitch-on'], ['topstitch', 'topstitching', 'stitching']),
      pocket: color('chest pocket', ['pocket'], ['pocket']),
      pocket_on: toggle('chest pocket, on or off', ['pocket-on'], ['pocket']),
      neck_label: color('woven label at the neck', ['label'], ['neck label', 'label']),
      neck_label_on: toggle('woven neck label, on or off', ['label-on'], ['label']),
      label_text: { kind: 'text', label: 'text on the neck label, a brand name', to: ['labeltext'], max: 16 },
    },
  },
  box: {
    name: 'shipping box',
    main: ['board'],
    keys: {
      length: { kind: 'size', label: 'length in millimetres', to: ['dimL'], min: 100, max: 600 },
      width: { kind: 'size', label: 'width in millimetres', to: ['dimW'], min: 100, max: 600 },
      height: { kind: 'size', label: 'height in millimetres', to: ['dimH'], min: 60, max: 600 },
      board: color('outside colour of the cardboard. Kraft brown is #b48a5a, white is #e9e6df', ['board'], ['board', 'box', 'cardboard']),
      ink: color('colour of the printed symbols and text', ['ink'], ['ink', 'print', 'printing', 'symbols']),
      tape: color('packing tape', ['tape'], ['tape']),
      tape_on: toggle('packing tape, on or off', ['tape-on'], ['tape']),
      this_way_up: toggle('"this way up" symbol, on or off', ['up-on'], ['this way up', 'arrows']),
      fragile: toggle('"fragile" symbol, on or off', ['fragile-on'], ['fragile']),
      keep_dry: toggle('"keep dry" symbol, on or off', ['dry-on'], ['keep dry', 'umbrella']),
    },
  },
  mug: {
    name: 'ceramic mug',
    main: ['body', 'inside', 'handle'],
    keys: {
      height: { kind: 'size', label: 'height in millimetres', to: ['height'], min: 70, max: 140 },
      diameter: { kind: 'size', label: 'diameter at the rim in millimetres', to: ['diameter'], min: 60, max: 110 },
      shape: { kind: 'choice', label: 'shape of the wall', to: ['shape'], options: { straight: 'straight', tapered: 'tapered' }, words: { straight: ['straight'], tapered: ['tapered', 'conical', 'latte'] } },
      body: color('outside of the mug', ['body'], ['outside', 'exterior', 'body']),
      inside: color('inside of the mug', ['inside'], ['inside', 'interior']),
      handle: color('handle', ['handle'], ['handle']),
      handle_on: toggle('handle, on or off', ['handle-on'], ['handle']),
    },
  },
  bottle: {
    name: 'insulated water bottle',
    main: ['body'],
    keys: {
      height: { kind: 'size', label: 'height with the cap in millimetres', to: ['height'], min: 160, max: 320 },
      diameter: { kind: 'size', label: 'diameter of the body in millimetres', to: ['diameter'], min: 55, max: 95 },
      mouth: { kind: 'choice', label: 'mouth of the bottle', to: ['mouth'], options: { standard: 'standard', wide: 'wide' }, words: { standard: ['standard mouth', 'narrow mouth'], wide: ['wide mouth'] } },
      body: color('body of the bottle', ['body'], ['body']),
      cap: color('screw cap', ['cap'], ['cap', 'lid']),
      loop: color('carry loop on the cap', ['loop'], ['carry loop', 'loop']),
      loop_on: toggle('carry loop, on or off', ['loop-on'], ['carry loop', 'loop']),
      bumper: color('silicone bumper around the base', ['bumper'], ['base bumper', 'bumper', 'boot']),
      bumper_on: toggle('base bumper, on or off', ['bumper-on'], ['base bumper', 'bumper', 'boot']),
    },
  },
  'tote-bag': {
    name: 'canvas tote bag',
    main: ['body', 'straps'],
    keys: {
      width: { kind: 'size', label: 'width in millimetres', to: ['width'], min: 280, max: 520 },
      height: { kind: 'size', label: 'height in millimetres', to: ['height'], min: 300, max: 520 },
      gusset: { kind: 'size', label: 'gusset, the depth of the bag, in millimetres', to: ['gusset'], min: 40, max: 180 },
      strap_length: { kind: 'size', label: 'length of each strap in millimetres', to: ['handle'], min: 350, max: 800 },
      body: color('body of the bag', ['body'], ['body', 'canvas']),
      straps: color('shoulder straps', ['handles'], ['strap', 'straps', 'handles']),
      base: color('contrast base, the lower quarter of the bag', ['base'], ['contrast base', 'base', 'bottom']),
      base_on: toggle('contrast base, on or off', ['base-on'], ['contrast base', 'base', 'bottom']),
      inside: color('inside of the bag', ['inside'], ['inside', 'lining']),
    },
  },
}

function reply(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
  })
}

// Asks Firebase who the sign-in token belongs to. Only verified accounts may use the AI.
async function verified(idToken, env) {
  const key = String(env.FIREBASE_API_KEY ?? FIREBASE_API_KEY)
  try {
    const res = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${key}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ idToken }),
      signal: AbortSignal.timeout(12000),
    })
    if (!res.ok) return false
    const user = ((await res.json()).users ?? [])[0]
    return Boolean(user && user.email && user.emailVerified === true)
  } catch (_) {
    return false
  }
}

function schemaFor(product) {
  const properties = {}
  for (const [key, spec] of Object.entries(product.keys)) {
    if (spec.kind === 'color') properties[key] = { type: 'string', description: `${spec.label}, as a hex colour like #1a1a1a` }
    else if (spec.kind === 'toggle') properties[key] = { type: 'boolean', description: spec.label }
    else if (spec.kind === 'choice') properties[key] = { type: 'string', enum: Object.keys(spec.options), description: spec.label }
    else if (spec.kind === 'text') properties[key] = { type: 'string', description: spec.label }
    else if (spec.kind === 'size') properties[key] = { type: 'number', description: `${spec.label}, from ${spec.min} to ${spec.max}` }
  }
  return { type: 'object', properties }
}

function instructions(product) {
  const lines = Object.entries(product.keys).map(([key, spec]) => {
    if (spec.kind === 'choice') return `- ${key}: ${spec.label}. One of: ${Object.keys(spec.options).join(', ')}`
    if (spec.kind === 'size') return `- ${key}: ${spec.label}, a number from ${spec.min} to ${spec.max}`
    if (spec.kind === 'toggle') return `- ${key}: ${spec.label}, true or false`
    if (spec.kind === 'text') return `- ${key}: ${spec.label}, at most ${spec.max} characters`
    return `- ${key}: ${spec.label}, a hex colour`
  })
  return [
    `You set up a 3D ${product.name} from a customer's description. Answer with one JSON object and nothing else.`,
    'These are the only settings you may use:',
    ...lines,
    'Rules:',
    '- Colours are hex codes like #1a1a1a. Pick a realistic shade for the colour or material named, for example cream is #efe6d0, navy is #1f2a44, olive is #5b6236.',
    `- When the description gives one overall colour, use it for every main part: ${product.main.join(', ')}.`,
    '- When a part gets its own colour, that part uses its own colour.',
    '- Give a part that is described a colour, and set its on/off setting to true. Set it to false only when the description says to leave it out.',
    '- Leave out every setting the description says nothing about.',
    '- Sizes given in centimetres or inches must be converted to millimetres.',
  ].join('\n')
}

// Keeps only settings the maker has, in the form it accepts.
function clean(product, raw) {
  const entries = []
  if (!raw || typeof raw !== 'object') return entries
  for (const [key, spec] of Object.entries(product.keys)) {
    let value = raw[key]
    if (value === undefined || value === null || value === '') continue
    if (spec.kind === 'color') {
      value = String(value).trim().toLowerCase()
      if (/^#[0-9a-f]{3}$/.test(value)) value = '#' + value.slice(1).replace(/./g, c => c + c)
      if (!/^#[0-9a-f]{6}$/.test(value)) continue
    } else if (spec.kind === 'toggle') {
      if (typeof value !== 'boolean') { if (value === 'true') value = true; else if (value === 'false') value = false; else continue }
      value = value ? 1 : 0
    } else if (spec.kind === 'choice') {
      value = spec.options[String(value).trim().toLowerCase()]
      if (!value) continue
    } else if (spec.kind === 'text') {
      value = String(value).replace(/[^\p{L}\p{N} .&'-]/gu, '').trim().slice(0, spec.max)
      if (!value) continue
    } else if (spec.kind === 'size') {
      value = Math.round(Number(value))
      if (!Number.isFinite(value)) continue
      value = Math.min(spec.max, Math.max(spec.min, value))
    }
    for (const id of spec.to) entries.push([id, value])
  }
  return entries
}

async function askAI(env, product, prompt) {
  if (!env.AI) return null
  try {
    const out = await env.AI.run(MODEL, {
      messages: [
        { role: 'system', content: instructions(product) },
        { role: 'user', content: prompt },
      ],
      response_format: { type: 'json_schema', json_schema: schemaFor(product) },
      max_tokens: 500,
      temperature: 0.2,
    })
    let answer = out && out.response
    if (typeof answer === 'string') {
      const start = answer.indexOf('{'), end = answer.lastIndexOf('}')
      if (start < 0 || end <= start) return null
      answer = JSON.parse(answer.slice(start, end + 1))
    }
    return answer && typeof answer === 'object' ? answer : null
  } catch (_) {
    return null
  }
}

// ---- The word matcher, used when the AI cannot answer ----

const COLOURS = {
  black: '#16161a', white: '#f4f3ef', 'off-white': '#ece8dd', 'off white': '#ece8dd', cream: '#efe6d0', ivory: '#f1ead6', beige: '#d8c7a6', sand: '#d2bd97',
  tan: '#c19a6b', khaki: '#b3a37a', brown: '#6b4a32', chocolate: '#4a3022', camel: '#b98a55', kraft: '#b48a5a',
  grey: '#8d8f93', gray: '#8d8f93', charcoal: '#3a3c40', silver: '#c9c9c9', red: '#c8312b', burgundy: '#6e1f2a', maroon: '#6b1f25', wine: '#6a1f2e',
  pink: '#f0a3b8', orange: '#f08a24', rust: '#a8502a', yellow: '#f2c230', mustard: '#c99a2e', gold: '#c9a24a',
  green: '#2f7d4f', olive: '#5b6236', forest: '#254d36', sage: '#9aa88a', mint: '#a9dcc3', teal: '#1f6f6b',
  blue: '#2f5fbf', navy: '#1f2a44', 'sky blue': '#8fc1e8', 'light blue': '#a9cdee', royal: '#2443a8', denim: '#4a6a8f',
  purple: '#6b3fa0', lavender: '#b9a7e0', lilac: '#c4b0e6',
}
const has = (text, word) => new RegExp(`(^|[^a-z])${word.replace(/[-\s]/g, '[-\\s]?')}([^a-z]|$)`).test(text)

function matchWords(product, prompt) {
  const raw = {}
  const names = Object.keys(COLOURS).sort((a, b) => b.length - a.length)
  const reads = prompt.match(/\b(?:reads|says|saying|text)\s+["']?([A-Za-z0-9][A-Za-z0-9 &'-]{0,15}?)["']?(?=[.,;]|$)/)
  if (reads && product.keys.label_text) {
    raw.label_text = reads[1]
    prompt = prompt.replace(reads[0], ' ')
    for (const key of ['side_label_on', 'neck_label_on']) if (product.keys[key]) raw[key] = true
  }
  const clauses = prompt.toLowerCase().split(/,|;|\.|\band\b|\bwith\b|\bon\b/).map(part => part.trim()).filter(Boolean)
  clauses.forEach((clause, index) => {
    const none = /\b(no|without|remove)\b/.test(clause)
    const colourName = names.find(name => has(clause, name))
    const hex = colourName ? COLOURS[colourName] : null
    let named = false
    // Every part word found in this clause. A word that sits inside a longer match
    // ("brim" in "under-brim", "hood" in "hood lining") does not count.
    const found = []
    for (const [key, spec] of Object.entries(product.keys)) {
      if (!Array.isArray(spec.words)) continue
      for (const word of spec.words) {
        const at = clause.search(new RegExp(`(^|[^a-z])${word.replace(/[-\s]/g, '[-\\s]?')}([^a-z]|$)`))
        if (at >= 0) found.push({ key, kind: spec.kind, from: at, to: at + word.length + 1 })
      }
    }
    const kept = found.filter(a => !found.some(b => b !== a && b.kind === a.kind && b.key !== a.key && (b.to - b.from) > (a.to - a.from) && a.from >= b.from - 1 && a.to <= b.to + 1))
    const keys = new Set(kept.map(match => match.key))
    for (const [key, spec] of Object.entries(product.keys)) {
      if (spec.kind === 'choice' && spec.words) {
        for (const [option, words] of Object.entries(spec.words)) if (words.some(word => has(clause, word))) raw[key] = option
      }
      if (spec.kind === 'choice' && spec.options === METALS) {
        const metal = Object.keys(METALS).find(name => has(clause, name))
        if (metal && /buckle|eyelet|tips|metal|hardware/.test(clause)) { raw[key] = metal; named = true }
      }
      if (!keys.has(key)) continue
      if (spec.kind === 'color' && hex && !none) { raw[key] = hex; named = true }
      if (spec.kind === 'toggle') { raw[key] = !none; named = true }
    }
    if (hex && !named && index === 0) for (const key of product.main) if (!(key in raw)) raw[key] = hex
  })
  const sizes = prompt.toLowerCase().match(/(\d+(?:\.\d+)?)\s*(?:x|×|by)\s*(\d+(?:\.\d+)?)\s*(?:x|×|by)\s*(\d+(?:\.\d+)?)\s*(mm|cm|in|inch|inches|")?/)
  if (sizes && product.keys.height) {
    const scale = sizes[4] === 'cm' ? 10 : sizes[4] && sizes[4] !== 'mm' ? 25.4 : 1
    raw.length = sizes[1] * scale; raw.width = sizes[2] * scale; raw.height = sizes[3] * scale
  }
  // Single sizes written out in words: "95 mm tall", "8 cm wide", "a 100 mm gusset", "600 mm straps".
  const text = prompt.toLowerCase()
  const sized = words => {
    const found = text.match(new RegExp(`(\\d+(?:\\.\\d+)?)\\s*(mm|cm|in|inch|inches)?\\s*(?:${words})([^a-z]|$)`))
    if (!found) return null
    return found[1] * (found[2] === 'cm' ? 10 : found[2] && found[2] !== 'mm' ? 25.4 : 1)
  }
  const single = { height: 'tall|high', diameter: 'wide|across|diameter|in diameter', width: 'wide', length: 'long', gusset: 'gusset|deep', strap_length: 'straps?|handles?' }
  for (const [key, words] of Object.entries(single)) {
    if (!product.keys[key] || key in raw) continue
    if (key === 'width' && product.keys.diameter) continue
    const value = sized(words)
    if (value) raw[key] = value
  }
  return raw
}

export async function onRequestPost({ request, env }) {
  let body = null
  try { body = await request.json() } catch (_) { body = null }
  if (!body || typeof body !== 'object') return reply({ ok: false, error: 'bad_request' }, 400)

  const product = PRODUCTS[String(body.product ?? '')]
  const prompt = String(body.prompt ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_PROMPT)
  const idToken = String(body.idToken ?? '')
  if (!product || !prompt) return reply({ ok: false, error: 'bad_request' }, 400)
  if (!idToken || idToken.length > 4096 || !(await verified(idToken, env))) return reply({ ok: false, error: 'sign_in' }, 401)

  let source = 'ai'
  let settings = clean(product, await askAI(env, product, prompt))
  if (!settings.length) { source = 'words'; settings = clean(product, matchWords(product, prompt)) }
  // Features switched on or filled in on the page are fixed. They win over what the text says.
  const fixed = clean(product, body.features && typeof body.features === 'object' ? body.features : null)
  if (fixed.length) {
    const ids = new Set(fixed.map(entry => entry[0]))
    settings = settings.filter(entry => !ids.has(entry[0])).concat(fixed)
  }
  // Colours taken from a reference image or a logo fill every part the description left without a colour.
  // The first colour goes to the main parts, the others take turns on the rest.
  const palette = (Array.isArray(body.palette) ? body.palette : []).map(hex => String(hex).toLowerCase()).filter(hex => /^#[0-9a-f]{6}$/.test(hex)).slice(0, 4)
  if (palette.length) {
    const ids = new Set(settings.map(entry => entry[0]))
    let turn = 0
    for (const [key, spec] of Object.entries(product.keys)) {
      if (spec.kind !== 'color' || spec.to.some(id => ids.has(id))) continue
      let hex = palette[0]
      if (!product.main.includes(key)) {
        if (palette.length < 2) continue
        hex = palette[1 + (turn++ % (palette.length - 1))]
      }
      for (const id of spec.to) settings.push([id, hex])
    }
  }
  return reply({ ok: true, source, settings })
}

export function onRequest() {
  return reply({ ok: false }, 405)
}
