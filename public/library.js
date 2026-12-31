import zh from './zh.js'
import { t } from './locale.js'
import { categories, categoryGroups } from './shapes.js'
import { shapes, outline } from './graph.js'
import { width, height } from './routing.js'

const $ = selector => document.querySelector(selector)
const workspace = $('meta[name=workspace]')?.content || ''
const groupKey = 'shapeGroups:' + workspace
const themeKey = 'shapeTheme:' + workspace
const initial = {
  'Basic shapes': categories['Basic shapes'].slice(0, 20),
  'Flowchart': categories['Flowchart'],
  'Pools / lanes': categories['Pools / lanes'],
}
const themes = [
  ['Simple', '#ffffff', '#283541', '#263446'],
  ['Ink', '#30343b', '#191c21', '#ffffff'],
  ['Coral', '#ffe2db', '#be5a47', '#72332a'],
  ['Vermilion', '#cf5945', '#ab402e', '#ffffff'],
  ['Apricot', '#fff0c5', '#c18916', '#66470a'],
  ['Amber', '#f9c246', '#c08017', '#422800'],
  ['Bamboo', '#e0f5e9', '#34936a', '#1b5640'],
  ['Jade', '#25855c', '#1a6949', '#ffffff'],
  ['Sea salt', '#d5f3f5', '#248e9f', '#185361'],
  ['Lake', '#208097', '#13667a', '#ffffff'],
  ['Sky', '#d7ebff', '#3984d5', '#194977'],
  ['Cobalt', '#2378ce', '#145ba6', '#ffffff'],
  ['Lilac', '#ede3ff', '#9266cd', '#543488'],
  ['Violet', '#8354bf', '#643ca2', '#ffffff'],
  ['Mist', '#ebeff5', '#808da3', '#364761'],
  ['Indigo', '#49577a', '#32405f', '#ffffff'],
]
function loadGroups() {
  try {
    const saved = JSON.parse(localStorage.getItem(groupKey))
    if (saved) {
      // Older workspaces used the Chinese display names as storage keys.
      return Object.fromEntries(Object.entries(categories).map(([title, types]) => {
        const enabled = saved[title] ?? saved[zh[title]]
        return [title, types.filter(type => Array.isArray(enabled) && enabled.includes(type))]
      }))
    }
  } catch {
    // Browser storage can be unavailable in private mode.
  }
  return initial
}
function thumbnail(type, style) {
  const node = { type }
  const w = type === 'text' ? 36 : width(node) + 6
  const h = height(node) + 6
  const fill = style.color || (type === 'note' ? '#fff3b8' : '#ffffff')
  const stroke = style.stroke || (type === 'note' && !style.color ? '#795f21' : '#303844')
  const content = type === 'text'
    ? '<text y="22" text-anchor="middle" fill="' + (style.ink === '#ffffff' ? stroke : style.ink || stroke) + '" stroke="none" font-family="serif" font-size="64" font-weight="bold">T</text>'
    : outline(node)
  const ratio = Math.max(w / 16, h / 14)
  const scaleY = ['box', 'rect', 'pill', 'note', 'hex', 'paper', 'input', 'sub', 'db', 'delay',
    'manual', 'card', 'stored', 'disk', 'internal', 'display', 'tape', 'manualInput'].includes(type)
    ? 1.48 : 1
  return `<svg viewBox="${-w} ${-h} ${w * 2} ${h * 2}" fill="${fill}" stroke="${stroke}"
    stroke-width="${ratio * (style.weight || 1.6)}" stroke-linejoin="round"
    stroke-dasharray="${style.dash ? ratio * 3 + ' ' + ratio * 2 : 'none'}"><g transform="scale(1 ${scaleY})">${content}</g></svg>`
}
function themePreview([name, color, stroke, ink]) {
  return `<svg viewBox="0 0 104 76" aria-hidden="true" fill="${color}" stroke="${stroke}" stroke-width="1.5">
    <path d="M35 16H69M63 12L69 16L63 20M85 27V38H19V45M15 41L19 45L23 41M35 58H69M63 54L69 58L63 62" fill="none"/>
    <rect x="3" y="5" width="32" height="22" rx="11"/><rect x="69" y="5" width="32" height="22" rx="4"/>
    <path d="M3 58L19 46L35 58L19 70Z"/><rect x="69" y="47" width="32" height="22" rx="11"/>
    <path stroke="${ink}" stroke-width="2.5" stroke-linecap="round" d="M13 16H25M78 13H92M78 19H88M14 58H24M79 58H91"/>
  </svg><span>${t(name)}</span>`
}

