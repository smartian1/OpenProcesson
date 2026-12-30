import { t } from './locale.js'
import { titleShapes } from './architecture.js'

const participantSize = 18
const stepSize = 16
const columnGap = 64
const participantStyle = { color: '#F0F6FF', stroke: '#8DADE6', ink: '#184D9C', weight: 1.5, size: participantSize, bold: true }
const noteStyle = { color: '#FFF9ED', stroke: '#DBA13F', ink: '#8F4B05', size: stepSize, textPadding: 18 }

function requireSequence(condition, message) {
  if (!condition) throw Object.assign(new Error(message), { expected: true })
}

function labelText(input, max, lines, field) {
  requireSequence(typeof input === 'string' && input.length <= max, field + t(' has invalid text. Shorten the label.'))
  const label = input.trim().replace(/\r\n|[\r\u2028\u2029]/g, '\n')
  requireSequence(label && label.split('\n').length <= lines,
    field + t(' requires nonempty text of at most ') + lines + t(' lines'))
  return label
}

// Match the editor's conservative character-count wrapping for node labels.
function textWidth(label, size) {
  return Math.max(...label.split('\n').map(line => Array.from(line).length)) * size
}

export function buildSequence(input, limit = 100) {
  requireSequence(input && typeof input === 'object' && !Array.isArray(input), t('Invalid sequence diagram format'))
  const { participants, steps } = input
  const title = labelText(input.title, 100, 1, t('Sequence diagram title'))
  requireSequence(Array.isArray(participants) && participants.length >= 2, t('Sequence diagrams require at least two participants.'))
  requireSequence(Array.isArray(steps) && steps.length > 0, t('Sequence diagrams require at least one step.'))

  const budget = Math.min(limit, 500)
  const tooMany = t('Sequence diagrams can add up to {0} shapes. Reduce participants or steps.', budget)
  let nodeCount = 2 + participants.length * 2 + steps.length
  requireSequence(nodeCount <= budget, tooMany)
  const index = new Map()
  const columns = participants.map((participant, i) => {
    const id = participant?.id
    requireSequence(typeof id === 'string' && /^[a-z0-9_-]{1,64}$/i.test(id) && !index.has(id),
      t('Sequence participant {0} has an invalid or duplicate ID.', i + 1))
    index.set(id, i)
    const label = labelText(participant.label, 300, 2, t('Sequence participant {0}', i + 1))
    const headerWidth = Math.max(152, textWidth(label, participantSize) + 36)
    return { label, headerWidth, halfWidth: headerWidth / 2, constraints: [], x: 0 }
  })

  const rows = steps.map((step, i) => {
    const field = t('Sequence step {0}', i + 1)
    const kind = step?.kind
    requireSequence(['message', 'note', 'span'].includes(kind), field + t(' has an invalid type'))
    const isMessage = kind === 'message'
    const label = labelText(step.label, isMessage ? 100 : 300, isMessage ? 1 : 2, field)
    const width = textWidth(label, stepSize)
    if (kind === 'note') {
      const on = index.get(step.on)
      requireSequence(on !== undefined, field + t(' references an unknown participant'))
      const noteWidth = Math.max(144, width + 48)
      columns[on].halfWidth = Math.max(columns[on].halfWidth, noteWidth / 2)
      return { kind, on, label, w: noteWidth }
    }

    const from = index.get(step.from)
    const to = index.get(step.to)
    requireSequence(from !== undefined && to !== undefined, field + t(' references an unknown participant'))
    requireSequence(from !== to, field + t(' must start and end at different participants'))
    const left = Math.min(from, to)
    const right = Math.max(from, to)
    const constraint = { left, width, isMessage }
    columns[right].constraints.push(constraint)
    if (isMessage) {
      requireSequence(step.style === undefined || ['solid', 'dash', 'async'].includes(step.style),
        field + t(' has an invalid message style'))
      nodeCount++
      requireSequence(nodeCount <= budget, tooMany)
      return { kind, from, to, label, style: step.style }
    }
    return { kind, left, right, label }
  })

  // Expand only the columns needed by a long message or spanning caption.
  for (let i = 1; i < columns.length; i++) {
    const column = columns[i]
    const previous = columns[i - 1]
    column.x = previous.x + previous.halfWidth + columnGap + column.halfWidth
    for (const { left, width, isMessage } of column.constraints) {
      const start = columns[left]
      const distance = isMessage ? width + 54 : width + 48 - start.halfWidth - column.halfWidth
      column.x = Math.max(column.x, start.x + distance)
    }
  }
  const last = columns.at(-1)
  const mid = (last.x + last.halfWidth - columns[0].halfWidth) / 2
  for (const column of columns) column.x -= mid

  const nodes = []
  const edges = []
  function shape(type, label, x, y, boxWidth, boxHeight, style = {}) {
    const id = 'a' + (nodes.length + 1)
    nodes.push({ id, type, label, x, y, boxWidth, boxHeight, color: '#FFFFFF', font: 'Arial', ...style })
    return id
  }
  function activation(x, y) {
    return shape('box', '', x, y, 10, 26, { color: '#DCE8FC', stroke: '#8DADE6', weight: 1 })
  }
  for (const { type, label, x, y, boxWidth, boxHeight, ...style } of titleShapes(title, columns[0].x - columns[0].headerWidth / 2, 0, 28)) {
    shape(type, label, x, y, boxWidth, boxHeight, style)
  }
  const headers = columns.map(({ label, x, headerWidth }) =>
    shape('rect', label, x, 66, headerWidth, 56, participantStyle))
  let top = 108
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]
    if (row.kind === 'message') {
      const y = top + 30
      const asynchronous = row.style === 'async'
      edges.push({ from: activation(columns[row.from].x, y), to: activation(columns[row.to].x, y), label: row.label,
        route: 'straight', arrow: asynchronous ? 'open' : 'end', dash: row.style === 'dash', verticalAlign: 'top',
        stroke: asynchronous ? '#067B60' : '#295DC4', ink: asynchronous ? '#067B60' : '#1D458B',
        weight: 2, size: stepSize, font: 'Arial' })
      top += 48
      continue
    }
    if (row.kind === 'note') {
      const notes = []
      for (let j = i; rows[j]?.kind === 'note'; j++) {
        const { on, label, w } = rows[j]
        const x = columns[on].x
        if (notes.some(n => Math.abs(n.x - x) < (n.w + w) / 2 + 16)) break
        notes.push({ label, x, w, h: label.includes('\n') ? 58 : 44 })
      }
      const height = Math.max(...notes.map(n => n.h))
      for (const { label, x, w, h } of notes) shape('note', label, x, top + height / 2, w, h, noteStyle)
      top += height + 8
      i += notes.length - 1
      continue
    }
    const h = row.label.includes('\n') ? 58 : 44
    const start = columns[row.left]
    const end = columns[row.right]
    const left = start.x - start.halfWidth
    const right = end.x + end.halfWidth
    requireSequence(right - left <= 10000, t('Phase banner too wide. Shorten the span or text.'))
    shape('rect', row.label, (left + right) / 2, top + h / 2, right - left, h,
      { ...noteStyle, bold: true, color: '#E8F0FF', stroke: '#B3C9EE', ink: '#184D9C' })
    top += h + 8
  }
  const lifelines = columns.map(({ x }, i) => ({
    from: headers[i], to: shape('text', '', x, top + 14, 2, 2), label: '', route: 'straight',
    arrow: 'none', dash: true, stroke: '#A6B5CE', weight: 1,
  }))
  return { title, nodes, edges: lifelines.concat(edges) }
}
