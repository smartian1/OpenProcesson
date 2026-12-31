import { changeLanguage, t } from './locale.js'
import { initLibrary } from './library.js'
import { port, nearest, route, routeGraph, width, height, graphBounds, labelLines, iconLabelBox, shapeScale } from './routing.js'
import { edgePaint, itemPaint, outline, sides, mermaidFlow, valid, shapes, layout, fontSizes, lineWeights } from './graph.js'

const $ = (selector) => document.querySelector(selector)
const board = $('#board')
const icons = {
  settings: 'M3 6H13M17 6H21M3 18H7M11 18H21M13 4H17V8H13ZM7 16H11V20H7Z',
  image: 'M3 4H21V20H3Z M3 17L9 11L14 16L17 13L21 17 M15 8h2v2h-2z',
  blocks: 'M3 3H10V10H3Z M14 3H21V10H14Z M3 14H10V21H3Z M14 14H21V21H14Z',
  grid: 'M3 3H21V21H3Z M9 3V21 M15 3V21 M3 9H21 M3 15H21',
  layers: 'M2 8L12 3L22 8L12 13Z M2 12L12 17L22 12 M2 16L12 21L22 16',
  bucket: 'M5 2L14 11 M10 5L2 13L10 21L19 12Z M4 13H18 M21 16Q17 22 21 22Q24 22 21 16Z',
  pen: 'M3 20L5 15L17 3L21 7L9 19Z M14 6L18 10',
  dash: 'M2 8H22M2 16H6M10 16H14M18 16H22',
  jump: 'M2 13H8A4 4 0 0 1 16 13H22 M12 3V6 M12 13V21',
  full: 'M2 8V2H8 M16 2H22V8 M22 16V22H16 M8 22H2V16',
  panel: 'M3 4H21V20H3Z M9 4V20',
  undo: 'M9 5L3 11L9 17 M3 11H15Q21 11 21 19',
  redo: 'M15 5L21 11L15 17 M21 11H9Q3 11 3 19',
  cursor: 'M4 3L20 12L13 14L10 21Z',
  hand: 'M8 12V5Q10 2 11 5V11V3Q13 1 14 3V11V5Q16 3 17 5V12V8Q20 6 20 9V15Q19 23 10 21L3 13Q2 10 5 11L8 14Z',
  link: 'M3 6H14V18H21 M18 15L21 18L18 21 M3 4V8',
  text: 'M5 7V4H19V7 M12 4V20 M8 20H16',
  copy: 'M9 9H21V21H9Z M5 15H3V3H15V5',
  trash: 'M3 6H21M9 6V3H15V6 M6 6L7 21H17L18 6 M10 10V17 M14 10V17',
  layout: 'M8 2H16V8H8Z M2 16H10V22H2Z M14 16H22V22H14Z M12 8V12 M6 16V12H18V16',
  fit: 'M3 9V3H9 M15 3H21V9 M21 15V21H15 M9 21H3V15',
  spark: 'M10 4Q11 12 19 13Q11 14 10 22Q9 14 1 13Q9 12 10 4Z M19 1V7 M16 4H22',
}
function icon(name) {
  return `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" stroke-linecap="round"><path d="${icons[name]}"/></svg>`
}
document
  .querySelectorAll('[data-icon]')
  .forEach((el) => el.insertAdjacentHTML('afterbegin', icon(el.dataset.icon)))

const escapeText = (s) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
const isDemo = document.querySelector('meta[name="editor-mode"]')?.content === 'demo'
const demoStorageKey = 'openprocesson:demo:v1'
let doc = { title: t('Untitled flowchart'), nodes: [], edges: [] }
let version = 0
const docId = isDemo ? '' : location.pathname.split('/').pop()
const docPath = docId ? '/api/docs/' + docId : '/document'
let parentFolder = null,
  delay,
  snapshot = false
let mode = 'select'
let selection = new Set()
let grid = true,
  jump = true,
  clipboard = null,
  style = null,
  defaults = {}
const picked = () => doc.nodes.filter((n) => selection.has(n.id))
const current = () => (edge === null ? picked() : [doc.edges[edge]].filter(Boolean))
const canEdit = () => current().length > 0 && !current().some((n) => n.locked)
const choose = (ids) => {
  selection = new Set(ids)
  edge = null
}
function members(n) {
  return n.group ? doc.nodes.filter((other) => other.group === n.group) : [n]
}
let edge = null
let camera = { x: 0, y: 0, k: 1 }
let drag = null
let space = false
const past = [],
  future = []
const node = (id) => doc.nodes.find((n) => n.id === id)
const chosen = () => picked()[0]
let hintTimer
function hint(message) {
  clearTimeout(hintTimer)
  $('#hint').textContent = message
  $('#hint').hidden = false
  hintTimer = setTimeout(() => ($('#hint').hidden = true), 3200)
}

let dirty = false,
  saving = null,
  savedContent,
  idleTimer,
  deadlineTimer,
  conflict = false
function saveDemoLocal(committed = drag?.before ?? doc) {
  const content = JSON.stringify(committed)
  savedContent = content
  dirty = false
  try {
    localStorage.setItem(demoStorageKey, content)
    $('#save').textContent = t('Demo · Saved locally')
  } catch {
    $('#save').textContent = t('Demo · Local copy')
  }
}
function queueSave() {
  if (isDemo) return saveDemoLocal()
  dirty = true
  if (conflict) return
  $('#save').textContent = t('Unsaved')
  clearTimeout(idleTimer)
  idleTimer = setTimeout(() => save(idleTimer), delay)
  // Only the first unsaved change starts the deadline.
  deadlineTimer ??= setTimeout(save, 30_000)
}
function cancelSaveTimers() {
  clearTimeout(idleTimer)
  clearTimeout(deadlineTimer)
  deadlineTimer = undefined
}
async function save(idleRequest) {
  if (isDemo) return saveDemoLocal()
  if (conflict) return hint(t('Another window saved a newer version. Export a JSON backup, then refresh.'))
  while (saving) {
    if (!(await saving)) return
  }
  // A new edit can restart the idle countdown while a previous upload finishes.
  if (!dirty || (idleRequest !== undefined && idleRequest !== idleTimer)) return
  cancelSaveTimers()
  dirty = false
  // A node drag changes coordinates in place until pointerup commits the move.
  const committed = drag?.before ?? doc
  const content = JSON.stringify(committed)
  if (content === savedContent) {
    $('#save').textContent = t('☑ All changes saved')
    return
  }
  saving = writeDocument(committed, content)
  try {
    await saving
  } finally {
    saving = null
  }
}
async function writeDocument(committed, content) {
  $('#save').textContent = t('Saving…')
  try {
    const res = await fetch(docPath, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ version, doc: committed, snapshot }),
    })
    conflict = res.status === 409
    if (!res.ok) throw Error()
    version = (await res.json()).version
    savedContent = content
    snapshot = false
    $('#save').textContent = dirty ? t('Unsaved') : t('☑ All changes saved')
    return true
  } catch {
    dirty = true
    if (conflict) cancelSaveTimers()
    $('#save').textContent = conflict ? t('Conflict. Export first.') : t('Save failed. Retry.')
    hint(conflict ? t('Version conflict. Export a JSON backup.') : t('Save failed. Retry or export JSON.'))
    return false
  }
}
window.onbeforeunload = (e) => {
  if (dirty || saving || (editing && editing.item.label !== inline.value)) {
    e.preventDefault()
    e.returnValue = true
  }
}
function commit(before) {
  if (!valid(doc) || new Blob([JSON.stringify(doc)]).size > 1950000) {
    doc = before
    choose([])
    hint(t('Invalid content or canvas limit exceeded.'))
  } else {
    past.push(before)
    if (past.length > 80) past.shift()
    future.length = 0
    queueSave()
  }
  render()
}
function change(fn) {
  const before = structuredClone(doc)
  fn()
  commit(before)
}
function restore(from, to) {
  if (!from.length || drag) return
  to.push(doc)
  doc = from.pop()
  setMode('select')
  queueSave()
}

