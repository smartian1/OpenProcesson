import test from 'node:test'
import assert from 'node:assert/strict'
import { route, port, bridges, shapeScale } from '../public/routing.js'
import { outline, sides } from '../public/graph.js'

const a = { x: 0, y: 0, type: 'pill' },
  b = { x: 0, y: 264, type: 'rect' },
  middle = { x: 0, y: 132, type: 'rect' }

test('Preserve legacy note outlines and fixed-size folds on resized notes', () => {
  const note = { type: 'note' }
  assert.equal(outline(note), '<path d="M-75 -33H53L75 -11V33H-75Z M53 -33V-11H75"/>')
  for (const [w, h] of [[420, 46], [900, 74], [150, 66]]) {
    const wide = { ...note, boxWidth: w, boxHeight: h }
    const [x, y] = [w / 2, h / 2]
    assert.equal(shapeScale(wide), '')
    assert.equal(outline(JSON.parse(JSON.stringify(wide))),
      `<path d="M${-x} ${-y}H${x - 22}L${x} ${-y + 22}V${y}H${-x}Z M${x - 22} ${-y}V${-y + 22}H${x}"/>`)
  }
  const tiny = { ...note, boxWidth: 2, boxHeight: 2 }
  assert.match(outline(tiny), /H0\.5L1 -0\.5/)
  assert.doesNotMatch(outline(tiny), /NaN|Infinity/)
})

test('Keep anchors consistent across elbow, straight and curved routes', () => {
  for (const start of sides)
    for (const end of sides)
      for (const style of ['straight', 'curve', 'elbow']) {
        const line = route(a, b, { start, end, route: style })
        assert.deepEqual(line.points[0], port(a, start))
        assert.deepEqual(line.points.at(-1), port(b, end))
        assert.doesNotMatch(line.path, /NaN|undefined/)
      }
})
test('Leave arrow clearance and route vertical elbows around intermediate nodes', () => {
  const obstacles = [a, b, middle]
  const same = route(a, b, { start: 'right', end: 'right' }, null, obstacles)
  assert.ok(same.points.at(-2).x - same.q.x >= 18)
  const line = route(a, b, {}, null, obstacles)
  assert.ok(line.points.some((p) => Math.abs(p.x) > 85))
})
test('Draw bridges for crossings and preserve parallel lines', () => {
  const down = route(a, b, {})
  const across = route({ ...middle, x: -200 }, { ...middle, x: 200 }, {})
  const before = down.path
  bridges([down, across])
  assert.match(across.path, /q/)
  assert.equal(down.path, before)
})
