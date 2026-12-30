import { t } from './locale.js'
import { layers } from '../public/graph.js'
import { width, height, laneDividers } from '../public/routing.js'
import { check } from './store.js'
import { titleShapes } from './architecture.js'
import { laneRoutes } from './lane-routes.js'

const taskStyles: Record<string, any> = {
  rect: { color: '#F5F8FF', stroke: '#8DADE6', ink: '#142F55' },
  diamond: { color: '#FFF9ED', stroke: '#DBA13F', ink: '#8F4B05' },
  pill: { color: '#EAF6F1', stroke: '#5BAE93', ink: '#0B5E4A' },
}
const connector = { stroke: '#295DC4', ink: '#295DC4', weight: 2, size: 15, font: 'Arial', bold: true }

// Compile a new chart through the same membership and layout checks used
// when converting an existing flow. Give the headers and tasks disjoint IDs.
export function buildSwimlane(input: any, limit: number) {
  const { title, direction, lanes, nodes, edges } = input ?? {}
  check(typeof title === 'string' && title.trim() && title.length <= 100, t('Invalid swimlane title'))
  check(direction === 'horizontal' || direction === 'vertical', t('Invalid swimlane direction'))
  check(Array.isArray(lanes) && Array.isArray(nodes) && Array.isArray(edges), t('Invalid swimlane format'))
  check(nodes.length + 2 * lanes.length + 2 <= Math.min(limit, 500) && edges.length <= 1500, t('Swimlane diagram exceeds size limits.'))
  const tasks = new Map<string, any>()
  for (const step of nodes) {
    check(typeof step?.id === 'string' && /^[\w-]{1,64}$/.test(step.id) && !tasks.has(step.id), t('Invalid or duplicate swimlane step ID'))
    const { id, label, type = 'rect' } = step
    check(['rect', 'diamond', 'pill'].includes(type) && typeof label === 'string' &&
      label.trim() && label.length <= 300, t('Invalid step type or text'))
    const decision = type === 'diamond'
    tasks.set(id, {
      id: 'a' + (2 * lanes.length + tasks.size), label: label.trim(), type,
      ...taskStyles[type], weight: 1.5, font: 'Arial', size: 16, bold: true,
      boxWidth: Math.max(decision ? 192 : 160, label.length * (decision ? 27 : 16) + 32),
    })
  }
  const links = edges.map(edge => {
    const from = tasks.get(edge?.from)
    const to = tasks.get(edge?.to)
    check(from && to && from !== to, t('Invalid swimlane connector endpoints'))
    const label = edge.label ?? ''
    check(typeof label === 'string' && label.length <= 100, t('Invalid swimlane connector text'))
    return { from, to, label }
  })
  const vertical = direction === 'vertical'
  const connections = links.map(({ from, to, label }) => ({ from: from.id, to: to.id, label }))
  // Leave visible line and arrowhead on both sides of an edge caption.
  const gap = Math.max(72, ...connections.map(edge => edge.label.length * 15 + 44))
  const { nodes: positions, addNodes, ports, returns } = arrangeLanes(lanes, tasks, connections, vertical, gap)
  for (const { id, x, y } of positions) Object.assign(tasks.get(id), { x, y })
  const headers = addNodes.map(({ x, y, boxWidth, boxHeight }) => ({ left: x - boxWidth / 2, top: y - boxHeight / 2 }))
  const heading = titleShapes(title.trim(), Math.min(...headers.map(box => box.left)), Math.min(...headers.map(box => box.top)) - 44, 28)
    .map((shape, i) => ({ id: 'a' + (2 * lanes.length + tasks.size + i), ...shape }))
  const styled = connections.map((edge, i) => ({
    ...edge, ...ports[i], ...connector,
    // Work sent back is dashed, so it reads apart from the main flow.
    ...(returns.has(i) && { dash: true, stroke: '#C53A4C', ink: '#B4263D' }),
  }))
  return { title, nodes: [...addNodes, ...tasks.values(), ...heading], edges: styled }
}

