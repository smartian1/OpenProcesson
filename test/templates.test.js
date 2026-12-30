import test from 'node:test'
import { withLanguage } from '../server/locale.js'
import assert from 'node:assert/strict'
import { catalog, buildTemplate, templatePage } from '../server/templates.js'
import { buildArchitecture } from '../server/architecture.js'
import { buildSequence } from '../server/sequence.js'
import { buildSwimlane } from '../server/swimlanes.ts'
import { prepareEdit } from '../server/edit.ts'
import { currentGuide, drawingGuide, drawingInstructions, flowQuestion } from '../server/drawing.ts'
import { valid, outline } from '../public/graph.js'
import { labelLines, route, width, height } from '../public/routing.js'
import { tcpSequence } from './tcp-sequence-fixture.js'

test('English templates are complete, searchable in both languages and separate from Chinese originals', () => {
  const { total, size, categories } = templatePage({})
  assert.doesNotMatch(categories.join(''), /\p{Script=Han}/u)
  for (let page = 1; page <= Math.ceil(total / size); page++) {
    for (const { doc } of templatePage({ page }).items) {
      assert.ok(valid(doc), doc.title)
      assert.doesNotMatch(JSON.stringify(doc), /\p{Script=Han}/u, doc.title)
      for (const node of doc.nodes) {
        assert.ok(!labelLines(node).some(line => line.text.endsWith('…')), node.label)
      }
    }
  }
  const english = templatePage({ q: '系统架构图' }).items[0]
  const chinese = withLanguage('zh-CN', () => templatePage({ q: 'System Architecture' }).items[0])
  assert.equal(english.id, chinese.id)
  assert.equal(english.doc.title, 'System Architecture')
  assert.equal(chinese.doc.title, '系统架构图')
  assert.ok(english.doc.nodes.some(node => node.label === 'Messaging service'))
  assert.ok(chinese.doc.nodes.some(node => node.label === '消息服务'))
})

