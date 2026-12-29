import test from 'node:test'
import { categories } from '../public/shapes.js'
import { width, height } from '../public/routing.js'
import assert from 'node:assert/strict'
import { layout, sequence, valid, mermaidFlow, shapes, outline } from '../public/graph.js'

test('Accept Chinese separators and arrows in offline flows', () => {
  const doc = sequence('开始 → 申请，审核 -> 结束')
  assert.equal(valid(doc), true)
  assert.deepEqual(
    doc.nodes.map((n) => n.label),
    ['开始', '申请', '审核', '结束'],
  )
  assert.equal(doc.edges.length, 3)
  assert.throws(() => sequence('单一步骤'))
})

test('Reject dangling edges, duplicate IDs and invalid coordinates on import', () => {
  const doc = sequence('申请→审批')
  doc.edges[0].to = 'missing'
  assert.equal(valid(doc), false)
  doc.edges = []
  doc.nodes[1].id = doc.nodes[0].id
  assert.equal(valid(doc), false)
  doc.nodes[1].id = 'new'
  doc.nodes[0].x = Infinity
  assert.equal(valid(doc), false)
})

test('Lay out branches side by side and preserve cycles deterministically', () => {
  const doc = sequence('判断→通过→驳回')
  doc.edges[1].from = 's0'
  layout(doc)
  assert.equal(doc.nodes[1].y, doc.nodes[2].y)
  assert.notEqual(doc.nodes[1].x, doc.nodes[2].x)
  doc.edges.push({ from: 's2', to: 's0', label: '重试' })
  layout(doc)
  const copy = structuredClone(doc)
  layout(doc)
  assert.deepEqual(doc, copy)
  assert.equal(doc.edges.length, 3)
})

test('Keep Mermaid branches and Chinese connector labels editable', () => {
  const doc = mermaidFlow('flowchart LR; A(提交) --> B{通过？}; B -->|是| C[归档]; B -->|否| D[退回]')
  assert.ok(valid(doc))
  assert.equal(doc.nodes[1].type, 'diamond')
  assert.equal(doc.edges[2].label, '否')
  assert.ok(doc.nodes[1].x > doc.nodes[0].x)
  assert.throws(() => mermaidFlow('flowchart TD; A --> A'))
})

test('Load legacy diagrams and validate anchors, images and styles', () => {
  const doc = sequence('甲→乙')
  assert.ok(valid(doc))
  const e = doc.edges[0]
  Object.assign(e, { start: 'right', end: 'top', route: 'curve', weight: 2, stroke: '#012345' })
  assert.ok(valid(doc))
  e.end = 'invalid'
  assert.ok(!valid(doc))
  delete e.end
  doc.nodes[0].type = 'image'
  doc.nodes[0].src = 'https://example.com/a.png'
  assert.ok(!valid(doc))
})

test('Round-trip every library shape with a valid outline and dimensions', () => {
  const types = new Set(Object.values(categories).flat())
  assert.deepEqual(types, new Set(Object.keys(shapes).filter(type => type !== 'image')))
  for (const type of types) {
    const node = { id: 'a', type, label: shapes[type], x: 0, y: 0, color: '#ffffff' }
    assert.ok(valid({ title: '', nodes: [node], edges: [] }), type)
    assert.ok(width(node) > 0 && height(node) > 0)
    assert.match(outline(node), /^<(path|rect|circle|ellipse) /)
  }
})