function attributes(item, ink) {
  return `font-family="${item.font || 'Microsoft YaHei'}" font-size="${item.size || 15}" fill="${item.ink || ink}" font-weight="${item.bold ? 'bold' : 'normal'}" font-style="${item.italic ? 'italic' : 'normal'}" text-decoration="${item.underline ? 'underline' : 'none'}"`
}
function lineStyle(item, color) {
  return `stroke="${color}" stroke-width="${item.weight || 1.5}" stroke-dasharray="${item.dash ? '7 4' : 'none'}"`
}
function edgesSvg(graph, routes, editing) {
  const { lines, markers } = edgePaint(graph.edges, 'edge', editing ? edge : -1, graph.canvasColor)
  const defs = markers.map(({ id, refX, d, fill, stroke }) =>
    `<marker id="${id}" viewBox="0 0 10 10" refX="${refX}" refY="5" markerWidth="6" markerHeight="6" orient="auto">
     <path d="${d}" fill="${fill}" stroke="${stroke}" stroke-width="1.5"/></marker>`).join('')
  const paths = graph.edges.map((e, i) => {
    const { color, start, end } = lines[i]
    const { path } = routes[i]
    return `<g data-edge="${i}">
      <path d="${path}" fill="none" ${lineStyle(e, color)} stroke-linejoin="round" marker-end="${end}" marker-start="${start}"/>
      <path d="${path}" fill="none" stroke="transparent" stroke-width="16" vector-effect="non-scaling-stroke"/>
    </g>`
  })
  const arcs = routes.map((r, i) => {
    if (!r.arcs) return ''
    const weight = graph.edges[i].weight || 1.5
    return `<g fill="none" pointer-events="none">
      <path d="${r.arcs}" stroke="${graph.canvasColor || '#ffffff'}" stroke-width="${weight + 4}"/>
      <path d="${r.arcs}" stroke="${lines[i].color}" stroke-width="${weight}"/>
    </g>`
  })
  const labels = graph.edges.map((e, i) => {
    const { label, center } = routes[i]
    if (!label) return ''
    return `<g class="edge-label" data-edge="${i}">
      <rect x="${label.x}" y="${label.y}" width="${label.width}" height="${label.height}" rx="3" fill="${graph.canvasColor || '#ffffff'}"/>
      <text x="${center.x}" y="${center.y + (e.size || 15) * 0.34}" ${attributes(e, lines[i].ink)}>${escapeText(e.label)}</text>
    </g>`
  })
  return `<defs>${defs}</defs>${paths.join('')}${arcs.join('')}${labels.join('')}`
}
function ports(n) {
  return sides
    .map((side) => {
      const pos = port(n, side)
      return `<circle data-port="${side}" cx="${pos.x}" cy="${pos.y}" stroke="#087cf0" stroke-width="2" vector-effect="non-scaling-stroke" fill="white"/>`
    })
    .join('')
}
function nodeSvg(n, editing, canvasColor) {
  const paint = itemPaint(n, canvasColor)
  const active = editing && selection.has(n.id)
  const lines = labelLines(n)
  const box = iconLabelBox(n, lines, canvasColor)
  const backing = box ? `<rect x="${box.x}" y="${box.y}" width="${box.width}" height="${box.height}" fill="${box.fill}" rx="3"/>` : ''
  const text = lines
    .map(({ text, x, y, anchor, style }) => `<text x="${x}" text-anchor="${anchor}" y="${y}" ${attributes(style, paint.ink)}>${escapeText(text)}</text>`)
    .join('')
  const w = width(n) + 5,
    h = height(n) + 5
  const marks = [n.locked ? t('Lock') : '', n.url ? '↗' : '', n.note ? t('N') : '', n.comment ? t('C') : '']
    .filter(Boolean)
    .join(' ')
  const shape =
    n.type === 'image'
      ? `<image x="-88" y="-52" width="176" height="104" href="${n.src}"/>`
      : outline(n)
  return `<g data-node="${n.id}" class="${active ? 'selected' : ''}" transform="translate(${n.x} ${n.y})">
 <title>${escapeText([n.label, n.note, n.comment, n.url].filter(Boolean).join('\n'))}</title>
 <g transform="${shapeScale(n)}" fill-opacity="${n.fillOpacity ?? 1}" fill="${n.color}" ${lineStyle(n, paint.stroke)}>${shape}</g>${backing}${text}
 ${active ? `<rect x="${-w}" y="${-h}" width="${w * 2}" height="${h * 2}" fill="none" stroke="#087cf0" vector-effect="non-scaling-stroke"/>` : ''}
 ${editing && marks ? `<text font-size="11" fill="#087cf0" x="${w}" y="${-h - 4}">${marks}</text>` : ''}
 ${editing && !n.locked ? `<g class="ports">${ports({ ...n, x: 0, y: 0 })}</g>` : ''}
 </g>`
}
function paths(graph) {
  return routeGraph(graph, jump)
}
function drawing(editing, graph = doc) {
  const routes = paths(graph)
  const handles =
    editing && routes[edge] && !graph.edges[edge].locked
      ? ['p', 'q']
          .map((key) => {
            const pos = routes[edge][key]
            return `<circle data-handle="${key}" cx="${pos.x}" cy="${pos.y}" fill="#fff" stroke="#087cf0" stroke-width="2" vector-effect="non-scaling-stroke"/>`
          })
          .join('')
      : ''
  return `<defs><marker id="arrow" viewBox="0 0 10 10" refX="10" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L10 5L0 10Z" fill="context-stroke"/></marker></defs>
 <g text-anchor="middle" font-family="Microsoft YaHei,sans-serif">
 ${graph.nodes.filter(n => n.behind).map(n => nodeSvg(n, editing, graph.canvasColor)).join('')}
 <g data-links="">${edgesSvg(graph, routes, editing)}</g>
 ${graph.nodes.filter(n => !n.behind).map((n) => nodeSvg(n, editing, graph.canvasColor)).join('')}
 ${handles}</g>`
}
function viewport() {
  const { x, y, k } = camera
  if (board.style.getPropertyValue('--board-scale') !== String(k)) {
    board.style.setProperty('--board-scale', k)
    $('#scale').textContent = Math.round(k * 100) + '%'
  }
  const step = 16 * k * Math.max(1, Math.ceil(0.4 / k))
  board.style.backgroundPosition = x + 'px ' + y + 'px'
  board.style.backgroundSize = [step, step, step * 5, step * 5]
    .map((s) => s + 'px ' + s + 'px')
    .join(',')
  positionEditor()
  board.firstElementChild.setAttribute('transform', `translate(${x} ${y}) scale(${k})`)
}
const appearance = {
  font: 'Microsoft YaHei',
  size: 15,
  ink: '#263446',
  color: '#ffffff',
  stroke: '#485569',
  weight: 1.5,
  dash: false,
  bold: false,
  italic: false,
  underline: false,
  textAlign: 'center',
  verticalAlign: 'middle',
  route: 'elbow',
  arrow: 'end',
}
function render() {
  board.innerHTML = `<g>${drawing(true)}<g id="overlay" pointer-events="none"></g></g>`
  viewport()
  board.style.backgroundColor = doc.canvasColor || ''
  board.classList.toggle('gridded', grid)
  board.classList.toggle('tinted', !!doc.canvasColor)
  $('#count').textContent = t('Shapes: ') + doc.nodes.length + t('　Connectors: ') + doc.edges.length
  $('#undo').disabled = !past.length
  $('#redo').disabled = !future.length
  $('#copy').disabled = !chosen()
  $('#delete').disabled = !canEdit()
  const item = current()[0] || {}
  const paint = itemPaint(item, doc.canvasColor)
  for (const [key, fallback] of Object.entries(appearance)) {
    const control = $('#' + key)
    if (!control) continue
    control.disabled =
      !canEdit() || (key === 'color' && edge !== null) || (key === 'route' && edge === null)
    if (control.tagName === 'BUTTON') control.classList.toggle('active', !!item[key])
    else if (key === 'stroke' || key === 'ink') control.value = paint[key]
    else control.value = item[key] ?? fallback
  }
  updatePanels()
  $('#jump').classList.toggle('active', jump)
  $('#grid').classList.toggle('active', grid)
  if (document.activeElement !== $('#title')) $('#title').value = doc.title
  if (!isDemo) document.title = doc.title + ' · OpenProcesson'
}
function bounds(graph = doc) {
  return graphBounds(graph, 60)
}
let zoomTimer
let pendingZoom
let savingZoom
function rememberZoom() {
  pendingZoom = camera.k
  clearTimeout(zoomTimer)
  zoomTimer = setTimeout(saveZoom, 250)
}
// View changes never create a diagram revision or conflict with a content save.
async function saveZoom(leaving = false) {
  if (isDemo) return
  clearTimeout(zoomTimer)
  if (!leaving && savingZoom) await savingZoom
  if (pendingZoom == null) return
  const zoom = pendingZoom
  pendingZoom = undefined
  savingZoom = fetch(docPath + '/zoom', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ zoom }),
    keepalive: true,
  }).then(response => {
    if (!response.ok) throw Error()
  }).catch(() => {
    if (camera.k === zoom) pendingZoom = zoom
    hint(t('Could not save zoom'))
  })
  await savingZoom
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden) saveZoom(true)
})
window.addEventListener('pagehide', () => saveZoom(true))

function centerDrawing(savedZoom) {
  const b = bounds(),
    w = board.clientWidth,
    h = board.clientHeight
  const k = savedZoom ?? Math.max(0.001, Math.min(1.15, w / b.w, (h - 48) / b.h))
  camera = { k, x: w / 2 - (b.x + b.w / 2) * k, y: h / 2 - 15 - (b.y + b.h / 2) * k }
  render()
}
function fit() {
  centerDrawing()
  rememberZoom()
}
function zoom(k, x = board.clientWidth / 2, y = board.clientHeight / 2) {
  k = Math.min(4, Math.max(0.001, k))
  if (k === camera.k) return
  camera = { x: x - ((x - camera.x) * k) / camera.k, y: y - ((y - camera.y) * k) / camera.k, k }
  viewport()
  rememberZoom()
}
function point(e) {
  const rect = board.getBoundingClientRect()
  return {
    x: ((e ? e.clientX - rect.left : rect.width / 2) - camera.x) / camera.k,
    y: ((e ? e.clientY - rect.top : rect.height / 2) - camera.y) / camera.k,
  }
}
function setMode(next) {
  mode = next
  choose([])
  for (const id of ['select', 'hand', 'link']) $('#' + id).classList.toggle('active', id === mode)
  board.setAttribute('class', mode)
  if (next === 'link') hint(t('Click the start and end points. Press Esc to exit.'))
  render()
}