// The model supplies membership only. Keep the original nodes and connections,
// including loops, edge labels and any metadata the model cannot see.
export function arrangeLanes(lanes: any, nodes: Map<string, any>, edges: any[], vertical: boolean, gap = 72) {
  check(Array.isArray(lanes) && lanes.length > 0 && lanes.length <= nodes.size, t('Invalid lane count. Specify the participants.'))
  const membership = new Map<string, number>()
  for (const [index, lane] of lanes.entries()) {
    check(typeof lane?.label === 'string' && lane.label.trim() && lane.label.length <= 300 &&
      Array.isArray(lane.nodes) && lane.nodes.length, t('Each lane requires a role and steps.'))
    for (const id of lane.nodes) {
      check(nodes.has(id) && !membership.has(id), t('A step is duplicated or missing from a lane. Reassign steps.'))
      membership.set(id, index)
    }
  }
  check(membership.size === nodes.size, t('Assign an owner to every step.'))

  const byId = new Map([...nodes].map(([alias, node]) => [node.id, { id: node.id, alias, node }]))
  const tasks = layers({ nodes: [...nodes.values()], edges }).flat().map(id => byId.get(id)!)
  const columnWidths = vertical ? lanes.map(lane => lane.label.length * 18 + 32) : []
  const cellWidth = Math.max(224, ...columnWidths, ...tasks.map(t => width(t.node) * 2 + gap))
  const cellHeight = Math.max(144, ...tasks.map(t => height(t.node) * 2 + 72))
  // Align successive handoffs across lanes. Start a new column on a repeat
  // or a return to an earlier lane so steps cannot cover one another.
  const rank = new Map(tasks.map((task, i) => [task.id, i]))
  const returns = new Set<number>()
  // Keep consecutive return endpoints apart. Other handoffs can share a row
  // with a loop endpoint because laneRoutes assigns their ports independently.
  const looped = new Set<string>()
  edges.forEach(({ from, to }, i) => {
    if (rank.get(from)! < rank.get(to)!) return
    returns.add(i)
    looped.add(from)
    looped.add(to)
  })
  let previous: { id: string; lane: number }
  const rowHeights: number[] = []
  const cells = tasks.map(task => {
    const lane = membership.get(task.alias)!
    if (!previous || lane <= previous.lane || (looped.has(task.id) && looped.has(previous.id))) rowHeights.push(0)
    const step = rowHeights.length - 1
    rowHeights[step] = Math.max(rowHeights[step], height(task.node) * 2 + 72)
    previous = { id: task.id, lane }
    return { id: task.alias, lane, step }
  })
  // Reserve space once per gap, even when several lanes need clearance.
  const extraGaps = new Set<number>()
  if (vertical) {
    edges.forEach(({ from, to, label }, i) => {
      const a = cells[rank.get(from)!]
      const b = cells[rank.get(to)!]
      if (returns.has(i) && b.step === 0) extraGaps.add(0)
      if (label && a.lane === b.lane && Math.abs(a.step - b.step) === 1) {
        extraGaps.add(Math.max(a.step, b.step))
      }
    })
  }
  // Extra clearance must fit inside the editor's lane size limit.
  const maxSpan = 10000
  const remaining = Math.max(0, maxSpan - rowHeights.reduce((sum, h) => sum + h, 0))
  const clearance = extraGaps.size ? Math.min(24, Math.floor(remaining / extraGaps.size)) : 0
  let totalHeight = 0
  const centers = rowHeights.map((h, step) => {
    if (extraGaps.has(step)) totalHeight += clearance
    totalHeight += h
    return totalHeight - h / 2 - rowHeights[0] / 2
  })
  const positions = cells.map(({ id, lane, step }) => ({
    id,
    x: (vertical ? lane : step) * cellWidth,
    y: vertical ? centers[step] : lane * cellHeight,
  }))
  const count = rowHeights.length
  const span = vertical ? totalHeight : count * cellWidth
  check(span <= maxSpan, t('Lane too long. Reduce the steps or split the flow.'))
  const header = vertical ? 64 : Math.max(124, ...lanes.map(lane => lane.label.length * 18 + 32))
  const addNodes = lanes.flatMap(({ label }, index) => {
    const x = (vertical ? index : (count - 1) / 2) * cellWidth
    const y = vertical ? (span - rowHeights[0]) / 2 : index * cellHeight
    return [
      {
        id: 'a' + (index * 2), type: 'box', label: '', x, y, behind: true,
        boxWidth: vertical ? cellWidth : span, boxHeight: vertical ? span : cellHeight,
        color: index % 2 ? '#F5F8FE' : '#FFFFFF', stroke: '#C3D5F1', weight: 1,
      },
      {
        id: 'a' + (index * 2 + 1), type: 'box', label: label.trim(),
        x: vertical ? x : -(header + cellWidth) / 2, y: vertical ? -(header + rowHeights[0]) / 2 : y,
        boxWidth: vertical ? cellWidth : header, boxHeight: vertical ? header : cellHeight,
        color: '#204FA7', ink: '#FFFFFF', stroke: '#C3D5F1', weight: 1, bold: true, size: 18, font: 'Arial',
      },
    ]
  })
  const placed = positions.map(({ id, x, y }) => ({ ...nodes.get(id), x, y }))
  return { nodes: positions, addNodes, returns, ports: laneRoutes(placed, edges, returns, laneDividers(addNodes)) }
}