export function initLibrary({ add, setDefaults, show, hint }) {
  let groups = loadGroups()
  let style = {}
  const manager = $('#shapeManager')
  let draft
  let selected

  function tab(id) {
    show()
    for (const [key, panel] of Object.entries({ catalog: 'catalogPanel', themes: 'themeList', mine: 'savedShapes' })) {
      $('#' + key).classList.toggle('current', key === id)
      $('#' + panel).hidden = key !== id
    }
    $('#more').hidden = id !== 'catalog'
    $('.panelScroll').scrollTop = 0
  }
  for (const id of ['catalog', 'themes', 'mine']) $('#' + id).onclick = () => tab(id)
  $('#components').onclick = () => tab('mine')

  function renderGroups() {
    const list = $('#shapes')
    const query = $('#search').value.trim().toLowerCase()
    const collapsed = new Set([...list.querySelectorAll('details:not([open])')].map(d => d.dataset.category))
    list.replaceChildren()
    for (const [title, types] of Object.entries(query ? categories : groups)) {
      const matches = types.filter(type => (t(title) + shapes[type] + type).toLowerCase().includes(query))
      if (!matches.length) continue
      const section = document.createElement('details')
      section.dataset.category = title
      section.open = !!query || !collapsed.has(title)
      const summary = document.createElement('summary')
      summary.textContent = t(title)
      const grid = document.createElement('div')
      for (const type of matches) {
        const btn = document.createElement('button')
        btn.draggable = true
        btn.title = shapes[type]
        btn.setAttribute('aria-label', btn.title)
        btn.innerHTML = thumbnail(type, style)
        btn.onclick = () => add(type)
        btn.ondragstart = e => e.dataTransfer.setData('application/x-openprocesson', type)
        grid.append(btn)
      }
      section.append(summary, grid)
      list.append(section)
    }
    if (!list.childElementCount) list.textContent = query ? t('No matching shapes') : t('Choose “More shapes” to add shapes')
  }
  $('#search').oninput = renderGroups
  renderGroups()

  function chooseStyle(next, active) {
    style = next
    try {
      if (active) localStorage.setItem(themeKey, active.dataset.theme)
      else localStorage.removeItem(themeKey)
    } catch {
      // The active style still applies when storage is unavailable.
    }
    for (const btn of $('#themeList').children) btn.setAttribute('aria-pressed', String(btn === active))
    renderGroups()
  }
  let savedTheme
  try {
    savedTheme = localStorage.getItem(themeKey)
  } catch {
    // Use the initial palette when storage is unavailable.
  }
  for (const theme of themes) {
    const [name, color, stroke, ink] = theme
    const btn = document.createElement('button')
    btn.dataset.theme = name
    btn.innerHTML = themePreview(theme)
    btn.title = t('Apply ') + t(name) + t(' to the library and new shapes')
    btn.setAttribute('aria-pressed', String(name === 'Simple'))
    function activate() {
      const next = { color, stroke, ink }
      setDefaults(next)
      chooseStyle(next, btn)
    }
    btn.onclick = () => {
      activate()
      tab('catalog')
      hint(t('Theme changed to “') + t(name) + t('”'))
    }
    $('#themeList').append(btn)
    if (savedTheme === name || savedTheme === zh[name]) activate()
  }

  function preview(title) {
    selected = title
    $('#categoryName').textContent = t(title)
    for (const row of $('#categories').children) {
      const children = categoryGroups[row.dataset.title] || [row.dataset.title]
      const count = children.reduce((total, child) => total + (draft[child]?.length || 0), 0)
      const size = children.reduce((total, child) => total + categories[child].length, 0)
      row.classList.toggle('active', row.dataset.title === title)
      const check = row.querySelector('input')
      check.checked = count === size
      check.indeterminate = count > 0 && count < size
    }
    const panel = $('#symbols')
    panel.replaceChildren()
    for (const type of categories[title]) {
      const btn = document.createElement('button')
      const enabled = draft[title]?.includes(type)
      btn.setAttribute('aria-pressed', String(!!enabled))
      btn.title = (enabled ? t('Remove ') : t('Add ')) + shapes[type]
      btn.innerHTML = thumbnail(type, style) + '<span>' + shapes[type] + '</span>'
      btn.onclick = () => {
        const types = new Set(draft[title])
        if (enabled) types.delete(type)
        else types.add(type)
        draft[title] = categories[title].filter(t => types.has(t))
        preview(title)
      }
      panel.append(btn)
    }
  }
  function categoryRow(title, nested) {
    const children = categoryGroups[title] || [title]
    const row = document.createElement('div')
    row.dataset.title = title
    if (nested) row.classList.add('nested')
    const box = document.createElement('input')
    box.type = 'checkbox'
    box.setAttribute('aria-label', t(title))
    box.onchange = () => {
      for (const child of children) draft[child] = box.checked ? [...categories[child]] : []
      preview(children[0])
    }
    const btn = document.createElement('button')
    btn.textContent = t(title)
    btn.onclick = () => preview(children[0])
    row.append(box, btn)
    $('#categories').append(row)
  }
  for (const title of Object.keys(categories)) {
    const parent = Object.entries(categoryGroups).find(([, children]) => children.includes(title))
    if (parent && parent[1][0] === title) categoryRow(parent[0], false)
    categoryRow(title, !!parent)
  }
  $('#more').onclick = () => {
    draft = structuredClone(groups)
    preview(selected || Object.keys(categories)[0])
    manager.showModal()
  }
  $('#resetShapes').onclick = () => {
    draft = structuredClone(initial)
    preview(selected)
  }
  $('#cancelShapes').onclick = $('#dismissManager').onclick = () => manager.close()
  $('#confirmShapes').onclick = () => {
    groups = draft
    try {
      localStorage.setItem(groupKey, JSON.stringify(groups))
    } catch {
      hint(t('Shape preferences apply only to this session.'))
    }
    $('#search').value = ''
    renderGroups()
    manager.close()
  }
  return { chooseStyle, tab }
}