function createNode(type, pos) {
  return {
    ...defaults,
    ...(type === 'text' && defaults.ink === '#ffffff' ? { ink: defaults.stroke || appearance.ink } : {}),
    id: crypto.randomUUID(),
    type,
    label: ['poolH', 'poolV', 'laneH', 'laneV', 'diagonal', 'leftBrace', 'rightBrace', 'actor',
      'gateway', 'parallel', 'timer', 'event', 'or', 'junction', 'checkbox', 'fork', 'activation'].includes(type)
      ? '' : shapes[type],
    ...(['poolH', 'poolV', 'laneH', 'laneV'].includes(type) ? { behind: true } : {}),
    color: defaults.color ?? (type === 'note' ? '#fff5bd' : '#ffffff'),
    ...pos,
  }
}
function add(type, pos = point(), source, extra = {}) {
  if (!Object.hasOwn(shapes, type)) return
  const n = { ...createNode(type, pos), ...extra }
  while (doc.nodes.some((item) => Math.abs(item.x - n.x) < 25 && Math.abs(item.y - n.y) < 25)) {
    n.x += 32
    n.y += 32
  }
  setMode('select')
  change(() => {
    doc.nodes.push(n)
    if (source) doc.edges.push({ from: source.id, to: n.id, start: source.side, label: '' })
    choose([n.id])
  })
}
function subset() {
  return {
    title: doc.title,
    nodes: picked(),
    edges: doc.edges.filter((e) => selection.has(e.from) && selection.has(e.to)),
  }
}
function paste(graph, pos) {
  if (!graph?.nodes.length) return
  const box = bounds(graph)
  const dx = pos ? pos.x - box.x - box.w / 2 : 32,
    dy = pos ? pos.y - box.y - box.h / 2 : 32
  const ids = new Map(),
    groups = new Map()
  const nodes = graph.nodes.map((n) => {
    const id = crypto.randomUUID()
    ids.set(n.id, id)
    const copy = { ...n, id, x: n.x + dx, y: n.y + dy, locked: false }
    if (n.group) {
      if (!groups.has(n.group)) groups.set(n.group, crypto.randomUUID())
      copy.group = groups.get(n.group)
    }
    return copy
  })
  const edges = graph.edges.map((e) => ({
    ...e,
    from: ids.get(e.from),
    to: ids.get(e.to),
    locked: false,
  }))
  setMode('select')
  change(() => {
    doc.nodes.push(...nodes)
    doc.edges.push(...edges)
    choose(ids.values())
  })
}
function remove() {
  if (!canEdit()) return
  change(() => {
    if (selection.size) {
      doc.nodes = doc.nodes.filter((n) => !selection.has(n.id))
      doc.edges = doc.edges.filter((e) => !selection.has(e.from) && !selection.has(e.to))
    } else doc.edges.splice(edge, 1)
    choose([])
  })
}
function ask(question, accept, item) {
  const dialog = $('dialog')
  $('#question').textContent = question
  $('#edit').hidden = !item
  $('#edit').value = item?.label ?? ''
  $('#edit').maxLength = item?.type ? 300 : 100
  dialog.returnValue = 'cancel'
  dialog.onclose = () => {
    if (dialog.returnValue === 'ok') accept($('#edit').value)
  }
  dialog.showModal()
  if (item) $('#edit').select()
}
const inline = $('#inlineEdit')
let editing = null
function positionEditor() {
  if (!editing) return
  const { item, selector } = editing
  const center = item.type ? item : paths(doc)[doc.edges.indexOf(item)].center
  const size = Math.max(12, (item.size || 15) * camera.k)
  const w = item.type ? width(item) * 2 : 155
  inline.style.left = camera.x + center.x * camera.k + 'px'
  inline.style.top = camera.y + center.y * camera.k + 'px'
  inline.style.width = Math.max(72, w * camera.k) + 'px'
  inline.style.fontSize = size + 'px'
  inline.style.height = 'auto'
  inline.style.height = Math.min(board.clientHeight, inline.scrollHeight + 2) + 'px'
  board.querySelector(selector)?.classList.add('editing')
}
function edit(item) {
  if (!item || item.locked) return
  const selector = item.type ? '[data-node="' + item.id + '"]' : '.edge-label[data-edge="' + doc.edges.indexOf(item) + '"]'
  editing = { item, selector }
  lastClick = {}
  inline.hidden = false
  inline.maxLength = item.type ? 300 : 100
  inline.value = item.label
  Object.assign(inline.style, {
    fontFamily: item.font || appearance.font,
    textAlign: item.type ? item.textAlign || 'center' : 'center',
    fontWeight: item.bold ? 'bold' : 'normal',
    fontStyle: item.italic ? 'italic' : 'normal',
    textDecoration: item.underline ? 'underline' : 'none',
    color: itemPaint(item, doc.canvasColor).ink,
    background: item.type && !['text', 'image'].includes(item.type) ? item.color : doc.canvasColor || '#ffffff',
  })
  positionEditor()
  inline.focus()
  inline.select()
}
function finishEdit(saveText) {
  if (!editing) return
  const { item, selector } = editing
  editing = null
  board.querySelector(selector)?.classList.remove('editing')
  inline.hidden = true
  const label = item.type ? inline.value : inline.value.replaceAll('\n', ' ')
  if (saveText && item.label !== label) change(() => (item.label = label))
}
inline.oninput = positionEditor
inline.onblur = () => finishEdit(true)
inline.onkeydown = e => {
  if (e.isComposing || (e.key !== 'Escape' && (e.key !== 'Enter' || (e.shiftKey && editing?.item.type)))) return
  e.preventDefault()
  e.stopPropagation()
  finishEdit(e.key === 'Enter')
  board.focus()
}
let lastClick = {},
  frame = 0