test('English prompts choose layouts, ask for clarification and respect exclusions', () => {
  const guide = prompt => drawingInstructions(prompt, '', true)
  assert.match(guide('Draw a system architecture'), /"layout":"architecture"/)
  assert.match(guide('Draw a TCP handshake'), /"layout":"sequence"/)
  assert.doesNotMatch(guide('Draw a TCP handshake without a sequence diagram'), /"sequence":\{/)
  assert.match(guide('Draw a swimlane diagram'), /"layout":"lanes"/)
  assert.match(flowQuestion('Draw a payment flow'), /payment.*user actions.*roles.*systems/)
})

function testChinese(name, run) {
  test(name, () => withLanguage('zh-CN', run))
}

testChinese('Choose matching layouts without leaking obsolete prompts or sample text', () => {
  const oldPrompt = '根据用户需求生成中文流程图。'
  const guide = prompt => drawingInstructions(prompt, oldPrompt, true)
  for (const layout of new Set(catalog.map(entry => entry.layout))) {
    assert.match(drawingGuide, new RegExp('\\b' + layout + '\\b'))
  }
  const architecture = guide('画一个图，构建一个Agent日常监控、排错的架构')
  assert.match(architecture, /"layout":"architecture"/)
  assert.match(architecture, /"title":"Agent 发布监控架构"/)
  assert.match(architecture, /"role":"primary"/)
  assert.match(architecture, /"role":"deny"/)
  assert.doesNotMatch(architecture, /根据用户需求生成中文流程图|订单服务|消息服务|浏览器|检索异常日志/)
  assert.doesNotMatch(guide('电商平台分层系统架构图'), /"role":"deny"/)
  assert.doesNotMatch(drawingInstructions('重绘系统架构', '', true, false), /"architecture":\{/)
  assert.match(guide('不要画流程图，画系统架构'), /"layout":"architecture"/)
  assert.match(guide('画一张架构评审流程图'), /"layout":"flow"/)
  assert.match(guide('画 Agent 请求返回时序'), /"layout":"sequence"/)
  assert.match(guide('绘制团队组织架构'), /"layout":"org"/)
  assert.match(guide('参考《系统架构设计》画一张图'), /"title":"系统架构设计"/)
  assert.equal(drawingInstructions('架构图', currentGuide(), false), currentGuide())
})

testChinese('Prefer sequences for protocols unless excluded or overridden', () => {
  for (const prompt of ['tcp连接与断连流程图', 'TCP三次握手和四次挥手流程图', 'HTTPS/TLS 握手流程图',
    '客户端与服务端交互流程', '客户端请求和服务端响应流程图', '浏览器发送请求，API 返回结果的流程图', 'UML时序图']) {
    const guide = drawingInstructions(prompt, '', true)
    assert.match(guide, /"layout":"sequence"/, prompt)
    assert.match(guide, /"sequence":\{/, prompt)
    assert.doesNotMatch(guide, /"layout":"flow"|"nodes":\[\[/, prompt)
  }
  for (const prompt of ['架构评审流程图', '采购审批流程图', 'TCP 握手失败排错流程图',
    '不要画时序图，用普通流程图画TCP连接', '用流程图画 TCP 握手', 'TCP 握手，不使用时序图']) {
    const guide = drawingInstructions(prompt, '', true)
    assert.match(guide, /"layout":"flow"/, prompt)
    assert.doesNotMatch(guide, /"sequence":\{/, prompt)
  }
  assert.doesNotMatch(drawingInstructions('TCP 握手', '', true, false), /"sequence":\{/)
  assert.doesNotMatch(drawingInstructions('TCP 握手', '', false), /"sequence":\{/)
})

testChinese('Ask about perspective only for a short ambiguous workflow', () => {
  for (const prompt of ['画一下支付流程', '帮我画个登录流程', '请生成 退款 的流程。']) {
    assert.match(flowQuestion(prompt), /用户.*岗位.*系统/)
  }
  for (const prompt of ['画支付流程图', '画采购审批流程', '画三次握手流程', '画系统架构流程',
    '画登录流程，先输入密码再提交', '画一下支付流程，按角色分工']) {
    assert.equal(flowQuestion(prompt), '', prompt)
  }
})

testChinese('Infer layouts from exchanges, decisions and responsibilities', () => {
  const guide = prompt => drawingInstructions(prompt, '', true)
  for (const prompt of ['订单服务、支付平台、银行的消息往来流程图', '设备上报，按先后把来回画清楚',
    '画出谁发给谁的流程图', '用时序图画故障排查流程']) {
    assert.match(guide(prompt), /"layout":"sequence"/, prompt)
    assert.match(guide(prompt), /"sequence":\{/)
  }
  for (const prompt of ['TCP 连接失败排查流程图', 'TLS 握手排障图', '连接时判断地址是否可用',
    '不用时序图，画出消息往来流程图', '用普通流程图描述消息交互']) {
    assert.match(guide(prompt), /"layout":"flow"/, prompt)
    assert.doesNotMatch(guide(prompt), /"sequence":\{/)
  }
  const indirect = '甲找乙帮忙，乙办妥后告诉甲'
  assert.match(guide(indirect), /"sequence":\{/)
  assert.doesNotMatch(guide('不要时序图，' + indirect), /"sequence":\{/)
  assert.doesNotMatch(drawingInstructions(indirect, '', true, false), /"sequence":\{/)
  for (const prompt of ['报销审批流程图，按岗位分栏', '按负责人分成三列展示交接', '跨部门交接的垂直泳道']) {
    assert.match(guide(prompt), /"title":"垂直布局泳道图"/, prompt)
    assert.match(guide(prompt), /"swimlane":\{/)
    assert.doesNotMatch(drawingInstructions(prompt, '', true, false), /"swimlane":\{/)
  }
  assert.match(guide('按部门分行展示交接'), /"title":"水平布局泳道图"/)
})

testChinese('TCP sequences preserve message direction, states and spans as editable elements', () => {
  const doc = buildSequence(tcpSequence)
  assert.deepEqual(doc, buildSequence(tcpSequence))
  assert.ok(valid(JSON.parse(JSON.stringify(doc))) && doc.nodes.length <= 100)
  assert.ok(doc.nodes.every(n => !n.locked && !n.group) && doc.edges.every(e => !e.locked))
  const nodes = new Map(doc.nodes.map(node => [node.id, node]))
  const columns = new Map(tcpSequence.participants.map(({ id, label }) =>
    [id, doc.nodes.find(n => n.type === 'rect' && n.label === label)]))
  const [client, server] = columns.values()
  const lifelines = doc.edges.filter(e => e.arrow === 'none')
  assert.equal(lifelines.length, 2)
  for (const edge of lifelines) {
    const path = route(nodes.get(edge.from), nodes.get(edge.to), edge)
    assert.ok(path.p.x === path.q.x && path.p.y < path.q.y && edge.dash)
  }
  const messages = doc.edges.filter(e => e.arrow === 'end').values()
  const annotations = doc.nodes.filter(n => n.type === 'note' || (n.type === 'rect' && n.y > client.y)).values()
  let previous = 0
  let lastNote
  for (const step of tcpSequence.steps) {
    if (step.kind === 'message') {
      lastNote = undefined
      const edge = messages.next().value
      const [from, to] = [nodes.get(edge.from), nodes.get(edge.to)]
      const path = route(from, to, edge)
      assert.equal(edge.route, 'straight')
      assert.equal(edge.label, step.label)
      assert.equal(from.x, columns.get(step.from).x)
      assert.equal(to.x, columns.get(step.to).x)
      assert.equal(path.p.y, path.q.y)
      assert.ok(path.p.y > previous)
      previous = path.p.y
      for (const activation of [from, to]) {
        assert.deepEqual([activation.type, activation.label, activation.boxWidth, activation.boxHeight], ['box', '', 10, 26])
      }
      assert.ok(Math.abs(path.p.x - path.q.x) >= edge.label.length * edge.size + 40)
      continue
    }
    const node = annotations.next().value
    assert.equal(node.type, step.kind === 'span' ? 'rect' : 'note')
    assert.equal(labelLines(node).map(line => line.text).join('\n'), step.label)
    if (lastNote && node.type === 'note' && node.y === lastNote.y) {
      assert.ok(Math.abs(node.x - lastNote.x) >= (node.boxWidth + lastNote.boxWidth) / 2 + 16)
    } else {
      assert.ok(node.y - node.boxHeight / 2 > previous)
    }
    previous = Math.max(previous, node.y + node.boxHeight / 2)
    lastNote = node.type === 'note' ? node : undefined
    if (step.kind === 'note') assert.equal(node.x, columns.get(step.on).x)
    else {
      assert.ok(node.x - node.boxWidth / 2 <= client.x - client.boxWidth / 2)
      assert.ok(node.x + node.boxWidth / 2 >= server.x + server.boxWidth / 2)
    }
  }
  assert.ok(messages.next().done && annotations.next().done)
})

testChinese('Size multi-party sequences for their labels and reject invalid or oversized input', () => {
  const sequence = {
    title: '协议交互',
    participants: [{ id: 'a', label: '客户端' }, { id: 'b', label: '网关' }, { id: 'c', label: '服务端' }],
    steps: [
      { kind: 'message', from: 'b', to: 'a', label: '回传结果'.repeat(16), style: 'dash' },
      { kind: 'message', from: 'a', to: 'c', label: '跨列消息' },
      { kind: 'note', on: 'b', label: '所有状态信息都应完整显示\n这里是第二行' },
      { kind: 'span', from: 'c', to: 'b', label: '跨列阶段标题'.repeat(22) },
    ],
  }
  const graph = buildSequence(sequence)
  assert.ok(valid(graph))
  assert.deepEqual(graph.edges.slice(-2).map(edge => edge.dash), [true, false])
  const span = graph.nodes.find(n => n.label === sequence.steps[3].label)
  assert.equal(labelLines(span)[0].text, span.label)
  const note = graph.nodes.find(n => n.label === sequence.steps[2].label)
  assert.deepEqual(labelLines(note).map(line => line.text), note.label.split('\n'))
  const [a, b, c] = graph.nodes.filter(n => n.type === 'rect' && n.label)
  assert.ok(a.x < b.x && b.x < c.x)
  assert.ok(span.x - span.boxWidth / 2 > a.x + a.boxWidth / 2)
  const steps = values => ({ ...sequence, steps: values })
  const message = sequence.steps[0]
  const badInputs = [
    [null, /格式无效/],
    [steps([]), /至少需要一个步骤/],
    [{ ...sequence, participants: [sequence.participants[0], sequence.participants[0]] }, /编号无效或重复/],
    [steps([{ ...message, to: 'missing' }]), /不存在的参与者/],
    [steps([{ ...message, to: 'b' }]), /起止参与者必须不同/],
    [steps([{ ...message, style: 'dotted' }]), /消息线型无效/],
    [steps([{ kind: 'note', on: 'missing', label: '无效' }]), /不存在的参与者/],
    [steps([{ kind: 'span', from: 'a', to: 'a', label: '无效' }]), /起止参与者必须不同/],
    [steps([{ ...message, label: '第一行\n第二行' }]), /最多 1 行/],
    [steps([{ ...message, kind: 'unknown' }]), /类型无效/],
  ]
  for (const [invalid, error] of badInputs) assert.throws(() => buildSequence(invalid), error)
  assert.throws(() => buildSequence(sequence, graph.nodes.length - 1), /最多可新增/)
})

testChinese('Keep all eleven release modules editable with separate allow and deny ports', () => {
  const { doc } = templatePage({ q: 'Agent 发布监控' }).items[0]
  const byName = new Map(doc.nodes.map(n => [n.label.split('\n')[0], n]))
  for (const name of ['回归测试', '页面性能', '用户反馈', '终端兼容', '性能预算',
    '覆盖范围', '审批记录', '内部测试', '早期体验', '区域开放', '全面开放']) {
    const node = byName.get(name)
    assert.ok(node && !node.locked && !node.group, name)
    const [title, caption] = labelLines(node)
    assert.equal(title.text, name)
    assert.equal(title.style.bold, true)
    assert.ok(caption.text && caption.style.size < title.style.size)
    assert.equal(caption.style.bold, false)
    assert.equal(title.text + '\n' + caption.text, node.label)
  }
  assert.equal(byName.get('测试环境').y, byName.get('试点环境').y)
  assert.equal(byName.get('发布助手').color, '#204FA7')
  const outgoing = doc.edges.filter(e => e.from === byName.get('发布条件').id)
  assert.deepEqual(outgoing.map(e => [e.to, e.stroke, e.dash]), [
    [byName.get('分批上线').id, '#067B60', false], [byName.get('暂缓上线').id, '#C53A4C', true],
  ])
})

testChinese('Wrap architecture members and reject unknown references without inventing security branches', () => {
  const items = ['商品', '订单', '库存', '支付', '售后'].map(label => ({ label, caption: '保留完整的模块用途说明文字' }))
  const service = { id: 'service', role: 'layer', label: '业务层', items }
  const store = { id: 'db', role: 'data', label: '数据层', items: [{ label: 'MySQL' }] }
  const arch = { title: '电商架构', rows: [[service], [store]], edges: [{ from: 'service', to: 'db', role: 'flow' }] }
  const doc = buildArchitecture(arch)
  assert.ok(valid(doc))
  assert.equal(doc.edges.length, 1)
  assert.ok(!doc.edges[0].dash)
  assert.doesNotMatch(JSON.stringify(doc), /拒绝|校验|允许访问/)
  const members = doc.nodes.filter(n => n.label.includes('模块用途'))
  assert.equal(members.length, 5)
  assert.equal(new Set(members.map(n => n.y)).size, 2)
  for (const node of members) assert.equal(labelLines(node)[1].text, items[0].caption)
  assert.throws(() => buildArchitecture({ ...arch, rows: [[service, service]] }))
  assert.throws(() => buildArchitecture({ ...arch, rows: [[service]] }))
  assert.throws(() => buildArchitecture({ ...arch, rows: [[{ ...service, role: 'invalid' }], [store]] }))
})

testChinese('Leave space for arrows on both sides of a same-row label', () => {
  const doc = buildArchitecture({
    title: '任务编排',
    rows: [[{ id: 'main', role: 'primary', label: '编排' }, { id: 'out', role: 'output', label: '报告' }]],
    edges: [{ from: 'main', to: 'out', role: 'flow', label: '输出巡检结果' }],
  })
  const [edge] = doc.edges
  const start = doc.nodes.find(n => n.id === edge.from)
  const end = doc.nodes.find(n => n.id === edge.to)
  const { p, q } = route(start, end, edge)
  assert.ok(q.x - p.x >= edge.label.length * edge.size + 40)
})

testChinese('Align cross-layer connectors and preserve legend links and corner radii', () => {
  const { doc } = templatePage({ q: 'Agent 发布监控' }).items[0]
  const nodes = new Map(doc.nodes.map(n => [n.id, n]))
  const byName = new Map(doc.nodes.map(n => [n.label.split('\n')[0], n]))
  const lines = doc.edges.map(e => ({ e, ...route(nodes.get(e.from), nodes.get(e.to), e, undefined, doc.nodes) }))
  for (const { points } of lines) assert.equal(points.length, 2)
  const entries = lines.filter(({ e }) => e.to === byName.get('发布条件').id).map(({ q }) => q.x)
  assert.equal(new Set(entries).size, 2)
  for (const name of ['任务流转', '允许访问', '拒绝访问']) {
    assert.ok(doc.edges.some(e => e.to === byName.get(name).id), name)
  }
  assert.match(outline(byName.get('分批上线')), / rx="16"/)
  assert.match(outline({ type: 'pill', boxWidth: 400, boxHeight: 60 }), / rx="30"/)
  const [a, b] = [{ type: 'rect', x: 0, y: 0 }, { type: 'diamond', x: 0, y: 200 }]
  const shifted = route(a, b, { startOffset: 1000, endOffset: 50 })
  assert.deepEqual([shifted.p.x, shifted.q.x], [69, 0])
  assert.equal(valid({ ...doc, edges: [{ ...doc.edges[0], startOffset: '10' }] }), false)
})

testChinese('Enclose only the requested layers and reject invalid frame ranges', () => {
  const block = (id, role) => ({ id, role, label: id, ...(role === 'primary' ? {} : { items: [{ label: '成员' }] }) })
  const rows = [[block('p', 'primary')], [block('x', 'layer'), block('y', 'layer')], [block('g', 'guard')], [block('d', 'data')]]
  const edges = [{ from: 'g', to: 'd', role: 'flow', label: '通过' }]
  const build = frames => buildArchitecture({ title: '外框', rows, edges, frames })
  const doc = build([{ label: '范围', rows: [1, 2] }])
  assert.ok(valid(doc))
  const box = name => {
    const n = doc.nodes.find(n => n.label === name)
    return { left: n.x - n.boxWidth / 2, right: n.x + n.boxWidth / 2, top: n.y - n.boxHeight / 2, bottom: n.y + n.boxHeight / 2 }
  }
  const frame = box('范围')
  for (const name of ['x', 'y', 'g']) {
    const b = box(name)
    assert.ok(b.left > frame.left && b.right < frame.right && b.top >= frame.top + 40 && b.bottom < frame.bottom, name)
  }
  assert.ok(box('p').bottom < frame.top && box('d').top > frame.bottom)
  const node = doc.nodes.find(n => n.label === '范围')
  assert.ok(node.dash && node.behind)
  assert.ok(doc.nodes.indexOf(node) < doc.nodes.findIndex(n => n.label === 'x'))
  assert.ok(!build([]).nodes.some(n => n.dash))
  for (const range of [undefined, [1], [2, 1], [0, 4], [-1, 0], ['0', 1]]) assert.throws(() => build([{ label: '范围', rows: range }]))
  assert.throws(() => build([{ label: '甲', rows: [0, 1] }, { label: '乙', rows: [1, 2] }]))
  assert.throws(() => build([{ label: '', rows: [0, 1] }]))
})

testChinese('Route swimlane returns around steps and reuse architecture title styling', () => {
  const nodes = [['a', '提交申请'], ['b', '主管同意？', 'diamond'], ['f', '补充说明'], ['c', '票据合规？', 'diamond'], ['d', '打款']]
    .map(([id, label, type = 'rect']) => ({ id, label, type }))
  const edges = [['a', 'b'], ['b', 'a', '退回'], ['b', 'f', '缺材料'], ['f', 'b', '重提'], ['b', 'c', '同意'], ['c', 'a', '补票据'], ['c', 'd', '合规']]
    .map(([from, to, label = '']) => ({ from, to, label }))
  const lanes = [{ label: '员工', nodes: ['a', 'f'] }, { label: '主管', nodes: ['b'] }, { label: '财务', nodes: ['c', 'd'] }]
  for (const direction of ['horizontal', 'vertical']) {
    const doc = buildSwimlane({ title: '报销', direction, lanes, nodes, edges }, 100)
    assert.ok(valid(doc))
    const byId = new Map(doc.nodes.map(n => [n.id, n]))
    const steps = doc.nodes.filter(n => nodes.some(({ label }) => label === n.label))
    const lines = doc.edges.map(e => ({ e, points: route(byId.get(e.from), byId.get(e.to), e, undefined, doc.nodes).points }))
    const parts = lines.flatMap(({ e, points }) => points.slice(1).map((b, i) => ({ e, a: points[i], b })))
    const span = (p, q, k) => Math.min(Math.max(p.a[k], p.b[k]), Math.max(q.a[k], q.b[k])) - Math.max(Math.min(p.a[k], p.b[k]), Math.min(q.a[k], q.b[k]))
    for (const p of parts) {
      for (const n of steps) {
        const inside = Math.min(p.a.x, p.b.x) < n.x + width(n) - 1 && Math.max(p.a.x, p.b.x) > n.x - width(n) + 1 &&
          Math.min(p.a.y, p.b.y) < n.y + height(n) - 1 && Math.max(p.a.y, p.b.y) > n.y - height(n) + 1
        assert.ok(!inside, direction + ' ' + p.e.label + ' crosses ' + n.label)
      }
      for (const q of parts) {
        if (p.e === q.e || p.e.from === q.e.from || p.e.to === q.e.to) continue
        for (const [k, across] of [['x', 'y'], ['y', 'x']]) {
          const parallel = p.a[across] === p.b[across] && q.a[across] === q.b[across] && p.a[across] === q.a[across]
          assert.ok(!parallel || span(p, q, k) <= 0, direction + ' ' + p.e.label + ' and ' + q.e.label + ' overlap')
        }
      }
    }
    assert.deepEqual(doc.edges.filter(e => e.dash).map(e => e.label).sort(), ['补票据', '退回', '重提'].sort())
    assert.equal(doc.nodes.at(-1).label, '报销')
  }
})

testChinese('Preserve connectors and styles when converting a flow to swimlanes', () => {
  const node = (id, label, y) => ({ id, label, type: 'rect', color: '#ffffff', x: 0, y })
  const doc = {
    title: '审批', nodes: [node('a', '提交', 0), node('b', '审核', 132), node('c', '付款', 264)],
    edges: [{ from: 'a', to: 'b', label: '' }, { from: 'b', to: 'a', label: '退回', stroke: '#336699', start: 'left', end: 'left' },
      { from: 'b', to: 'c', label: '通过' }],
  }
  const before = structuredClone(doc)
  const lanes = [{ label: '员工', nodes: ['n0'] }, { label: '主管', nodes: ['n1'] }, { label: '财务', nodes: ['n2'] }]
  const result = prepareEdit(structuredClone(doc), { prompt: '改成泳道图' }, 100).apply({ lanes, reply: '好' }).doc
  assert.ok(valid(result))
  const plain = ({ from, to, label, stroke }) => ({ from, to, label, stroke })
  assert.deepEqual(result.edges.map(plain), before.edges.map(plain))
  const arrivals = new Set(result.edges.map(e => e.to + e.end))
  for (const e of result.edges) assert.ok(!arrivals.has(e.from + e.start))
})

testChinese('Paginate and filter built-in templates and return independent copies', () => {
  const first = templatePage({})
  assert.equal(first.total, 18)
  assert.ok(first.total > first.size)
  assert.equal(first.categories.length, 12)
  assert.equal(first.hasVip, false)
  assert.equal(templatePage({ vip: '1' }).total, 0)
  const ids = new Set()
  for (let page = 1; page <= Math.ceil(first.total / first.size); page++) {
    for (const entry of templatePage({ page }).items) ids.add(entry.id)
  }
  assert.equal(ids.size, first.total)
  const filter = { q: '报销 流程', category: '跨职能泳道', page: 99 }
  const result = templatePage(filter)
  assert.equal(result.page, 1)
  assert.equal(result.total, 2)
  assert.ok(result.items.every(item => item.category === filter.category && !item.vip))
  result.items[0].doc.nodes[0].label = '副本'
  assert.notEqual(templatePage(filter).items[0].doc.nodes[0].label, '副本')
  assert.deepEqual(templatePage({ category: '不存在' }).items, [])
})

testChinese('Render each distinct template after serialization', () => {
  const bodies = new Set()
  for (const entry of catalog) {
    const doc = JSON.parse(JSON.stringify(buildTemplate(entry)))
    assert.ok(valid(doc) && doc.nodes.length, entry.title)
    const body = JSON.stringify({ ...doc, title: '' })
    assert.ok(!bodies.has(body), entry.title)
    bodies.add(body)
    const nodes = new Map(doc.nodes.map(node => [node.id, node]))
    for (const node of doc.nodes) assert.doesNotMatch(outline(node), /NaN|undefined|Infinity/)
    for (const edge of doc.edges) {
      const line = route(nodes.get(edge.from), nodes.get(edge.to), edge, undefined, doc.nodes)
      assert.doesNotMatch(line.path, /NaN|undefined|Infinity/, entry.title)
    }
  }
})

testChinese('Validate template dimensions, sectors, backgrounds and opacity', () => {
  const doc = buildTemplate(catalog[0])
  for (const attrs of [
    { boxWidth: -1 }, { boxHeight: Infinity }, { behind: 'false' }, { fillOpacity: 2 },
    { slice: [180, 170] }, { slice: ['90', 260] }, { slice: [0, 361] },
    { captionInk: 'url(x)' }, { textPadding: -1 }, { textPadding: '10' },
  ]) {
    const node = { ...doc.nodes[0], ...attrs }
    assert.equal(valid({ ...doc, nodes: [node], edges: [] }), false)
  }
  assert.equal(valid({ ...doc, canvasColor: 'url(x)' }), false)
})