function hit(e) {
  const id = e.target.closest('[data-node]')?.dataset.node
  const line = e.target.closest('[data-edge]')?.dataset.edge
  return { n: node(id), line: line === undefined ? null : Number(line) }
}
function selectHit({ n, line }, extend = false) {
  if (!n) {
    choose([])
    edge = line
    return
  }
  const ids = members(n).map((item) => item.id)
  if (!extend) {
    if (!selection.has(n.id)) choose(ids)
    return
  }
  edge = null
  const remove = selection.has(n.id)
  for (const id of ids)
    if (remove) selection.delete(id)
    else selection.add(id)
}
function magnet(pos, fixed) {
  let target = null,
    best = 21 / camera.k
  for (const n of doc.nodes) {
    if (n.id === fixed.id || n.locked || n.behind) continue
    const dx = Math.abs(n.x - pos.x),
      dy = Math.abs(n.y - pos.y)
    if (dx > width(n) + best || dy > height(n) + best) continue
    const { side, distance } = nearest(n, pos)
    if (dx <= width(n) && dy <= height(n)) {
      const atCenter = dx < width(n) * 0.55 && dy < height(n) * 0.55
      return { n, side: atCenter ? nearest(n, fixed).side : side }
    }
    if (distance < best) {
      target = { n, side }
      best = distance
    }
  }
  return target
}
function preview(pos) {
  const { fixed, side, reverse, original } = drag
  const target = magnet(pos, fixed)
  const line = {
    ...original, start: side, end: target?.side,
    startOffset: reverse ? original?.endOffset : original?.startOffset, endOffset: undefined,
  }
  const r = route(fixed, target?.n, line, pos, doc.nodes)
  let outline = ''
  if (target) {
    const n = target.n
    outline = `<rect x="${n.x - width(n) - 5}" y="${n.y - height(n) - 5}" width="${width(n) * 2 + 10}" height="${height(n) * 2 + 10}" fill="#087cf011" stroke="#087cf0" rx="5"/>${ports(n)}<circle cx="${r.q.x}" cy="${r.q.y}" r="${8 / camera.k}" fill="#087cf0"/>`
  }
  $('#overlay').innerHTML =
    outline +
    `<path d="${r.path}" stroke="#087cf0" stroke-width="2" vector-effect="non-scaling-stroke" fill="none" marker-${reverse ? 'start' : 'end'}="url(#arrow)"/>`
  return target
}
function finishWire(e) {
  const { fixed, side, reverse, original, start } = drag
  const pos = point(e),
    target = preview(pos)
  drag = null
  render()
  if (!target) {
    if (original || Math.hypot(pos.x - start.x, pos.y - start.y) * camera.k < 8) return
    const rect = board.getBoundingClientRect()
    if (
      e.clientX < rect.left ||
      e.clientX > rect.right ||
      e.clientY < rect.top ||
      e.clientY > rect.bottom
    )
      return
    return shapeMenu(e.clientX, e.clientY, (type) => add(type, pos, { id: fixed.id, side }))
  }
  if (mode === 'link') setMode('select')
  const ends = reverse
    ? { from: target.n.id, to: fixed.id, start: target.side, end: side }
    : { from: fixed.id, to: target.n.id, start: side, end: target.side }
  if (
    doc.edges.some(
      (other) =>
        other !== original &&
        other.from === ends.from &&
        other.to === ends.to &&
        other.start === ends.start &&
        other.end === ends.end,
    )
  )
    return hint(t('These points are already connected.'))
  change(() => {
    if (original) Object.assign(original, ends, { [reverse ? 'startOffset' : 'endOffset']: undefined })
    else doc.edges.push({ ...ends, label: '' })
    choose([])
    edge = original ? doc.edges.indexOf(original) : doc.edges.length - 1
  })
}
// A mouse only sends pointerdown for the first pressed button. The second
// arrives as a pointermove or mousedown, in either order.
let press
function panWithBoth(e) {
  if (!press || (e.buttons & 3) !== 3 || drag?.chord) return
  if (drag?.before) doc = drag.before
  cancelAnimationFrame(frame)
  frame = 0
  lastClick = {}
  choose(press.ids)
  edge = press.edge
  drag = { kind: 'pan', chord: true, pointer: press.pointer, x: e.clientX - camera.x, y: e.clientY - camera.y }
  board.setPointerCapture(press.pointer)
  board.classList.add('panning')
  closeMenu()
  render()
}
board.onmousedown = panWithBoth
board.onpointerdown = (e) => {
  if (drag) return
  board.focus()
  press = { pointer: e.pointerId, ids: [...selection], edge }
  if ((e.buttons & 3) === 3) return panWithBoth(e)
  if (e.button === 2) {
    drag = { kind: 'context', pointer: e.pointerId, event: e }
    board.setPointerCapture(e.pointerId)
    return
  }
  const { n, line } = hit(e),
    start = point(e)
  const { port: side, handle } = e.target.dataset
  if (space || mode === 'hand' || e.button === 1)
    drag = { kind: 'pan', x: e.clientX - camera.x, y: e.clientY - camera.y }
  else if (handle) {
    const original = doc.edges[edge],
      reverse = handle === 'p'
    const r = paths(doc)[edge]
    drag = {
      kind: 'wire',
      start,
      original,
      reverse,
      fixed: node(reverse ? original.to : original.from),
      side: reverse ? r.end : r.start,
    }
    board.querySelectorAll('[data-edge="' + edge + '"]').forEach(el => el.style.opacity = 0.15)
  } else if (mode === 'link' && chosen() && n && chosen() !== n && !n.locked) {
    const from = chosen().id
    setMode('select')
    change(() => doc.edges.push({ from, to: n.id, label: '' }))
    return
  } else if (n && !n.locked && (side || mode === 'link')) {
    choose([n.id])
    drag = { kind: 'wire', start, fixed: n, side: side || nearest(n, start).side }
    render()
  } else {
    selectHit({ n, line }, e.shiftKey || e.ctrlKey || e.metaKey)
    const key = n ? 'n' + n.id : 'e' + line
    if (n || line !== null) {
      if (!e.shiftKey && lastClick.key === key && e.timeStamp - lastClick.time < 360) {
        lastClick = {}
        e.preventDefault()
        return edit(n ?? doc.edges[line])
      }
      lastClick = { key, time: e.timeStamp }
    } else {
      lastClick = {}
      drag = { kind: 'box', start }
    }
    if (n && selection.has(n.id) && canEdit()) {
      drag = {
        kind: 'node',
        start,
        before: structuredClone(doc),
        items: picked().map((item) => ({ item, x: item.x, y: item.y })),
      }
    }
    render()
  }
  if (drag) {
    drag.pointer = e.pointerId
    board.setPointerCapture(e.pointerId)
  }
}
function boxIds(start, pos) {
  const ids = new Set()
  for (const n of doc.nodes) {
    if ((n.x - pos.x) * (n.x - start.x) <= 0 && (n.y - pos.y) * (n.y - start.y) <= 0)
      for (const m of members(n)) ids.add(m.id)
  }
  return ids
}
function move(e) {
  if (!drag) return
  const pos = point(e)
  switch (drag.kind) {
    case 'wire':
      preview(pos)
      break
    case 'pan':
      camera.x = e.clientX - drag.x
      camera.y = e.clientY - drag.y
      viewport()
      break
    case 'box': {
      const a = drag.start
      $('#overlay').innerHTML =
        `<rect x="${Math.min(a.x, pos.x)}" y="${Math.min(a.y, pos.y)}" width="${Math.abs(pos.x - a.x)}" height="${Math.abs(pos.y - a.y)}" fill="#087cf014" stroke="#087cf0"/>`
      break
    }
    case 'node': {
      const dx = Math.round(pos.x - drag.start.x),
        dy = Math.round(pos.y - drag.start.y)
      drag.moved = !!(dx || dy)
      for (const { item, x, y } of drag.items) {
        item.x = x + dx
        item.y = y + dy
        board
          .querySelector('[data-node="' + item.id + '"]')
          .setAttribute('transform', 'translate(' + item.x + ' ' + item.y + ')')
      }
      board.querySelector('[data-links]').innerHTML = edgesSvg(doc, paths(doc), true)
      break
    }
  }
}
board.onpointermove = (e) => {
  if (press?.pointer === e.pointerId) panWithBoth(e)
  if (drag?.chord && (e.buttons & 3) !== 3) {
    if (drag.kind === 'pan') move(e)
    board.classList.remove('panning')
    drag.kind = 'release'
    return
  }
  if (!drag || e.pointerId !== drag.pointer) return
  drag.pending = e
  if (!frame)
    frame = requestAnimationFrame(() => {
      frame = 0
      if (drag?.pending) move(drag.pending)
    })
}
board.onpointerup = (e) => {
  if (press?.pointer === e.pointerId) press = null
  if (!drag || e.pointerId !== drag.pointer) return
  cancelAnimationFrame(frame)
  frame = 0
  if (drag.kind === 'context') {
    const event = drag.event
    drag = null
    return openContext(event)
  }
  if (drag.kind === 'wire') return finishWire(e)
  board.classList.remove('panning')
  if (drag.chord && drag.pending) move(drag.pending)
  else move(e)
  const active = drag
  drag = null
  if (active.kind === 'box') choose(boxIds(active.start, point(e)))
  if (active.moved) {
    lastClick = {}
    commit(active.before)
  } else render()
}
function cancelDrag() {
  press = null
  board.classList.remove('panning')
  cancelAnimationFrame(frame)
  frame = 0
  if (drag?.before) doc = drag.before
  drag = null
  render()
}
board.onlostpointercapture = (e) => {
  if (drag?.pointer === e.pointerId) cancelDrag()
}
board.onpointercancel = cancelDrag

let lastPanTime = -Infinity
let gestureStart = null
function isWheelStep(e) {
  if (e.deltaX || !e.deltaY || e.momentum) return false
  if (e.deltaMode !== WheelEvent.DOM_DELTA_PIXEL) return true
  // Some mice report pixel deltas with 120 units per notch. Keep fast samples
  // within a continuous two-finger scroll in pan mode.
  const ticks = e.wheelDeltaY / 120
  return e.timeStamp - lastPanTime > 150 && Number.isInteger(ticks) &&
    ticks !== 0 && -e.deltaY / ticks >= 80
}
board.addEventListener('wheel', (e) => {
  e.preventDefault()
  if (drag || gestureStart) return
  const { deltaMode, deltaX, deltaY } = e
  if (!deltaX && !deltaY) return
  const step = isWheelStep(e)
  if (step || e.ctrlKey || e.metaKey) {
    if (!deltaY) return
    const factor = step ? 1.12 ** -Math.sign(deltaY) : Math.exp(-deltaY / 100)
    const rect = board.getBoundingClientRect()
    zoom(camera.k * factor, e.clientX - rect.left, e.clientY - rect.top)
    return
  }
  lastPanTime = e.timeStamp
  const unit = deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : 1
  const byPage = deltaMode === WheelEvent.DOM_DELTA_PAGE
  camera.x -= deltaX * (byPage ? board.clientWidth : unit)
  camera.y -= deltaY * (byPage ? board.clientHeight : unit)
  viewport()
}, { passive: false })

// Safari reports a cumulative scale relative to the start of the pinch.
board.addEventListener('gesturestart', (e) => {
  e.preventDefault()
  if (drag) return
  const rect = board.getBoundingClientRect()
  const x = e.clientX - rect.left
  const y = e.clientY - rect.top
  const inside = x >= 0 && x <= rect.width && y >= 0 && y <= rect.height
  gestureStart = inside ? { k: camera.k, x, y } : { k: camera.k }
})
board.addEventListener('gesturechange', (e) => {
  e.preventDefault()
  if (!gestureStart || drag || !Number.isFinite(e.scale) || e.scale <= 0) return
  zoom(gestureStart.k * e.scale, gestureStart.x, gestureStart.y)
})
window.addEventListener('gestureend', (e) => {
  if (!gestureStart) return
  e.preventDefault()
  gestureStart = null
})

const library = initLibrary({
  add,
  show: () => { if ($('#library').hidden) toggle('#library') },
  setDefaults: next => { defaults = next },
  hint,
})
function setDefaults(next) {
  defaults = next
  library.chooseStyle(next)
}
$('#magic').onclick = () => showSide('chat')
let components = []
async function send(path, data) {
  const response = await fetch('/api/' + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  })
  if (!response.ok) throw Error((await response.json()).message)
}
async function loadComponents() {
  const response = await fetch('/api/components')
  if (!response.ok) throw Error(t('Could not load saved shapes'))
  components = await response.json()
  showComponents()
}
function showComponents() {
  const list = $('#savedShapes')
  if (isDemo) {
    list.textContent = t('Sign in to save reusable shapes across diagrams.')
    return
  }
  list.textContent = components.length ? '' : t('Right-click a shape and choose “Add to my shapes” to reuse it here.')
  components.forEach(({ graph, id }, i) => {
    const row = document.createElement('div')
    row.className = 'row'
    const use = document.createElement('button')
    use.textContent = graph.nodes[0].label || t('Component ') + (i + 1)
    use.onclick = () => paste(graph, point())
    const remove = document.createElement('button')
    remove.textContent = '×'
    remove.title = t('Remove component')
    remove.onclick = async () => {
      try {
        await send('batch', { ids: [id], action: 'trash' })
        await loadComponents()
      } catch (err) {
        hint(err.message)
      }
    }
    row.append(use, remove)
    list.append(row)
  })
}
async function keepComponent() {
  if (isDemo) return hint(t('Sign in to save reusable shapes across diagrams.'))
  try {
    await send('components', { graph: subset() })
    await loadComponents()
    library.tab('mine')
  } catch (err) {
    hint(err.message)
  }
}
board.ondragover = (e) => e.preventDefault()
board.ondrop = (e) => {
  e.preventDefault()
  const type = e.dataTransfer.getData('application/x-openprocesson')
  if (type !== 'image') add(type, point(e))
}
for (const id of ['select', 'hand', 'link']) $('#' + id).onclick = () => setMode(id)

$('#copy').onclick = () => paste(subset())
function applyStyle(patch) {
  if (canEdit()) change(() => current().forEach((item) => Object.assign(item, patch)))
}
function styleOf(item) {
  const paint = itemPaint(item, doc.canvasColor)
  return Object.fromEntries(Object.entries(appearance).map(([key, value]) => [key, item[key] ?? paint[key] ?? value]))
}
for (const [key, values] of Object.entries({ size: fontSizes, weight: lineWeights })) {
  for (const v of values) $('#' + key).add(new Option(v + ' px', v))
}
for (const [key, fallback] of Object.entries(appearance)) {
  const control = $('#' + key)
  if (!control) continue
  if (control.tagName === 'BUTTON') control.onclick = () => applyStyle({ [key]: !current()[0]?.[key] })
  else
    control.onchange = () =>
      applyStyle({ [key]: typeof fallback === 'number' ? Number(control.value) : control.value })
}
$('#jump').onclick = () => {
  jump = !jump
  render()
}
$('#grid').onclick = () => {
  grid = !grid
  render()
}
$('#sheet').onclick = fit
$('#full').onclick = () =>
  document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()
$('#text').onclick = () => add('text')

$('#delete').onclick = remove
$('#undo').onclick = () => restore(past, future)
$('#redo').onclick = () => restore(future, past)
$('#save').onclick = () =>
  isDemo
    ? hint(t('Changes stay in this browser. Sign in to save to your workspace or connect an agent.'))
    : save()
$('#title').onchange = (e) => {
  e.target.value = e.target.value.trim() || t('Untitled flowchart')
  change(() => (doc.title = e.target.value))
}
$('#layout').onclick = () => {
  if (doc.nodes.some((n) => n.locked)) return hint(t('Unlock shapes before using auto layout.'))
  change(() => layout(doc))
  fit()
}
$('#fit').onclick = fit
$('#plus').onclick = () => zoom(camera.k + 0.1)
$('#minus').onclick = () => zoom(camera.k <= 0.1 ? camera.k / 1.2 : Math.max(0.1, camera.k - 0.1))
$('#scale').onclick = () => zoom(1)
function syncTabs() {
  const open = !$('#assistant').hidden
  const chat = !$('#chat').hidden
  $('#right').classList.toggle('active', open && chat)
  $('#styleToggle').classList.toggle('active', open && !chat)
  $('#chatTab').classList.toggle('current', chat)
  $('#stylesTab').classList.toggle('current', !chat)
  $('#left').classList.toggle('active', !$('#library').hidden)
}
function toggle(panel) {
  $(panel).hidden = !$(panel).hidden
  syncTabs()
}
function showSide(tab, collapse = false) {
  if (collapse && !$('#assistant').hidden && !$('#' + tab).hidden) return toggle('#assistant')
  $('#assistant').hidden = false
  $('#chat').hidden = tab !== 'chat'
  $('#styles').hidden = tab !== 'styles'
  syncTabs()
  updatePanels()
}
$('#left').onclick = () => toggle('#library')
$('#close').onclick = () => toggle('#assistant')
$('#right').onclick = () => showSide('chat', true)
$('#styleToggle').onclick = () => showSide('styles', true)
$('#chatTab').onclick = () => showSide('chat')
$('#stylesTab').onclick = () => showSide('styles')
if (innerWidth <= 1050) toggle('#assistant')
if (innerWidth <= 720) toggle('#library')
function observeBoardSize() {
  let width = board.clientWidth
  let height = board.clientHeight
  new ResizeObserver(() => {
    camera.x += (board.clientWidth - width) / 2
    camera.y += (board.clientHeight - height) / 2
    width = board.clientWidth
    height = board.clientHeight
    viewport()
  }).observe(board)
}

const popup = $('#popup')
const flyout = document.createElement('div')
flyout.id = 'flyout'
flyout.setAttribute('role', 'menu')
flyout.hidden = true
document.body.append(flyout)
function closeMenu() {
  popup.hidden = flyout.hidden = true
}
function menu(x, y, items, panel = popup) {
  if (panel === popup) closeMenu()
  panel.replaceChildren()
  for (const entry of items) {
    if (!entry) continue
    if (entry === '-') {
      panel.append(document.createElement('hr'))
      continue
    }
    const [label, action, key = '', disabled = false, children] = entry
    const btn = document.createElement('button')
    btn.setAttribute('role', 'menuitem')
    btn.disabled = disabled
    btn.textContent = label
    const shortcut = document.createElement('kbd')
    shortcut.textContent = key
    btn.append(shortcut)
    function openChild() {
      if (panel === flyout) return
      flyout.hidden = true
      if (!children || disabled) return
      const rect = btn.getBoundingClientRect()
      menu(rect.right, rect.top - 4, children, flyout)
      if (rect.right + flyout.offsetWidth > innerWidth - 6)
        flyout.style.left = Math.max(6, rect.left - flyout.offsetWidth) + 'px'
    }
    if (children) btn.setAttribute('aria-haspopup', 'menu')
    btn.onmouseenter = btn.onfocus = openChild
    btn.onclick = () => {
      if (children) return openChild()
      closeMenu()
      action()
    }
    panel.append(btn)
  }
  panel.hidden = false
  panel.style.left = Math.max(6, Math.min(innerWidth - panel.offsetWidth - 6, x)) + 'px'
  panel.style.top = Math.max(6, Math.min(innerHeight - panel.offsetHeight - 6, y)) + 'px'
}
document.addEventListener(
  'pointerdown',
  (e) => {
    if (!popup.contains(e.target) && !flyout.contains(e.target)) closeMenu()
  },
  true,
)
function shapeMenu(x, y, fn) {
  menu(
    x,
    y,
    Object.keys(shapes)
      .filter((t) => t !== 'image')
      .map((type) => [shapes[type], () => fn(type)]),
  )
}
function align(axis, method) {
  if (selection.size < 2 || !canEdit()) return
  const items = picked().sort((a, b) => a[axis] - b[axis])
  const size = axis === 'x' ? width : height
  const low = Math.min(...items.map((n) => n[axis] - size(n)))
  const high = Math.max(...items.map((n) => n[axis] + size(n)))
  const start = items[0][axis],
    step = (items.at(-1)[axis] - start) / (items.length - 1)
  change(() =>
    items.forEach((n, i) => {
      if (method === 'space') n[axis] = start + i * step
      if (method === 'min') n[axis] = low + size(n)
      if (method === 'max') n[axis] = high - size(n)
      if (method === 'center') n[axis] = (low + high) / 2
    }),
  )
}
function layer(action) {
  change(() => {
    const has = (n) => selection.has(n.id)
    if (action === 'top' || action === 'bottom') {
      const dir = action === 'top' ? 1 : -1
      doc.nodes.sort((a, b) => dir * (has(a) - has(b)))
      return
    }
    const items = doc.nodes
    if (action === 'up') items.reverse()
    for (let i = 1; i < items.length; i++) {
      if (has(items[i]) && !has(items[i - 1])) [items[i - 1], items[i]] = [items[i], items[i - 1]]
    }
    if (action === 'up') items.reverse()
  })
}
function inputText(title, label, accept, max = 2000) {
  ask(title, accept, { label })
  $('#edit').maxLength = max
}
function annotate(key, title) {
  const item = chosen()
  if (!item || !canEdit()) return
  inputText(title, item[key] || '', (value) => {
    if (key === 'url' && value && !/^https?:\/\//i.test(value)) return hint(t('Enter an HTTP or HTTPS link.'))
    change(() => (item[key] = value))
  })
}
function lock() {
  const state = canEdit()
  if (current().length) change(() => current().forEach((item) => (item.locked = state)))
}
function group() {
  if (!canEdit() || selection.size < 2) return
  const first = chosen().group
  const id = first && picked().every((n) => n.group === first) ? undefined : crypto.randomUUID()
  change(() => picked().forEach((n) => (n.group = id)))
}
function copyNodes(cut = false) {
  if (!selection.size) return
  clipboard = structuredClone(subset())
  if (cut) remove()
  else hint(t('Copied to diagram clipboard'))
}
async function copyLink(n) {
  try {
    await navigator.clipboard.writeText(location.origin + location.pathname + (n ? '#node=' + n.id : ''))
    hint(t('Link copied'))
  } catch {
    hint(t('Allow clipboard access'))
  }
}
function locate() {
  const target = node(location.hash.slice(6))
  if (!target) return
  choose([target.id])
  camera.x = board.clientWidth / 2 - target.x * camera.k
  camera.y = board.clientHeight / 2 - target.y * camera.k
  render()
}
window.onhashchange = locate
function selectAll() {
  choose(doc.nodes.map((n) => n.id))
  render()
}
function importMermaid() {
  inputText(
    t('Mermaid flowchart · Basic nodes and directed edges'),
    t('flowchart TD\nA(Start) --> B{Approved?}\nB -->|Yes| C[Archive]\nB -->|No| D[Return]'),
    (value) => {
      try {
        replace(mermaidFlow(value))
      } catch (error) {
        hint(error.message)
      }
    },
    12000,
  )
}
function imageAt(pos) {
  $('#picture').onchange = async (e) => {
    const file = e.target.files[0]
    e.target.value = ''
    if (!file) return
    try {
      const bitmap = await createImageBitmap(file)
      const canvas = document.createElement('canvas')
      const scale = Math.min(1, 900 / Math.max(bitmap.width, bitmap.height))
      canvas.width = Math.max(1, bitmap.width * scale)
      canvas.height = Math.max(1, bitmap.height * scale)
      canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height)
      bitmap.close()
      add('image', pos, null, { label: '', src: canvas.toDataURL('image/webp', 0.85) })
    } catch {
      hint(t('Could not load image'))
    }
  }
  $('#picture').click()
}
$('#img').onclick = () => imageAt(point())
function creation() {
  showSide('chat')
  $('#assistant textarea').focus()
}

function menuGroups(x, y, pos) {
  const n = chosen(),
    line = doc.edges[edge],
    item = n || line
  const multi = selection.size > 1,
    editable = canEdit()
  const sub = (title, entries, disabled) => [title, null, '›', disabled, entries]
  const click = (id) => () => $('#' + id).click()
  const undo = [
    [t('Undo'), click('undo'), 'Ctrl+Z', !past.length],
    [t('Redo'), click('redo'), 'Ctrl+Y', !future.length],
  ]
  const pasteItem = [t('Paste'), () => paste(clipboard, pos), 'Ctrl+V', !clipboard]
  const removeItem = [t('Delete'), remove, 'Delete', !editable]
  const all = [t('Select all'), selectAll, 'Ctrl+A']
  const lockItem = [editable ? t('Lock') : t('Unlock'), lock, 'Ctrl+L', !item]
  const copyItems = [
    [t('Copy'), () => copyNodes(), 'Ctrl+C', !n],
    [t('Cut'), () => copyNodes(true), 'Ctrl+X', !n || !editable],
    pasteItem,
    [t('Duplicate'), click('copy'), 'Ctrl+D', !n],
  ]
  const styles = sub(t('Reuse styles'), [
    [
      t('Copy style'),
      () => {
        style = styleOf(item)
        hint(t('Style copied'))
      },
      'Ctrl+Shift+C',
      !item,
    ],
    [t('Paste style'), () => applyStyle(style), 'Ctrl+Shift+V', !style || !editable],
    [
      t('Use copied style as default'),
      () => {
        setDefaults({ ...style })
      },
      '',
      !style,
    ],
    [
      t('Restore default style'),
      () => {
        setDefaults({})
      },
    ],
  ])
  const selectGroup = [
    multi && n.group && picked().every((o) => o.group === n.group) ? t('Ungroup') : t('Group'),
    group,
    'Ctrl+G',
    !multi || !editable,
  ]
  const layers = sub(
    t('Order'),
    [t('Bring to front'), t('Send to back'), t('Bring forward'), t('Send backward')].map((label, i) => [
      label,
      () => layer(['top', 'bottom', 'up', 'down'][i]),
    ]),
    !n || !editable,
  )
  const alignment = sub(
    t('Align and distribute'),
    [t('Align left'), t('Center horizontally'), t('Align right'), t('Align top'), t('Center vertically'), t('Align bottom'), t('Distribute horizontally'), t('Distribute vertically')].map(
      (label, i) => [
        label,
        () =>
          align(
            i < 3 || i === 6 ? 'x' : 'y',
            ['min', 'center', 'max', 'min', 'center', 'max', 'space', 'space'][i],
          ),
        '',
        i > 5 && selection.size < 3,
      ],
    ),
    !multi || !editable,
  )
  const exports = sub(
    t('Copy or export selection'),
    ['png', 'svg', 'json', 'clipboard'].map((format) => [
      format === 'clipboard' ? t('Copy as image') : t('Export ') + format.toUpperCase(),
      () => exportFile(format, subset()).catch(() => hint(t('Export failed. Check clipboard permissions.'))),
    ]),
    !n,
  )
  const insert = [
    [
      t('Create connector'),
      () => {
        setMode('link')
        if (n) {
          choose([n.id])
          render()
        }
      },
      'L',
    ],
    [t('Insert text'), () => add('text', pos), 'T'],
    [t('Insert image'), () => imageAt(pos), 'I'],
    [t('Mermaid diagram'), importMermaid],
  ]
  const annotations = [
    [
      t('Equation (text)'),
      () =>
        inputText(
          t('Insert equation as text'),
          'x² + y² = r²',
          (value) => add('text', { x: n.x, y: n.y + 90 }, null, { label: value }),
          300,
        ),
      'Ctrl+E',
    ],
    [t('Link'), () => annotate('url', t('Link URL')), 'Ctrl+K'],
    [t('Note'), () => annotate('note', t('Shape note')), 'Ctrl+R'],
    [t('Comment'), () => annotate('comment', t('Local comment')), 'Ctrl+Alt+M'],
  ]
  const view = [
    [t('Zoom in'), click('plus'), 'Alt++'],
    [t('Zoom out'), click('minus'), 'Alt+−'],
    [t('Reset view'), click('scale'), '100%'],
    [t('Fit to canvas'), fit],
    [t('Full screen'), click('full')],
  ]
  const canvas = [
    [jump ? t('Disable line jumps') : t('Enable line jumps'), click('jump'), 'Shift+J'],
    [grid ? t('Hide grid') : t('Show grid'), click('grid')],
    [t('Auto layout'), click('layout')],
  ]
  const text = [t('Edit text'), () => edit(item), 'Enter', !editable || multi]
  const reverse = () =>
    change(() => {
      const { from, to, start, end } = line
      Object.assign(line, {
        from: to, to: from, start: end, end: start,
        startOffset: line.endOffset, endOffset: line.startOffset,
      })
    })
  const edgeMenu = [
    text,
    [t('Reverse direction'), reverse, '', !editable],
    sub(
      t('Connector type'),
      [t('Elbow'), t('Straight'), t('Curve'), t('Brace')].map((label, i) => [
        label,
        () => applyStyle({ route: ['elbow', 'straight', 'curve', 'brace'][i] }),
      ]),
      !editable,
    ),
    sub(
      t('Arrow'),
      [t('One way'), t('Open arrow'), t('Two way'), t('No arrow')].map((label, i) => [
        label,
        () => applyStyle({ arrow: ['end', 'open', 'both', 'none'][i] }),
      ]),
      !editable,
    ),
    [line?.dash ? t('Solid') : t('Dashed'), click('dash'), '', !editable],
    [t('Reset connection points'), () => applyStyle({ start: undefined, end: undefined, startOffset: undefined, endOffset: undefined }), '', !editable],
    styles,
    '-',
    lockItem,
    removeItem,
  ]
  const nodeMenu = [
    ...copyItems,
    [t('Copy shape link'), () => copyLink(n)],
    removeItem,
    '-',
    text,
    [
      t('Apply and set as default'),
      () => {
        setDefaults(styleOf(n))
        hint(t('New shapes will use this style'))
      },
    ],
    styles,
    [
      t('Replace shape'),
      () =>
        shapeMenu(x, y, (type) => {
          if (editable)
            change(() =>
              picked().forEach((item) => {
                item.type = type
                delete item.src
                delete item.slice
              }),
            )
        }),
      '›',
      !editable,
    ],
    [t('Edit with AI'), creation],
    sub(t('Insert'), annotations, !editable || multi),
    n?.url &&
      /^https?:\/\//i.test(n.url) && [
        t('Open link'),
        () => window.open(n.url, '_blank', 'noopener,noreferrer'),
      ],
    layers,
    multi && alignment,
    multi && selectGroup,
    lockItem,
    all,
    '-',
    [t('Add to my shapes'), keepComponent],
    exports,
  ]
  const blank = [
    pasteItem,
    [t('Copy canvas link'), () => copyLink()],
    '-',
    ...view,
    '-',
    all,
    ...canvas,
    '-',
    ...insert,
    styles,
  ]
  return {
    context: n ? nodeMenu : line ? edgeMenu : blank,
    [t('File')]: [
      [t('New'), click('new')],
      [t('Save'), click('save'), 'Ctrl+S'],
      [t('Import JSON'), click('import')],
      ...['png', 'svg', 'json'].map((fmt) => [
        t('Export ') + fmt.toUpperCase(),
        () => exportFile(fmt).catch(() => hint(t('Export failed'))),
      ]),
    ],
    [t('Edit')]: [...undo, '-', ...copyItems, text, removeItem, styles],
    [t('Select')]: [
      all,
      [t('Deselect'), () => setMode('select'), 'Esc'],
      [
        t('Invert selection'),
        () => {
          choose(doc.nodes.filter((n) => !selection.has(n.id)).map((n) => n.id))
          render()
        },
      ],
    ],
    [t('View')]: [...view, [t('Toggle shapes'), click('left')], [t('Toggle assistant'), click('right')]],
    [t('Insert')]: [...insert, n && sub(t('Annotations'), annotations, !editable)],
    [t('Canvas')]: canvas,
    [t('Arrange')]: [layers, alignment, selectGroup, lockItem, canvas[2]],
  }
}
board.oncontextmenu = (e) => {
  e.preventDefault()
  if (!drag && e.button !== 2) openContext(e)
}
function openContext(e) {
  lastClick = {}
  if (!e.target.dataset.handle) selectHit(hit(e))
  if (mode !== 'select') {
    mode = 'select'
    board.classList.remove('link', 'hand')
    for (const id of ['select', 'hand', 'link']) $('#' + id).classList.toggle('active', id === mode)
  }
  render()
  const { clientX: x, clientY: y } = e
  menu(x, y, menuGroups(x, y, point(e)).context)
}
for (const title of [t('File'), t('Edit'), t('Select'), t('View'), t('Insert'), t('Canvas'), t('Arrange')]) {
  const btn = document.createElement('button')
  btn.textContent = title
  btn.onclick = () => {
    const { left, bottom } = btn.getBoundingClientRect()
    menu(left, bottom, menuGroups(left, bottom, point())[title])
  }
  $('#menus').append(btn)
}
window.onkeydown = (e) => {
  if ($('dialog[open]')) return
  const key = e.key.toLowerCase()
  const ctrl = e.ctrlKey || e.metaKey
  if (ctrl && key === 's') {
    e.preventDefault()
    if (e.target.matches('input,textarea,select')) e.target.blur()
    save()
    return
  }
  if (e.target.matches('input,textarea,select') || e.target.closest('.edit-progress')) return
  if (key === 'escape') {
    if (drag) cancelDrag()
    if (!popup.hidden) closeMenu()
    else setMode('select')
    return
  }
  if (drag) return
  if (!popup.hidden && key === 'enter') return
  closeMenu()
  if (ctrl && e.shiftKey && ['c', 'v'].includes(key)) {
    e.preventDefault()
    if (key === 'c' && current().length) style = styleOf(current()[0])
    if (key === 'v' && style) applyStyle(style)
    return
  }
  const shortcuts = {
    a: selectAll,
    c: () => copyNodes(),
    x: () => copyNodes(true),
    v: () => paste(clipboard, point()),
    l: lock,
    g: group,
    k: () => annotate('url', t('Link URL')),
    r: () => annotate('note', t('Shape note')),
    e: () =>
      inputText(
        t('Insert equation as text'),
        'x² + y² = r²',
        (value) => add('text', point(), null, { label: value }),
        300,
      ),
  }
  if (ctrl && e.altKey && key === 'm') {
    e.preventDefault()
    annotate('comment', t('Local comment'))
    return
  }
  if (ctrl && Object.hasOwn(shortcuts, key) && (!['r', 'k', 'l'].includes(key) || current().length)) {
    e.preventDefault()
    shortcuts[key]()
    return
  }
  const action = ctrl
    ? {
        d: 'copy',
        z: e.shiftKey ? 'redo' : 'undo',
        y: 'redo',
        b: 'bold',
        i: 'italic',
        u: 'underline',
      }[key]
    : e.altKey
      ? { '+': 'plus', '=': 'plus', '-': 'minus' }[key]
      : {
          i: 'img',
          t: 'text',
          v: 'select',
          l: 'link',
          h: 'hand',
          delete: 'delete',
          backspace: 'delete',
          j: e.shiftKey ? 'jump' : null,
        }[key]
  if (action) {
    e.preventDefault()
    $('#' + action).click()
    return
  }
  if (key === ' ') {
    e.preventDefault()
    space = true
  }
  if (key === 'enter' && current().length === 1) edit(current()[0])
}
window.onkeyup = (e) => {
  if (e.key === ' ') space = false
}
window.onblur = () => {
  space = false
  gestureStart = null
  if (drag) cancelDrag()
}

async function flush() {
  await save()
  return !dirty && !saving
}
$('#language').onclick = async () => {
  if (!isDemo && $('#generate').disabled) return hint(t('Finish the current drawing request first.'))
  await Promise.all([save(), saveZoom()])
  if (dirty || saving || editing) return
  if (input.value) {
    try {
      sessionStorage.setItem(draftKey, input.value)
    } catch {
      return hint(t('Copy or clear your unsent message before switching languages.'))
    }
  }
  changeLanguage()
}
$('#home').onclick = async () => {
  if (isDemo) {
    location.href = '/login'
    return
  }
  await Promise.all([save(), saveZoom()])
  if (!dirty && !saving) location.href = '/diagrams' + (parentFolder ? '?folder=' + parentFolder : '')
}
async function replace(next) {
  if (!valid(next)) return hint(t('Invalid file. Select an OpenProcesson JSON file.'))
  if (isDemo) {
    const before = structuredClone(doc)
    doc = structuredClone(next)
    choose([])
    commit(before)
    fit()
    return
  }
  if (!(await flush())) return
  try {
    const res = await fetch('/api/files', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        kind: 'doc',
        name: next.title,
        doc: next,
        parent: parentFolder,
        requestId: crypto.randomUUID(),
      }),
    })
    const result = await res.json()
    if (!res.ok) throw Error(result.message)
    location.href = '/editor/' + result.id
  } catch (err) {
    hint(err.message)
  }
}
$('#new').onclick = () => replace({ title: t('Untitled flowchart'), nodes: [], edges: [] })
$('#import').onclick = () => $('#file').click()
$('#file').onchange = async (e) => {
  const file = e.target.files[0]
  e.target.value = ''
  if (!file) return
  try {
    if (file.size > 2_000_000) throw Error()
    const data = JSON.parse(await file.text())
    if (!valid(data)) throw Error()
    replace(data)
  } catch {
    hint(t('Choose a valid OpenProcesson JSON file up to 2 MB.'))
  }
}
function download(blob, name) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 10000)
}
async function exportFile(format, graph = doc) {
  const name = doc.title + '.' + format
  if (format === 'json')
    return download(new Blob([JSON.stringify(graph)], { type: 'application/json' }), name)
  const { x, y, w, h } = bounds(graph)
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="${x} ${y} ${w} ${h}">${graph.canvasColor ? `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${graph.canvasColor}"/>` : ''}${drawing(false, graph)}</svg>`
  const blob = new Blob([svg], { type: 'image/svg+xml' })
  if (format === 'svg') return download(blob, name)
  const img = new Image()
  img.src = URL.createObjectURL(blob)
  try {
    await img.decode()
    const canvas = document.createElement('canvas')
    const ratio = Math.min(2, 6000 / Math.max(w, h))
    canvas.width = Math.ceil(w * ratio)
    canvas.height = Math.ceil(h * ratio)
    const ctx = canvas.getContext('2d')
    ctx.fillStyle = 'white'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
    const result = await new Promise((resolve) => canvas.toBlob(resolve))
    if (!result) throw Error()
    if (format === 'clipboard') {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': result })])
      hint(t('Image copied'))
    } else download(result, name)
  } finally {
    URL.revokeObjectURL(img.src)
  }
}
$('#export').onclick = () => ($('#exports').hidden = !$('#exports').hidden)
document.addEventListener('click', (e) => {
  if (e.target.dataset.format) exportFile(e.target.dataset.format).catch(() => hint(t('Could not export image')))
  if (e.target !== $('#export')) $('#exports').hidden = true
})
const styleControls = [...document.querySelectorAll('[data-prop]')]
for (const control of styleControls) {
  const key = control.dataset.prop
  if (control.tagName === 'SELECT' && !control.options.length) {
    for (const option of $('#' + key).options) control.append(option.cloneNode(true))
  }
  if (control.tagName === 'BUTTON') {
    control.onclick = () => applyStyle({ [key]: !current()[0]?.[key] })
    continue
  }
  if (key === 'fillOpacity') control.oninput = () => $('#fills output').value = control.value + '%'
  control.onchange = () => {
    if (!control.value || !control.checkValidity()) return updatePanels()
    let value = control.value
    if (control.type === 'number' || typeof appearance[key] === 'number') value = Number(value)
    if (key === 'fillOpacity') value = Number(value) / 100
    applyStyle({ [key]: value })
  }
}
$('#background').onchange = e => change(() => (doc.canvasColor = e.target.value))
$('#showGrid').onchange = () => $('#grid').click()
$('#showJump').onchange = () => $('#jump').click()

const input = $('#chat textarea')
const draftKey = 'assistantDraft:' + docPath
try {
  input.value = sessionStorage.getItem(draftKey) ?? ''
  sessionStorage.removeItem(draftKey)
} catch {
  // The editor also works without browser storage.
}
const messages = $('#messages')
const history = []
let lastScope
function updatePanels() {
  const items = current()
  const item = items[0]
  const scope = edge !== null ? t('1 connector selected') : selection.size ? t(selection.size === 1 ? '{0} shape selected' : '{0} shapes selected', selection.size) : t('Current canvas')
  $('#scope').textContent = scope
  $('#scope').classList.toggle('scoped', !!item)
  if (!isDemo) {
    $('#help').textContent = item ? t('Describe how to change the selection.') : t('Describe a change, or select shapes to edit just those.')
    const suggestionKey = item ? scope : doc.nodes.length ? 'existing' : 'empty'
    if (lastScope !== suggestionKey && !$('#welcome').hidden) {
      lastScope = suggestionKey
      const examples = item ? edge === null
        ? [t('Fill the selected shapes with light blue'), t('Shorten the text without changing its meaning'), t('Use one font size and make the text bold')]
        : [t('Make the connector dashed'), t('Add arrows to both ends')]
        : doc.nodes.length ? [t('Use consistent colors and fonts'), t('Check the flow and add error paths')]
          : [t('Draw a leave approval process'), t('Draw a flowchart from order to delivery')]
      $('#suggestions').replaceChildren(...examples.map(example => {
        const button = document.createElement('button')
        button.textContent = example
        button.onclick = () => {
          input.value = example
          input.focus()
        }
        return button
      }))
    }
  }
  if ($('#styles').hidden) return
  $('#styleScope').textContent = item && !canEdit() ? scope + t(' · Locked') : scope
  $('#pageStyle').hidden = !!item
  $('#itemStyle').hidden = !item
  $('#itemStyle').disabled = !canEdit()
  $('#background').value = doc.canvasColor || '#ffffff'
  $('#showGrid').checked = grid
  $('#showJump').checked = jump
  if (!item) return
  $('#geometry').hidden = $('#textPosition').hidden = edge !== null
  $('#fills').hidden = edge !== null || items.every(n => ['image', 'text'].includes(n.type))
  $('#lineOptions').hidden = edge === null
  const values = {
    ...appearance, boxWidth: width(item) * 2, boxHeight: height(item) * 2,
    ...itemPaint(item, doc.canvasColor),
    ...item, fillOpacity: Math.round((item.fillOpacity ?? 1) * 100),
  }
  for (const control of styleControls) {
    const key = control.dataset.prop
    if (control.tagName === 'BUTTON') {
      control.classList.toggle('active', !!values[key])
      control.setAttribute('aria-pressed', String(!!values[key]))
    } else if (control.type === 'number') {
      control.disabled = items.length > 1 && (key === 'x' || key === 'y')
      control.value = control.disabled || values[key] == null ? '' : Math.round(values[key])
    } else control.value = values[key]
  }
  $('#fills output').value = values.fillOpacity + '%'
}
function message(role, text) {
  const bubble = document.createElement('p')
  bubble.className = role
  bubble.textContent = text
  messages.append(bubble)
  messages.scrollTop = messages.scrollHeight
  return bubble
}
function editProgress() {
  const started = Date.now()
  const panel = document.createElement('div')
  panel.className = 'edit-progress running'
  panel.innerHTML = `<button type="button" aria-expanded="false" disabled>
      ${icon('spark')}${t('Drawing plan')}<time aria-hidden="true"></time><span>${t('Show more')}</span>
    </button>
    <div class="thinking" role="region" aria-label="${t('Full drawing plan')}" tabindex="0" hidden></div>
    <div class="plan"></div><div class="stage" role="status"></div>`
  const toggle = panel.querySelector('button')
  const thinking = panel.querySelector('.thinking')
  const content = document.createTextNode('')
  thinking.append(content)
  const plan = panel.querySelector('.plan')
  const stage = panel.querySelector('.stage')
  const time = panel.querySelector('time')
  let manuallyToggled = false
  function setExpanded(open) {
    toggle.setAttribute('aria-expanded', String(open))
    toggle.querySelector('span').textContent = open ? t('Collapse') : t('Show more')
    thinking.hidden = !open
    plan.hidden = !open
  }
  toggle.onclick = () => {
    manuallyToggled = true
    const open = toggle.getAttribute('aria-expanded') !== 'true'
    setExpanded(open)
    if (open) panel.scrollIntoView({ block: 'nearest' })
  }
  const timer = setInterval(() => {
    time.textContent = Math.floor((Date.now() - started) / 1000) + t(' s')
  }, 1000)
  messages.append(panel)
  function appendThinking(text) {
    const follow = !thinking.hidden && thinking.scrollHeight - thinking.clientHeight - thinking.scrollTop < 24
    content.appendData(text)
    toggle.disabled = false
    if (follow) thinking.scrollTop = thinking.scrollHeight
  }
  function update(status, text) {
    const atBottom = messages.scrollHeight - messages.clientHeight - messages.scrollTop < 40
    if (text) {
      // When only a drawing plan is available, preview it as it streams in.
      if (toggle.disabled) setExpanded(true)
      toggle.disabled = false
      plan.textContent = text
    }
    if (stage.textContent !== status) stage.textContent = status
    if (atBottom) messages.scrollTop = messages.scrollHeight
  }
  update(t('Reading canvas'))
  messages.scrollTop = messages.scrollHeight
  function finish() {
    clearInterval(timer)
    if (!content.length && !plan.textContent) return panel.remove()
    if (!manuallyToggled) setExpanded(false)
    panel.classList.remove('running')
    stage.remove()
  }
  return { update, appendThinking, finish }
}
async function readEdit(res, progress) {
  if (!res.headers.get('content-type')?.startsWith('application/x-ndjson')) {
    const data = await res.json()
    if (!res.ok) throw Error(data.message)
    return data
  }
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader()
  let buffer = ''
  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) throw Error(t('Lost connection to the assistant. Send again.'))
      const lines = (buffer + value).split('\n')
      buffer = lines.pop()
      for (const line of lines) {
        const event = JSON.parse(line)
        if (event.type === 'error') throw Error(event.message)
        if (event.type === 'result') return event
        if (event.type === 'thinking') progress.appendThinking(event.text)
        if (event.type === 'progress') progress.update(event.status, event.plan)
      }
    }
  } finally {
    reader.releaseLock()
  }
}
input.onkeydown = e => {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
    e.preventDefault()
    $('#chat form').requestSubmit()
  }
}
$('#chat form').onsubmit = async e => {
  e.preventDefault()
  if (isDemo) return hint(t('Sign in to use the AI assistant and connect MCP agents.'))
  const prompt = input.value.trim()
  const btn = $('#generate')
  if (!prompt || btn.disabled) return
  if (current().length && !canEdit()) return hint(t('Unlock the selected shapes or connector first.'))
  const ids = [...selection]
  const line = edge
  const edgeCount = doc.edges.length
  const before = JSON.stringify(doc)
  const changed = () => drag || editing || conflict || line !== edge ||
    ids.length !== selection.size || ids.some(id => !selection.has(id)) || before !== JSON.stringify(doc)
  btn.disabled = true
  input.value = ''
  $('#welcome').hidden = true
  message('user', prompt)
  const progress = editProgress()
  try {
    if (!(await flush()) || changed()) throw Error(t('The canvas or selection changed. Review and send again.'))
    const base = version
    const res = await fetch(docPath + '/edit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/x-ndjson' },
      body: JSON.stringify({ version: base, prompt, selection: ids, edge: line, history, includeThinking: true }),
    })
    const data = await readEdit(res, progress)
    if (changed() || base !== version || saving || dirty) throw Error(t('The canvas or selection changed. Send again.'))
    if (!valid(data.doc)) throw Error(t('Could not apply changes. Rephrase your request.'))
    const updated = JSON.stringify(data.doc) !== before
    if (updated) {
      progress.update(t('Applying and saving changes'))
      const fitDrawing = !ids.length && line === null && data.doc.nodes.length !== doc.nodes.length
      snapshot = true
      change(() => {
        doc = data.doc
        choose(ids.filter(id => node(id)))
        if (line !== null && doc.edges.length === edgeCount) edge = line
      })
      if (fitDrawing) fit()
      await save()
    }
    const reply = data.reply || (updated ? t('Canvas updated.') : t('No changes to the canvas.'))
    history.push({ role: 'user', content: prompt }, { role: 'assistant', content: reply })
    if (history.length > 6) history.splice(0, 2)
    if (updated && (conflict || dirty)) {
      message('error', t('Changes applied locally. Saving failed. Check the save status above.'))
    } else message('answer', reply)
  } catch (error) {
    message('error', error instanceof TypeError ? t('Lost connection to the assistant. Send again.') : error.message)
    if (!input.value) input.value = prompt
  } finally {
    progress.finish()
    btn.disabled = false
    messages.scrollTop = messages.scrollHeight
  }
}

function setupDemoMode() {
  $('#home').title = $('#home').ariaLabel = t('Sign in')
  $('#resetDemo').hidden = false
  $('#githubLink').hidden = false
  $('#signInLink').hidden = false
  $('#resetDemo').onclick = async () => {
    try {
      const res = await fetch('/api/demo')
      if (!res.ok) throw Error()
      const data = await res.json()
      if (!valid(data.doc)) throw Error()
      try {
        localStorage.removeItem(demoStorageKey)
      } catch {}
      replace(data.doc)
      hint(t('Demo reset'))
    } catch {
      hint(t('Could not load. Refresh.'))
    }
  }
  $('#welcome h2').textContent = t('Interactive demo')
  $('#help').textContent = t('Drag shapes, double-click text, import Mermaid, and export PNG/SVG/JSON right here. Sign in to save to your workspace, use the AI assistant, or connect an MCP agent.')
  const cta = document.createElement('a')
  cta.className = 'demo-cta'
  cta.href = '/login'
  cta.textContent = t('Sign in to save & connect MCP')
  $('#suggestions').replaceChildren(cta)
  input.disabled = true
  input.placeholder = t('Sign in to use the AI assistant…')
  $('#generate').disabled = true
}

try {
  document.body.inert = true
  if (isDemo) {
    setupDemoMode()
    let initial = null
    try {
      const stored = localStorage.getItem(demoStorageKey)
      if (stored) {
        const parsed = JSON.parse(stored)
        if (valid(parsed)) initial = parsed
      }
    } catch {}
    if (!initial) {
      const res = await fetch('/api/demo')
      if (!res.ok) throw Error()
      const data = await res.json()
      if (!valid(data.doc)) throw Error()
      initial = data.doc
    }
    doc = initial
    savedContent = JSON.stringify(doc)
    $('#save').textContent = t('Demo · Saved locally')
    document.body.inert = false
    centerDrawing()
    locate()
    observeBoardSize()
    showComponents()
  } else {
    const res = await fetch(docPath + (docId ? '?open=1' : ''))
    if (!res.ok) throw Error()
    const data = await res.json()
    version = data.version
    parentFolder = data.parent
    delay = data.delay || 2000
    if (data.doc) {
      if (!valid(data.doc)) throw Error()
      doc = data.doc
      savedContent = JSON.stringify(doc)
    }
    $('#save').textContent = data.doc ? t('☑ All changes saved') : t('Example · Click to save')
    if (!data.doc) queueSave()
    document.body.inert = false
    centerDrawing(data.zoom)
    locate()
    observeBoardSize()
    loadComponents().catch((err) => hint(err.message))
  }
} catch {
  $('#save').textContent = t('Could not load. Refresh.')
  document.body.inert = false
  $('main').inert = true
  $('nav').inert = true
  $('header').inert = true
}
