import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { spawn, spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { googleCredential, googleEnv } from './google.js'
import { grant } from './oauth.js'
import { DatabaseSync } from 'node:sqlite'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { sequence } from '../public/graph.js'
import { tcpSequence } from './tcp-sequence-fixture.js'

test('Reuse the previous database in place and reject ambiguous upgrades', t => {
  const dir = mkdtempSync(join(tmpdir(), 'openprocesson-test-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const db = new DatabaseSync(join(dir, 'openprocess.db'))
  db.exec('CREATE TABLE previous_installation (id INTEGER)')
  db.close()
  const open = () => spawnSync(process.execPath, [
    '--import', 'tsx', '--input-type=module', '-e',
    "import { db } from './server/store.ts'; db.exec('SELECT * FROM previous_installation'); db.close()",
  ], { encoding: 'utf8', env: { ...process.env, OPENPROCESSON_DATA: '', OPENPROCESS_DATA: dir } })
  const upgrade = open()
  assert.equal(upgrade.status, 0, upgrade.stderr)
  writeFileSync(join(dir, 'openprocesson.db'), '')
  const conflict = open()
  assert.notEqual(conflict.status, 0)
  assert.match(conflict.stderr, /Found multiple databases/)
})

test('Workspace migration, isolation, history, trash, administration and AI calls', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'openprocesson-test-'))
  const graph = sequence('申请→审批')
  const key = randomUUID()
  let modelEdit
  let modelThinking
  let streamEdit
  let whileDrawing
  let sent
  const mock = createServer(async (req, res) => {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    sent = JSON.parse(Buffer.concat(chunks))
    if (process.platform === 'win32' && req.headers.authorization !== 'Bearer ' + key) {
      res.writeHead(401)
      res.end()
      return
    }
    if (sent.stream && streamEdit) {
      res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8' })
      return streamEdit(res)
    }
    await whileDrawing?.()
    res.end(
      JSON.stringify({
        choices: [{ message: { content: JSON.stringify(modelEdit ?? graph), reasoning_content: modelThinking } }],
        usage: { total_tokens: 24 },
      }),
    )
  })
  mock.listen(0, '127.0.0.1')
  await once(mock, 'listening')
  const address = 'http://127.0.0.1:' + mock.address().port
  const free = createServer()
  free.listen(0, '127.0.0.1')
  await once(free, 'listening')
  const port = free.address().port
  free.close()
  writeFileSync(join(dir, 'document.json'), JSON.stringify({ doc: graph, version: 7 }))
  const child = spawn(process.execPath, ['--import', 'tsx', '--import', './test/captcha-fixture.js', 'server/index.ts'], {
    windowsHide: true,
    env: {
      ...process.env, ...googleEnv,
      PORT: String(port),
      OPENPROCESSON_DATA: dir,
      MODEL_URL: '',
      MODEL_NAME: '',
      MODEL_KEY: '',
    },
  })
  t.after(async () => {
    mock.close()
    if (child.exitCode === null) {
      child.kill()
      await once(child, 'exit')
    }
    rmSync(dir, { recursive: true, force: true })
  })
  const origin = 'http://127.0.0.1:' + port
  await Promise.race([
    once(child.stdout, 'data'),
    once(child, 'exit').then(() => {
      throw Error('Server failed to start')
    }),
  ])
  const chineseCookies = () => new Map([['op_language', 'op_language=zh-CN']])
  const cookies = chineseCookies()
  const adminCookies = chineseCookies()
  await t.test('Default to English and isolate simultaneous language preferences', async () => {
    const preferences = [
      ['', 'en'],
      ['op_language=zh-CN', 'zh-CN'],
      ['op_language=unknown', 'en'],
      ['po_language=zh-CN', 'zh-CN'],
      ['po_language=zh-CN; op_language=en', 'en'],
    ]
    await Promise.all(preferences.map(async ([cookie, language]) => {
      const response = await fetch(origin + '/admin/login', { headers: { cookie, 'accept-language': 'zh-CN' } })
      assert.equal(response.headers.get('content-language'), language)
      const html = await response.text()
      assert.ok(html.includes('lang="' + language + '"'))
      assert.match(html, / · OpenProcesson<\/title>/)
      assert.match(html, language === 'en' ? /Set admin password/ : /设置管理员密码/)
    }))
  })
  async function call(path, body, status = 200, method = body ? 'POST' : 'GET', jar = cookies) {
    const cookie = [...jar.values()].join('; ')
    const res = await fetch(origin + '/api/' + path, {
      method,
      body: JSON.stringify(body),
      headers: { origin, cookie, 'content-type': 'application/json' },
    })
    const data = await res.json()
    assert.equal(res.status, status, path + ' ' + (data.message || ''))
    for (const value of res.headers.getSetCookie()) {
      jar.set(value.split('=')[0], value.split(';')[0])
    }
    return data
  }
  const asAdmin = (path, body, status, method) => call(path, body, status, method, adminCookies)
  async function challenge(scene) {
    const { id, image } = await call('captcha?scene=' + scene)
    return { captchaId: id, captcha: Buffer.from(image.split(',')[1], 'base64').toString() }
  }
  await call('files?q=审批', undefined, 401)
  await call('templates', undefined, 401)
  const db = new DatabaseSync(join(dir, 'openprocesson.db'))
  async function login(name, jar = cookies, status = 200) {
    return call('google', await googleCredential(origin, jar, name), status, 'POST', jar)
  }
  await login('test-user')
  const { id: user, registered } = db.prepare('SELECT id, registered FROM users WHERE google_sub=?').get('test-user')
  try {
    await call('docs/legacy', undefined, 404)
    assert.deepEqual(await call('files?q=审批'), [])
    db.prepare("UPDATE entries SET owner=? WHERE id='legacy' AND owner=''").run(user)
  } finally {
    db.close()
  }
  assert.equal((await call('files?q=审批'))[0].node, 's1')
  const templates = await call('templates?q=' + encodeURIComponent('报销流程'))
  assert.ok(templates.items.length >= 2)
  const source = templates.items[0].doc
  const copy = await call('files', { name: source.title, kind: 'doc', doc: source })
  assert.deepEqual((await call('docs/' + copy.id)).doc, source)
  await call('batch', { action: 'trash', ids: [copy.id] })
  const folder = await call('files', { name: '测试', kind: 'folder' })
  const sub = await call('files', { name: '子目录', parent: folder.id, kind: 'folder' })
  await call('batch', { action: 'move', parent: sub.id, ids: [folder.id] }, 400)
  const request = { name: '新图', doc: graph, kind: 'doc', parent: sub.id, requestId: randomUUID() }
  const { id } = await call('files', request)
  assert.equal((await call('files', request)).id, id)
  await call('docs/' + id, { version: 1, doc: graph }, 200, 'PUT')
  await call('docs/' + id, { version: 1, doc: graph }, 409, 'PUT')
  await call('docs/' + id + '/restore', { target: 1, version: 2 })
  assert.equal((await call('docs/' + id)).doc.title, '新图')
  await call('batch', { action: 'trash', ids: [folder.id] })
  await call('docs/' + id, undefined, 404)
  await call('batch', { action: 'restore', ids: [folder.id] })
  assert.equal((await call('docs/' + id)).parent, sub.id)
  await call('admin/state', undefined, 401)
  await call('admin/users/search', {}, 401)
  await call('admin/users/status', { id: user, disabled: true }, 401)
  const adminPassword = randomUUID()
  await asAdmin('session', { initialize: true, password: adminPassword, ...await challenge('admin') })
  await t.test('Serve public home pages only in place of the anonymous root redirect', async () => {
    const home = await fetch(origin + '/?ref=github', { headers: { cookie: 'op_language=zh-CN' }, redirect: 'manual' })
    assert.equal(home.status, 200)
    assert.equal(home.headers.get('content-language'), 'en')
    const html = await home.text()
    assert.match(html, /<h1>.*Mermaid flowcharts/)
    assert.ok(html.includes('rel="canonical" href="' + origin + '/"'))
    assert.match(html, /href="\/demo\?lang=en"/)
    assert.match(html, /href="https:\/\/github.com\/smartian1\/OpenProcesson"/)
    assert.doesNotMatch(html, /name="workspace"|noindex/)
    const zh = await fetch(origin + '/zh', { redirect: 'manual' })
    assert.equal(zh.headers.get('content-language'), 'zh-CN')
    const chinese = await zh.text()
    assert.match(chinese, /<h1>.*Mermaid 流程图/)
    assert.match(chinese, /href="\/demo\?lang=zh-CN"/)
    const follow = await fetch(origin + '/demo?lang=zh-CN', { redirect: 'manual' })
    assert.equal(follow.headers.get('location'), '/demo')
    assert.match(follow.headers.get('set-cookie'), /^op_language=zh-CN;/)
    assert.ok(chinese.includes('rel="canonical" href="' + origin + '/zh"'))
    for (const page of [html, chinese]) {
      assert.match(page, /name="description"/)
      assert.match(page, /hrefLang="en"/i)
      assert.match(page, /hrefLang="zh-Hans"/i)
      assert.match(page, /hrefLang="x-default"/i)
      assert.match(page, /property="og:image"/)
    }
    const personal = await fetch(origin + '/', { headers: { cookie: cookies.get('op_personal') } })
    assert.equal(personal.headers.get('x-robots-tag'), 'noindex')
    assert.ok((await personal.text()).includes('name="workspace" content="' + user + '"'))
    const consolePage = await fetch(origin + '/', { headers: { cookie: adminCookies.get('op_admin') }, redirect: 'manual' })
    assert.equal(consolePage.headers.get('location'), '/admin')
  })
  await t.test('Advertise only public pages from the sitemap and robots file', async () => {
    const robots = await fetch(origin + '/robots.txt')
    assert.match(robots.headers.get('content-type'), /^text\/plain/)
    assert.ok((await robots.text()).includes('Sitemap: ' + origin + '/sitemap.xml'))
    const sitemap = await fetch(origin + '/sitemap.xml')
    assert.match(sitemap.headers.get('content-type'), /^application\/xml/)
    const entries = [...(await sitemap.text()).matchAll(/<loc>([^<]+)<\/loc>/g)]
    assert.deepEqual(entries.map(entry => entry[1]), [origin + '/', origin + '/zh', origin + '/demo'])
    for (const path of ['/home.css', '/editor-preview.png', '/social-preview.png']) {
      const asset = await fetch(origin + path, { redirect: 'manual' })
      assert.equal(asset.status, 200)
      assert.ok((await asset.arrayBuffer()).byteLength > 0)
    }
  })
  const admin = (action, extra = {}) => asAdmin('admin/action', { action, ...extra })
  const path = 'docs/' + id
  const usageOf = async (query = 'test-user') => (await asAdmin('admin/users/search', { query })).items[0]
  await t.test('Limit administrators to account management and aggregate statistics', async () => {
    const state = await asAdmin('admin/state')
    assert.deepEqual(state.users, { total: 1, enabled: 1, disabled: 0 })
    assert.deepEqual(state.today, { users: 0, calls: 0 })
    assert.ok(!('files' in state || 'events' in state || 'usage' in state))
    assert.doesNotMatch(JSON.stringify(state), /新图|test-user|test-user@example.org|审批/)
    for (const target of ['files', path, path + '/history', 'components', 'templates']) {
      await asAdmin(target, undefined, 401)
    }
    await asAdmin(path, { version: 3, doc: graph }, 401, 'PUT')
    await asAdmin(path + '/zoom', { zoom: 0.9 }, 401, 'PUT')
    await asAdmin('batch', { action: 'trash', ids: [id] }, 401)
    for (const page of ['files', 'logs']) {
      const response = await fetch(origin + '/admin/' + page, { headers: { cookie: adminCookies.get('op_admin') } })
      assert.equal(response.status, 404)
    }
    const list = await asAdmin('admin/users/search', { query: 'TEST-' })
    assert.equal(list.items.length, 1)
    const { lastActive, usage, ...account } = list.items[0]
    assert.deepEqual(account, {
      id: user, username: 'test-user', email: 't***@example.org', registered, status: 'enabled', canvases: 2,
    })
    assert.ok(lastActive >= list.usageStarted && lastActive <= Date.now())
    assert.deepEqual(usage.all, { days: 1, created: 2, calls: 0, reported: 0, tokens: 0 })
    assert.deepEqual(usage.today, usage.all)
    assert.doesNotMatch(JSON.stringify(list), /新图|test-user@example.org|审批|salt|digest/)
    assert.deepEqual(await asAdmin('admin/users/search', { query: 'test-user@example.org' }), list)
    assert.equal((await asAdmin('admin/users/search', { query: '@example.org' })).total, 0)
    await asAdmin('admin/users/status', { id: user, disabled: 'false' }, 400)
    await asAdmin('admin/users/status', { id: randomUUID(), disabled: true }, 404)
  })
  await t.test('Count each created canvas once across retries, recovery and deletion', async () => {
    const original = await usageOf()
    await call(path)
    assert.equal((await usageOf()).lastActive, original.lastActive)
    await call(path + '?open=1')
    assert.ok((await usageOf()).lastActive > original.lastActive)
    await call('batch', { action: 'template', ids: [id] })
    const [duplicate] = await call('batch', { action: 'copy', ids: [id] })
    assert.equal((await usageOf()).canvases, original.canvases + 1)
    const ids = [duplicate.id]
    for (const action of ['trash', 'restore', 'trash', 'purge']) await call('batch', { action, ids })
    const after = await usageOf()
    assert.equal(after.canvases, original.canvases)
    assert.equal(after.usage.all.created, original.usage.all.created + 1)
  })
  await t.test('Save zoom per diagram without changing content, version or history', async () => {
    const before = await call(path)
    const history = await call(path + '/history')
    for (const zoom of [-1, 0, 4.2, '1', null]) await call(path + '/zoom', { zoom }, 400, 'PUT')
    await call(path + '/zoom', { zoom: 0.9 }, 200, 'PUT')
    assert.deepEqual(await call(path), { ...before, zoom: 0.9 })
    assert.deepEqual(await call(path + '/history'), history)
    assert.equal((await call('docs/legacy')).zoom, null)
  })
  await t.test('Prevent cross-account reads, edits, searches, recovery and copying', async () => {
    const other = chineseCookies()
    const asOther = (url, body, status, method) => call(url, body, status, method, other)
    await login('second', other)
    await call('components', { graph })
    assert.deepEqual(await asOther('files?q=新图'), [])
    assert.deepEqual(await asOther('components'), [])
    await asOther(path, undefined, 404)
    await asOther(path + '/history', undefined, 404)
    await asOther(path, { version: 3, doc: graph }, 404, 'PUT')
    await asOther(path + '/zoom', { zoom: 2 }, 404, 'PUT')
    await asOther(path + '/edit', { version: 3 }, 404)
    await asOther(path + '/restore', { version: 3, target: 1 }, 404)
    await asOther('files', request, 409)
    await asOther('files', { ...request, requestId: randomUUID() }, 404)
    const own = await asOther('files', { kind: 'doc', doc: graph, name: '第二个账号' })
    await call('docs/' + own.id, undefined, 404)
    for (const action of ['move', 'trash', 'copy', 'template', 'rename', 'favorite']) {
      await asOther('batch', { action, ids: [id], name: '越权' }, 404)
    }
    const ownFolder = await asOther('files', { kind: 'folder', name: '个人文件夹' })
    for (const action of ['move', 'copy']) {
      await asOther('batch', { action, ids: [own.id], parent: folder.id }, 404)
      await asOther('batch', { action, ids: [own.id, id], parent: ownFolder.id }, 404)
    }
    assert.equal((await asOther('docs/' + own.id)).parent, null)
    assert.ok(!(await asOther('files')).some((entry) => entry.parent === ownFolder.id))
    await asOther('batch', { action: 'trash', ids: [own.id, id] }, 404)
    await asOther('batch', { action: 'purge', ids: [copy.id] }, 404)
    await asOther('batch', { action: 'restore', ids: [copy.id] }, 404)
    assert.equal((await asOther('docs/' + own.id)).doc.title, '第二个账号')
    assert.equal((await call(path)).zoom, 0.9)
    await asOther('session', { password: adminPassword, ...await challenge('admin') })
    await asOther('files', undefined, 401)
    await login('second', other)
    await asOther('admin/state', undefined, 401)
  })
  await t.test('Disabling an account revokes all sessions and preserves its diagrams', async () => {
    const device = new Map()
    await login('test-user', device)
    await asAdmin('admin/users/status', { id: user, disabled: true })
    await call('files', undefined, 401)
    await call('files', undefined, 401, 'GET', device)
    await login('test-user', cookies, 403)
    assert.equal((await asAdmin('admin/users/search', { status: 'disabled' })).total, 1)
    assert.deepEqual((await asAdmin('admin/state')).users, { total: 2, enabled: 1, disabled: 1 })
    await asAdmin('admin/users/status', { id: user, disabled: false })
    await call('files', undefined, 401)
    await login('test-user')
    assert.equal((await call(path)).doc.title, '新图')
  })
  const profile = await admin('draft', {
    url: address + '/v1/chat/completions',
    name: '测试',
    model: 'mock',
    key: process.platform === 'win32' ? key : '',
  })
  await asAdmin('admin/action', { action: 'activate', ...profile }, 400)
  assert.equal((await admin('test', profile)).tokens, 24)
  assert.equal((await usageOf()).usage.all.calls, 0)
  assert.doesNotMatch(sent.messages[0].content, /布局选择/)
  await admin('activate', profile)
  assert.equal((await call('generate', { prompt: '流程' })).nodes.length, 2)
  assert.equal((await usageOf()).usage.all.tokens, 24)
  await t.test('Include layout guidance and custom instructions and preserve coordinates', async () => {
    const { drawingGuide, preferences } = await asAdmin('admin/state')
    assert.equal(preferences.prompt, '')
    assert.match(drawingGuide, /分层架构/)
    const extra = '所有标题使用深蓝色'
    const settings = { delay: 2000, limit: 100, retention: 30, interval: 0, daily: 100 }
    await admin('settings', { ...settings, prompt: extra })
    const blank = { title: '架构', nodes: [], edges: [] }
    const canvas = await call('files', { kind: 'doc', name: blank.title, doc: blank })
    const prompt = '画一张排错系统架构图'
    const layer = { id: 'a1', type: 'box', label: '数据层', x: -200, y: 300,
      boxWidth: 480, boxHeight: 90, color: '#dce6ee', behind: true }
    modelEdit = { addNodes: [layer] }
    const edited = await call('docs/' + canvas.id + '/edit', { version: 1, prompt })
    assert.equal(edited.doc.nodes[0].behind, true)
    assert.ok(sent.messages[0].content.includes(drawingGuide))
    assert.ok(sent.messages[0].content.includes(extra))
    assert.match(sent.messages[0].content, /"layout":"architecture"/)
    modelEdit = { ...blank, nodes: [layer] }
    assert.deepEqual(await call('generate', { prompt }), modelEdit)
    await admin('settings', { ...settings, prompt: '根据用户需求生成中文流程图。' })
    assert.equal((await asAdmin('admin/state')).preferences.prompt, '')
  })
  const saved = await call(path)
  const requestEdit = {
    version: saved.version, prompt: '只改选区', selection: ['s0'], id: 'client-supplied',
    history: [{ role: 'user', content: '上一轮' }, { role: 'assistant', content: '已编辑' }],
  }
  modelEdit = { nodes: [{ id: 'n0', label: '提交申请', color: '#dcf7ed' }] }
  const result = await call(path + '/edit', requestEdit)
  assert.doesNotMatch(sent.messages[0].content, /候选模板（仅作结构参考）|根据用户需求生成中文流程图/)
  assert.deepEqual(sent.messages.slice(1, 3), requestEdit.history)
  const context = JSON.parse(sent.messages.at(-1).content)
  assert.equal(context.nodes.length, 1)
  assert.equal(context.nodes[0].boundary, true)
  assert.deepEqual(context.edges, [])
  assert.equal(result.doc.nodes[0].label, '提交申请')
  assert.deepEqual(result.doc.nodes[1], graph.nodes[1])
  assert.deepEqual(result.doc.edges, graph.edges)
  assert.deepEqual(await call(path), saved)
  for (const invalid of [
    { nodes: [{ id: 'n1', label: '越界' }] },
    { deleteNodes: ['n0'] },
    { deleteEdges: ['e0'] },
    { addEdges: [{ from: 'n0', to: 'n1' }] },
    { nodes: [{ id: 'n0', type: 'invalid' }] },
  ]) {
    modelEdit = invalid
    await call(path + '/edit', requestEdit, 502)
  }
  await call(path + '/edit', { ...requestEdit, version: 0 }, 409)
  await call(path + '/edit', { ...requestEdit, selection: ['missing'] }, 400)
  modelEdit = {
    addNodes: [{ id: 'a1', label: '归档', type: 'paper' }],
    addEdges: [{ from: 'n1', to: 'a1' }],
  }
  const extended = await call(path + '/edit', { ...requestEdit, selection: [] })
  assert.equal(extended.doc.nodes.length, 3)
  assert.equal(extended.doc.edges[1].to, extended.doc.nodes[2].id)
  assert.deepEqual(extended.doc.nodes.slice(0, 2), graph.nodes)
  const stream = (options = {}) => fetch(origin + '/api/' + path + '/edit', {
    method: 'POST',
    body: JSON.stringify({ ...requestEdit, ...options }),
    headers: {
      origin, cookie: [...cookies.values()].join('; '),
      'content-type': 'application/json', accept: 'application/x-ndjson',
    },
  })
  const delta = content => 'data: ' + JSON.stringify({ choices: [{ delta: { content } }] }) + '\r\n\r\n'
  const events = text => text.trim().split('\n').map(line => JSON.parse(line))
  await t.test('Answer diagram questions without applying unsolicited edits', async () => {
    const reply = '申请和审批由不同角色完成，适合泳道图。'
    streamEdit = res => res.end(delta(JSON.stringify({
      reply, deleteNodes: ['n0'], addNodes: [{ id: 'a1', type: 'invalid' }],
    })) + 'data: [DONE]\n\n')
    const result = events(await (await stream({ prompt: '这个用泳道图是不是更好', selection: [] })).text()).at(-1)
    streamEdit = undefined
    assert.match(sent.messages[0].content, /Only answer the question about diagram choice/)
    assert.doesNotMatch(sent.messages[0].content, /New nodes must|候选模板（仅作结构参考）/)
    assert.equal(result.reply, reply)
    assert.deepEqual(result.doc, saved.doc)
    assert.deepEqual(await call(path), saved)
  })
  await t.test('Regroup steps and connectors by role and reject missing, duplicate or out-of-scope changes', async () => {
    const body = { version: saved.version, prompt: '改成泳道图' }
    const lanes = [{ label: '员工', nodes: ['n0'] }, { label: '经理', nodes: ['n1'] }]
    modelEdit = { lanes }
    const { doc } = await call(path + '/edit', body)
    assert.match(sent.messages[0].content, /"lanes":\[/)
    assert.deepEqual(doc.edges, saved.doc.edges)
    assert.deepEqual(doc.nodes.slice(0, 2).map(n => n.id), saved.doc.nodes.map(n => n.id))
    assert.deepEqual(doc.nodes.slice(2).map(n => n.label), ['', '员工', '', '经理'])
    assert.equal(doc.nodes[0].y, doc.nodes[3].y)
    assert.equal(doc.nodes[1].y, doc.nodes[5].y)
    assert.equal(doc.nodes[0].x, doc.nodes[1].x)
    assert.ok(doc.nodes[0].y < doc.nodes[1].y)
    const vertical = await call(path + '/edit', { ...body, prompt: '这个用泳道图是不是更好？请改为垂直泳道图' })
    assert.equal(vertical.doc.nodes[1].x, vertical.doc.nodes[5].x)
    assert.equal(vertical.doc.nodes[0].y, vertical.doc.nodes[1].y)
    assert.ok(vertical.doc.nodes[0].x < vertical.doc.nodes[1].x)
    await call(path + '/edit', { ...body, selection: ['s0'] }, 502)
    for (const invalid of [
      { lanes: [lanes[0]] }, { lanes: [lanes[0], lanes[0]] }, { lanes, deleteEdges: ['e0'] },
    ]) {
      modelEdit = invalid
      await call(path + '/edit', body, 502)
    }
    assert.deepEqual(await call(path), saved)
    modelEdit = undefined
  })
  await t.test('Accept common styles and distinguish invalid shapes from capacity errors', async () => {
    modelEdit = { nodes: [{ id: 'n0', ink: '#369', size: '13px', verticalAlign: 'center' }] }
    const { doc } = await call(path + '/edit', requestEdit)
    assert.deepEqual(doc.nodes[0], { ...saved.doc.nodes[0], ink: '#336699', size: 12, verticalAlign: 'middle' })
    modelEdit = { nodes: [{ id: 'n0', boxWidth: -1 }] }
    assert.match((await call(path + '/edit', requestEdit, 502)).message, /第 1 个图形的宽高/)
    modelEdit = { addEdges: Array(1500).fill({ from: 'n0', to: 'n1' }) }
    const full = await call(path + '/edit', { ...requestEdit, selection: [] }, 502)
    assert.match(full.message, /1500 条连线/)
    assert.deepEqual(await call(path), saved)
    modelEdit = undefined
  })
  await t.test('Attribute usage per user and distinguish failures and missing usage reports', async () => {
    const before = (await usageOf()).usage.all
    const report = usage => 'data: ' + JSON.stringify({ choices: [], usage }) + '\n\n'
    streamEdit = res => res.end(delta('{"reply":"好"}') + report({ total_tokens: 5 }) +
      report({ total_tokens: 33 }) + 'data: [DONE]\n\n')
    assert.equal(events(await (await stream()).text()).at(-1).type, 'result')
    streamEdit = res => res.end(delta('{"nodes":[{"id":"n1","label":"越界"}]}') +
      report({ prompt_tokens: 8, completion_tokens: 4 }) + 'data: [DONE]\n\n')
    assert.equal(events(await (await stream()).text()).at(-1).type, 'error')
    streamEdit = res => res.end(delta('{"reply":"好"}') + report({ total_tokens: -1 }) + 'data: [DONE]\n\n')
    await (await stream()).text()
    streamEdit = res => res.end('data: {"choices":[{"finish_reason":"length"}]}\n\n' +
      report({ total_tokens: 16 }) + 'data: [DONE]\n\n')
    assert.match(events(await (await stream()).text()).at(-1).message, /输出不完整/)
    streamEdit = undefined
    const after = (await usageOf()).usage.all
    assert.equal(after.calls - before.calls, 4)
    assert.equal(after.reported - before.reported, 3)
    assert.equal(after.tokens - before.tokens, 61)
    const other = await usageOf('second')
    assert.equal(other.usage.all.created, 1)
    assert.equal(other.usage.all.calls, 0)
    assert.equal(other.usage.all.tokens, 0)
  })
  await t.test('Clarify ambiguous workflows before submitting the first drawing request', async () => {
    const blank = { title: '空白', nodes: [], edges: [] }
    const canvas = await call('files', { kind: 'doc', name: blank.title, doc: blank })
    const url = 'docs/' + canvas.id + '/edit'
    const prompt = '画一下支付流程'
    const before = (await usageOf()).usage.all.calls
    const response = await fetch(origin + '/api/' + url, {
      method: 'POST', body: JSON.stringify({ version: 1, prompt, history: [] }),
      headers: { origin, cookie: [...cookies.values()].join('; '), 'content-type': 'application/json', accept: 'application/x-ndjson' },
    })
    const question = events(await response.text()).at(-1)
    assert.equal(question.type, 'result')
    assert.match(question.reply, /支付.*用户.*岗位.*系统/)
    assert.deepEqual(question.doc, blank)
    assert.equal((await usageOf()).usage.all.calls, before)
    const history = [{ role: 'user', content: '看用户怎么操作' }, { role: 'assistant', content: '好的' }]
    modelEdit = { addNodes: [{ id: 'a1', label: '确认金额' }] }
    const result = await call(url, { version: 1, prompt, history })
    assert.equal(result.doc.nodes[0].label, '确认金额')
    assert.equal((await usageOf()).usage.all.calls, before + 1)
    assert.deepEqual(sent.messages.slice(1, 3), history)
    modelEdit = undefined
  })
  await t.test('Retry a validation failure once with fresh IDs and combined usage', async () => {
    const blank = { title: '绘图纠正', nodes: [], edges: [] }
    const canvas = await call('files', { kind: 'doc', name: blank.title, doc: blank })
    const edit = async () => {
      const response = await fetch(origin + '/api/docs/' + canvas.id + '/edit', {
        method: 'POST', body: JSON.stringify({ version: 1, prompt: '画提交和复核两个步骤' }),
        headers: { origin, cookie: [...cookies.values()].join('; '), 'content-type': 'application/json', accept: 'application/x-ndjson' },
      })
      return events(await response.text())
    }
    const db = new DatabaseSync(join(dir, 'openprocesson.db'), { readOnly: true })
    const quota = () => db.prepare('SELECT count FROM generation_usage WHERE user=?').get(user).count
    const before = (await usageOf()).usage.all
    const count = quota()
    let attempts = 0
    const report = tokens => 'data: ' + JSON.stringify({ choices: [], usage: { total_tokens: tokens } }) + '\n\n'
    const patch = { addNodes: [{ id: 'a1', label: '提交' }, { id: 'a2', label: '复核' }] }
    streamEdit = res => {
      attempts++
      const addEdges = [{ from: 'a1', to: attempts === 1 ? 'missing' : 'a2' }]
      res.end(delta(JSON.stringify({ ...patch, addEdges })) + report(2) + report(attempts * 10) + 'data: [DONE]\n\n')
    }
    const result = await edit()
    assert.equal(attempts, 2)
    assert.match(sent.messages.at(-1).content, /新增连线超出了可编辑范围/)
    assert.equal(result.filter(e => e.status === '校验未通过，正在自动修正').length, 1)
    assert.deepEqual(result.at(-1).doc.nodes.map(n => n.label), ['提交', '复核'])
    assert.equal(result.at(-1).doc.edges.length, 1)
    const after = (await usageOf()).usage.all
    assert.equal(quota() - count, 1)
    db.close()
    assert.equal(after.calls - before.calls, 1)
    assert.equal(after.reported - before.reported, 1)
    assert.equal(after.tokens - before.tokens, 30)
    attempts = 0
    streamEdit = res => {
      attempts++
      res.end(delta('{"addNodes":[') + 'data: [DONE]\n\n')
    }
    assert.equal((await edit()).at(-1).type, 'error')
    assert.equal(attempts, 2)
    attempts = 0
    streamEdit = res => {
      attempts++
      res.end(delta('{"addNodes":['))
    }
    assert.match((await edit()).at(-1).message, /连接中断/)
    assert.equal(attempts, 1)
    streamEdit = undefined
    assert.deepEqual((await call('docs/' + canvas.id)).doc, blank)
  })
  await t.test('Share architecture layout across generation and streaming while enforcing canvas limits', async () => {
    const architecture = JSON.parse(readFileSync('server/agent-architecture.json', 'utf8'))
    const prompt = '画 Agent 发布监控架构图'
    modelEdit = { architecture }
    const generated = await call('generate', { prompt })
    const template = (await call('templates?q=Agent')).items[0].doc
    assert.deepEqual(generated, template)
    await call(path + '/edit', { ...requestEdit, prompt }, 502)
    const blank = { title: '空白', nodes: [], edges: [] }
    const canvas = await call('files', { kind: 'doc', name: blank.title, doc: blank })
    const url = 'docs/' + canvas.id + '/edit'
    streamEdit = res => res.end(delta(JSON.stringify(modelEdit)) + 'data: [DONE]\n\n')
    const res = await fetch(origin + '/api/' + url, {
      method: 'POST', body: JSON.stringify({ version: 1, prompt }),
      headers: { origin, cookie: [...cookies.values()].join('; '), 'content-type': 'application/json', accept: 'application/x-ndjson' },
    })
    const list = events(await res.text())
    streamEdit = undefined
    assert.ok(list.some(e => e.status?.includes('20 个图形、9 条连线')))
    const { doc } = list.at(-1)
    assert.equal(doc.title, blank.title)
    const ids = new Map(doc.nodes.map((n, i) => [n.id, generated.nodes[i].id]))
    assert.deepEqual(doc.nodes.map(n => ({ ...n, id: ids.get(n.id) })), generated.nodes)
    assert.deepEqual(doc.edges.map(e => ({ ...e, from: ids.get(e.from), to: ids.get(e.to) })), generated.edges)
    architecture.rows.at(-1)[0].items = Array.from({ length: 100 }, () => ({ label: '数据源' }))
    await call(url, { version: 1, prompt }, 502)
    await call('generate', { prompt }, 502)
    assert.deepEqual((await call('docs/' + canvas.id)).doc, blank)
    modelEdit = undefined
  })
  await t.test('Group swimlanes by role and validate handoffs, returns and resubmission', async () => {
    const prompt = '报销流程图，按岗位分栏，主管审核通过后财务付款，否则员工修改后重新提交'
    const swimlane = {
      title: '报销', direction: 'vertical',
      lanes: [{ label: '员工', nodes: ['s1', 's4'] }, { label: '主管', nodes: ['s2'] }, { label: '财务', nodes: ['s3'] }],
      nodes: [{ id: 's1', label: '提交' }, { id: 's2', label: '通过？', type: 'diamond' },
        { id: 's3', label: '付款' }, { id: 's4', label: '修改' }],
      edges: [{ from: 's1', to: 's2' }, { from: 's2', to: 's3', label: '通过' },
        { from: 's2', to: 's4', label: '退回' }, { from: 's4', to: 's1', label: '重提' }],
    }
    const blank = { title: '空白', nodes: [], edges: [] }
    const canvas = await call('files', { kind: 'doc', name: blank.title, doc: blank })
    const url = 'docs/' + canvas.id + '/edit'
    modelEdit = { swimlane }
    const generated = await call('generate', { prompt })
    assert.match(sent.messages[0].content, /"swimlane":\{/)
    streamEdit = res => res.end(delta(JSON.stringify(modelEdit)) + 'data: [DONE]\n\n')
    const res = await fetch(origin + '/api/' + url, {
      method: 'POST', body: JSON.stringify({ version: 1, prompt }),
      headers: { origin, cookie: [...cookies.values()].join('; '), 'content-type': 'application/json', accept: 'application/x-ndjson' },
    })
    const list = events(await res.text())
    streamEdit = undefined
    assert.ok(list.some(event => event.status === '已规划 12 个图形、4 条连线'))
    for (const doc of [generated, list.at(-1).doc]) {
      const byName = new Map(doc.nodes.map(n => [n.label, n]))
      assert.ok(byName.get('员工').x < byName.get('主管').x && byName.get('主管').x < byName.get('财务').x)
      for (const [role, task] of [['员工', '提交'], ['主管', '通过？'], ['财务', '付款'], ['员工', '修改']]) {
        assert.equal(byName.get(role).x, byName.get(task).x)
      }
      assert.ok(byName.get('修改').y > byName.get('提交').y)
      const labels = new Map(doc.nodes.map(n => [n.id, n.label]))
      assert.deepEqual(doc.edges.map(e => [labels.get(e.from), labels.get(e.to), e.label]), [
        ['提交', '通过？', ''], ['通过？', '付款', '通过'], ['通过？', '修改', '退回'], ['修改', '提交', '重提'],
      ])
      assert.equal(doc.edges[2].end, 'right')
    }
    await call(path + '/edit', { ...requestEdit, prompt }, 502)
    const withReturn = {
      ...swimlane,
      lanes: [{ label: '员工', nodes: ['s1', 's4'] }, { label: '主管', nodes: ['s2', 's5'] }, swimlane.lanes[2]],
      nodes: [...swimlane.nodes.slice(0, 2), { id: 's5', label: '驳回' }, ...swimlane.nodes.slice(2)],
      edges: [swimlane.edges[0], { from: 's2', to: 's5' }, { from: 's5', to: 's4' },
        swimlane.edges[1], { from: 's4', to: 's2', label: '重提' }],
    }
    for (const direction of ['vertical', 'horizontal']) {
      modelEdit = { swimlane: { ...withReturn, direction } }
      const { doc } = await call(url, { version: 1, prompt })
      const arrivals = new Set(doc.edges.map(e => e.to + e.end))
      for (const e of doc.edges) assert.ok(!arrivals.has(e.from + e.start), direction + ' incoming and outgoing connectors share a port')
      assert.deepEqual(doc.edges.filter(e => e.dash).map(e => e.label), ['重提'])
    }
    modelEdit = { swimlane: { ...swimlane, edges: [{ from: 's1', to: 's2', label: '交接审核单据' }] } }
    const handoff = await call('generate', { prompt })
    const [from, to] = handoff.nodes.filter(node => ['提交', '通过？'].includes(node.label))
    assert.ok(to.x - from.x - (from.boxWidth + to.boxWidth) / 2 >= 6 * 15 + 40)
    for (const invalid of [
      { lanes: swimlane.lanes.slice(0, 2) },
      { lanes: [...swimlane.lanes, swimlane.lanes[0]] },
      { nodes: [...swimlane.nodes, swimlane.nodes[0]] },
      { edges: [{ from: 's1', to: 'missing' }] },
      { edges: [{ from: 's1', to: 's1' }] },
      { nodes: Array.from({ length: 98 }, (_, i) => ({ id: 'x' + i, label: '步骤' })) },
    ]) {
      modelEdit = { swimlane: { ...swimlane, ...invalid } }
      await call(url, { version: 1, prompt }, 502)
    }
    modelEdit = { swimlane, sequence: tcpSequence }
    await call(url, { version: 1, prompt }, 502)
    assert.deepEqual((await call('docs/' + canvas.id)).doc, blank)
    modelEdit = undefined
  })
  await t.test('Return editable TCP sequences through generation and streaming', async () => {
    const prompt = 'tcp连接与断连流程图'
    const blank = { title: '空白', nodes: [], edges: [] }
    const canvas = await call('files', { kind: 'doc', name: blank.title, doc: blank })
    const url = 'docs/' + canvas.id + '/edit'
    modelEdit = { sequence: tcpSequence }
    const generated = await call('generate', { prompt })
    assert.equal(generated.title, tcpSequence.title)
    assert.match(sent.messages[0].content, /"sequence":\{/)

    streamEdit = res => {
      res.write(delta('{"plan":"用两端生命线展示握手和挥手。","sequence":'))
      res.end(delta(JSON.stringify(tcpSequence) + '}') + 'data: [DONE]\n\n')
    }
    const res = await fetch(origin + '/api/' + url, {
      method: 'POST', body: JSON.stringify({ version: 1, prompt }),
      headers: { origin, cookie: [...cookies.values()].join('; '), 'content-type': 'application/json', accept: 'application/x-ndjson' },
    })
    const list = events(await res.text())
    streamEdit = undefined
    assert.ok(list.some(event => event.status === '已规划 4 个图形、1 条连线'))
    assert.ok(list.some(event => event.status === `已规划 ${generated.nodes.length} 个图形、${generated.edges.length} 条连线`))
    const { doc, reply, type } = list.at(-1)
    assert.equal(type, 'result')
    assert.match(reply, /时序图/)
    assert.equal(doc.title, blank.title)
    const ids = new Map(doc.nodes.map((n, i) => [n.id, generated.nodes[i].id]))
    assert.deepEqual(doc.nodes.map(n => ({ ...n, id: ids.get(n.id) })), generated.nodes)
    assert.deepEqual(doc.edges.map(e => ({ ...e, from: ids.get(e.from), to: ids.get(e.to) })), generated.edges)

    const request = { version: 1, prompt }
    const occupied = await call(path + '/edit', { ...requestEdit, selection: [], prompt }, 502)
    assert.match(occupied.message, /仅空白画布/)
    assert.doesNotMatch(sent.messages[0].content, /"sequence":\{/)
    modelEdit = { ...modelEdit, addNodes: [{ id: 'a1' }] }
    assert.match((await call(url, request, 502)).message, /不能与其他画布操作混用/)
    modelEdit = { sequence: { ...tcpSequence, steps: [{ kind: 'message', from: 'client', to: 'missing', label: '无效' }] } }
    assert.match((await call(url, request, 502)).message, /不存在的参与者/)
    assert.deepEqual((await call('docs/' + canvas.id)).doc, blank)
    modelEdit = undefined
  })
  await t.test('Stream plans early and send only validated canvases', { timeout: 5000 }, async () => {
    const gate = Promise.withResolvers()
    streamEdit = async res => {
      res.write('data: {"choices":[{"delta":{"reasoning_content":"private"}}]}\n\n')
      const chunk = Buffer.from(delta('```json\n{"plan":"精简'))
      const split = chunk.indexOf('精') + 1
      res.write(chunk.subarray(0, split))
      res.write(chunk.subarray(split))
      await gate.promise
      res.write(delta('文字","nodes":[{"id":"n0","label":"申请单"}],'))
      res.write(delta('"reply":"已精简"}\n```'))
      res.end('data: {"choices":[],"usage":{"total_tokens":42}}\n\ndata: [DONE]\n\n')
    }
    const response = await stream()
    assert.match(response.headers.get('content-type'), /application\/x-ndjson/)
    assert.equal(response.headers.get('x-accel-buffering'), 'no')
    const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
    let text = ''
    try {
      while (!text.includes('精简')) {
        const { done, value } = await reader.read()
        assert.equal(done, false)
        text += value
      }
      assert.ok(!text.includes('"doc"'))
      assert.deepEqual(await call(path), saved)
    } finally {
      gate.resolve()
    }
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      text += value
    }
    assert.doesNotMatch(text, /private|reasoning_content|```/)
    const list = events(text)
    assert.ok(list.some(e => e.status?.includes('已处理 7 字')))
    assert.deepEqual(list.filter(e => e.plan).map(e => e.plan), ['精简', '精简文字'])
    assert.ok(list.some(e => e.status?.includes('1 个图形')))
    assert.equal(list.at(-1).type, 'result')
    assert.equal(list.at(-1).doc.nodes[0].label, '申请单')
    assert.equal(list.at(-1).reply, '已精简')
    const db = new DatabaseSync(join(dir, 'openprocesson.db'), { readOnly: true })
    assert.equal(db.prepare('SELECT tokens FROM events ORDER BY id DESC LIMIT 1').get().tokens, 42)
    db.close()
    assert.equal((await asAdmin('admin/state')).today.users, 1)
  })
  await t.test('Allow incremental reasoning and complete plans in the editor', async () => {
    const first = '先标出提交和审批两步。\n'
    const next = '图形'.repeat(550) + '最后添加连线。'
    const plan = '检查审批分支。'.repeat(70) + '标出终点。'
    streamEdit = res => {
      for (const part of [{ reasoning_content: first }, { reasoning: next }]) {
        res.write('data: ' + JSON.stringify({ choices: [{ delta: part }] }) + '\n\n')
      }
      res.end(delta(JSON.stringify({ plan, reply: '请确认图形。' })) + 'data: [DONE]\n\n')
    }
    const list = events(await (await stream({ includeThinking: true })).text())
    assert.deepEqual(list.filter(e => e.type === 'thinking').map(e => e.text), [first, next])
    assert.equal(list.filter(e => e.plan).at(-1).plan, plan)
    assert.equal(list.at(-1).type, 'result')
    assert.deepEqual(list.at(-1).doc, saved.doc)
    assert.ok(!JSON.stringify(list.at(-1)).includes(first.trim()))

    streamEdit = undefined
    modelEdit = { plan, reply: '请确认图形。' }
    modelThinking = first
    const fallback = events(await (await stream({ includeThinking: true })).text())
    modelThinking = undefined
    assert.equal(fallback.find(e => e.type === 'thinking').text, first)
    assert.equal(fallback.find(e => e.plan).plan, plan)
    assert.deepEqual(await call(path), saved)
  })
  await t.test('Discard interrupted or invalid streams and accept a single JSON response', async () => {
    for (const reply of [
      delta('{"reply":"完整 JSON 但连接中断"}'),
      delta('{"nodes":[{"id":"n1","label":"越界"}]}') + 'data: [DONE]\n\n',
    ]) {
      streamEdit = res => res.end(reply)
      const list = events(await (await stream()).text())
      assert.equal(list.at(-1).type, 'error')
      assert.ok(!list.some(event => event.doc))
    }
    streamEdit = undefined
    modelEdit = { reply: '需要哪些步骤？' }
    const fallback = events(await (await stream()).text()).at(-1)
    assert.equal(fallback.reply, modelEdit.reply)
    assert.deepEqual(fallback.doc, saved.doc)
    assert.deepEqual(await call(path), saved)
  })
  await t.test('Discard results when the canvas changes during streaming', async () => {
    const gate = Promise.withResolvers()
    streamEdit = async res => {
      res.write(delta('{"plan":"改名",'))
      await gate.promise
      res.end(delta('"nodes":[{"id":"n0","label":"旧结果"}]}') + 'data: [DONE]\n\n')
    }
    const response = await stream()
    try {
      await call(path, { version: saved.version, doc: saved.doc }, 200, 'PUT')
    } finally {
      gate.resolve()
    }
    const list = events(await response.text())
    assert.equal(list.at(-1).type, 'error')
    assert.match(list.at(-1).message, /画布已变更/)
    assert.ok(!list.some(event => event.doc))
  })
  assert.ok(!JSON.stringify(await asAdmin('admin/state')).includes(key))
  const usageBeforeBackup = (await usageOf()).usage.all
  const { file } = await admin('backup')
  assert.ok(!readFileSync(join(dir, file), 'utf8').includes(key))
  await admin('verify', { file })
  await call('batch', { action: 'trash', ids: [id] })
  await admin('restore', { file })
  assert.equal((await call('docs/' + id)).doc.title, '新图')
  assert.equal((await call(path)).zoom, 0.9)
  assert.deepEqual((await call('docs/legacy')).doc, graph)
  const legacyBackup = JSON.parse(readFileSync(join(dir, file), 'utf8'))
  for (const entry of legacyBackup.entries) delete entry.zoom
  writeFileSync(join(dir, file), JSON.stringify(legacyBackup))
  await admin('restore', { file })
  assert.equal((await call(path)).zoom, null)
  assert.deepEqual((await usageOf()).usage.all, usageBeforeBackup)
  await t.test('Share default and custom autosave delays between editor and admin', async () => {
    assert.equal((await asAdmin('admin/state')).preferences.delay, 2000)
    assert.equal((await call(path)).delay, 2000)
    await admin('settings', { delay: 750, limit: 100, retention: 30, prompt: '', interval: 0 })
    assert.equal((await asAdmin('admin/state')).preferences.delay, 750)
    assert.equal((await call(path)).delay, 750)
  })
  await t.test('Batch operations use file IDs and allow copying to a folder or the root', async () => {
    const destination = await call('files', { kind: 'folder', name: '其他' })
    const originals = await Promise.all(
      Array.from({ length: 3 }, () => call('files', { kind: 'doc', name: '同名图纸', doc: graph, parent: sub.id })),
    )
    const [first, second, untouched] = originals.map((entry) => entry.id)
    const ids = [first, second]
    const read = (id) => call('docs/' + id)
    for (const action of ['move', 'copy']) {
      await call('batch', { action, ids, parent: untouched }, 400)
    }
    assert.equal((await read(untouched)).parent, sub.id)
    assert.equal((await read(first)).parent, sub.id)
    assert.equal((await read(second)).parent, sub.id)
    assert.equal((await call('files?q=同名图纸')).filter((entry) => entry.match).length, 3)

    const copies = await call('batch', { action: 'copy', ids, parent: destination.id })
    assert.equal(copies.length, 2)
    assert.notEqual(copies[0].id, copies[1].id)
    for (const { id } of copies) {
      const duplicate = await read(id)
      assert.equal(duplicate.parent, destination.id)
      assert.deepEqual(duplicate.doc, { ...graph, title: '同名图纸 副本' })
    }
    const [atRoot] = await call('batch', { action: 'copy', ids: [first], parent: null })
    const [inPlace] = await call('batch', { action: 'copy', ids: [first] })
    assert.equal((await read(atRoot.id)).parent, null)
    assert.equal((await read(inPlace.id)).parent, sub.id)
    assert.equal((await read(first)).parent, sub.id)
    assert.equal((await read(second)).parent, sub.id)

    await call('batch', { action: 'move', ids, parent: destination.id })
    await call('batch', { action: 'trash', ids })
    for (const id of ids) await call('docs/' + id, undefined, 404)
    assert.equal((await read(untouched)).parent, sub.id)
    for (const { id } of copies) assert.equal((await read(id)).parent, destination.id)
    await call('batch', { action: 'restore', ids })
    for (const id of ids) assert.equal((await read(id)).parent, destination.id)
  })
  await t.test('Prefer OpenProcesson device headers and accept legacy registrations', async t => {
    const db = new DatabaseSync(join(dir, 'openprocesson.db'), { readOnly: true })
    t.after(() => db.close())
    const headers = { 'content-type': 'application/json' }
    for (const prefix of ['ProcessOff', 'OpenProcess', 'OpenProcesson']) {
      headers[`X-${prefix}-Hostname`] = prefix + '-host'
      headers[`X-${prefix}-Username`] = prefix + '-user'
      const response = await fetch(origin + '/oauth/register', {
        method: 'POST',
        headers,
        body: JSON.stringify({ redirect_uris: ['http://127.0.0.1/callback'] }),
      })
      assert.equal(response.status, 201)
      const { client_id } = await response.json()
      const client = db.prepare('SELECT hostname, username FROM oauth_clients WHERE id=?').get(client_id)
      assert.equal(client.hostname, prefix + '-host')
      assert.equal(client.username, prefix + '-user')
    }
  })
  await t.test('Authorize, refresh, draw, retry, download, isolate and revoke MCP access', async t => {
    const other = chineseCookies()
    const asOther = (url, body, status) => call(url, body, status, undefined, other)
    await login('second', other)
    await asAdmin('connections', undefined, 401)
    await grant(origin, cookies, '拒绝连接', { decision: 'deny', device: { hostname: 'denied' } })
    assert.deepEqual(await call('connections'), [])
    const primary = await grant(origin, cookies, '工作电脑', {
      device: { hostname: 'build-01', username: 'alice' },
      manual: { hostname: 'other' },
    })
    const secret = primary.token
    const [connection] = await call('connections')
    assert.equal(connection.name, '工作电脑')
    assert.equal(connection.hostname, 'build-01')
    assert.equal(connection.username, 'alice')
    assert.ok(!JSON.stringify(connection).includes(secret))
    assert.deepEqual(await asOther('connections'), [])
    await asOther('connections/revoke', { id: connection.id })
    const secondary = await grant(origin, cookies, '工作电脑', {
      device: { hostname: 'build-02' }, manual: { username: ' 李明 ' },
    })
    const secondKey = secondary.token
    const secondConnection = (await call('connections')).find(item => item.id !== connection.id)
    assert.equal(secondConnection.hostname, 'build-02')
    assert.equal(secondConnection.username, '李明')
    const foreign = (await grant(origin, other, '其他账号')).token
    const [unlabelled] = await asOther('connections')
    assert.equal(unlabelled.hostname, null)
    assert.equal(unlabelled.username, null)
    const endpoint = new URL('/mcp', origin)
    const bearer = token => ({ Authorization: 'Bearer ' + token })
    const cookie = [...cookies.values()].join('; ')
    const status = async (url, headers) => (await fetch(url, { headers })).status
    assert.equal(await status(endpoint, { cookie }), 401)
    assert.equal(await status(endpoint, bearer(primary.previous)), 401)
    const challenge = await fetch(endpoint, { headers: bearer('po_' + 'a'.repeat(43)) })
    assert.equal(challenge.status, 401)
    assert.ok(challenge.headers.get('www-authenticate').includes('/.well-known/oauth-protected-resource/mcp'))
    const reusedGrant = await grant(origin, cookies, '过期凭据')
    assert.equal((await reusedGrant.refresh(true)).status, 400)
    assert.equal(await status(endpoint, bearer(reusedGrant.token)), 401)
    assert.equal((await reusedGrant.refresh()).status, 400)
    assert.equal((await fetch(endpoint, { method: 'POST' })).status, 401)
    const malformed = await fetch(endpoint, {
      method: 'POST', headers: { ...bearer(secret), 'content-type': 'application/json' }, body: '{',
    })
    assert.equal(malformed.status, 400)
    assert.equal((await malformed.json()).error.code, -32700)
    assert.equal(await status(origin + '/api/connections', bearer(secret)), 401)
    assert.equal(await status(endpoint, { ...bearer(secret), origin: 'https://example.org' }), 403)
    const csrf = await fetch(origin + '/api/connections/revoke', {
      method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: '{"name":"test"}',
    })
    assert.equal(csrf.status, 403)

    async function connect(token) {
      const client = new Client({ name: 'test-agent', version: '1' })
      await client.connect(new StreamableHTTPClientTransport(endpoint, { requestInit: { headers: { ...bearer(token), cookie: 'op_language=zh-CN' } } }))
      t.after(() => client.close())
      return client
    }
    const client = await connect(secret)
    assert.equal(client.getServerVersion().name, 'openprocesson')
    const otherClient = await connect(foreign)
    assert.deepEqual((await client.listTools()).tools.map(tool => tool.name).sort(),
      ['create_diagram', 'edit_diagram', 'find_diagrams', 'get_diagram', 'list_folders'])
    const draw = (args, agent = client) => agent.callTool({ name: 'create_diagram', arguments: args })
    const read = (id, agent = client) => agent.callTool({ name: 'get_diagram', arguments: { id } })
    const folders = async () => (await client.callTool({ name: 'list_folders' })).structuredContent.folders
    const request = {
      requestId: randomUUID(), title: '请假审批图',
      graph: {
        nodes: [{ id: 'a', label: '申请' }, { id: 'b', label: '批准？', type: 'diamond' },
          { id: 'c', label: '通过' }, { id: 'd', label: '退回' }],
        edges: [{ from: 'a', to: 'b' }, { from: 'b', to: 'c', label: '是' }, { from: 'b', to: 'd', label: '否' }],
      },
    }
    const before = (await usageOf()).usage.all
    const [first, next, retry] = await Promise.all([draw(request), draw({ ...request, requestId: randomUUID() }), draw(request)])
    assert.ok(!first.isError, first.content[0].text)
    const { id, folderId, editUrl, downloadUrl } = first.structuredContent
    assert.equal(editUrl, origin + '/editor/' + id)
    assert.equal(retry.structuredContent.id, id)
    assert.equal(next.structuredContent.folderId, folderId)
    assert.notEqual(next.structuredContent.id, id)
    assert.deepEqual((await folders()).filter(f => f.name === 'MCP'), [{ id: folderId, name: 'MCP', parent: null }])
    assert.equal((await draw({ ...request, title: '冲突' })).isError, true)
    assert.equal(first.content[1].mimeType, 'image/png')
    const png = Buffer.from(first.content[1].data, 'base64')
    assert.equal(png.subarray(1, 4).toString(), 'PNG')
    const downloaded = await fetch(downloadUrl, { headers: bearer(secret) })
    assert.equal(downloaded.status, 200)
    assert.deepEqual(Buffer.from(await downloaded.arrayBuffer()), png)
    assert.equal(await status(downloadUrl, bearer(foreign)), 404)
    assert.equal((await read(id, otherClient)).isError, true)
    assert.equal((await draw({ ...request, folderId }, otherClient)).isError, true)
    const { doc, version } = await call('docs/' + id)
    assert.equal(doc.nodes.length, 4)
    assert.ok(doc.nodes[1].y > doc.nodes[0].y)
    await call('docs/' + id, { version, doc: { ...doc, title: '网页已编辑' } }, 200, 'PUT')
    assert.equal((await read(id)).structuredContent.title, '网页已编辑')
    assert.equal((await usageOf()).usage.all.calls, before.calls)

    const change = (args, agent = client) =>
      agent.callTool({ name: 'edit_diagram', arguments: { requestId: randomUUID(), id, ...args } })
    const lookup = async (query, agent = client) =>
      (await agent.callTool({ name: 'find_diagrams', arguments: { query } })).structuredContent.diagrams
    const failed = async (args, pattern, agent) => {
      const response = await change(args, agent)
      assert.equal(response.isError, true)
      assert.match(response.content[0].text, pattern)
    }
    const opened = (await read(id)).structuredContent
    assert.deepEqual(opened.nodes.map(n => n.id), ['a', 'b', 'c', 'd'])
    assert.deepEqual(opened.edges.map(e => [e.id, e.from, e.to]), [['e0', 'a', 'b'], ['e1', 'b', 'c'], ['e2', 'b', 'd']])
    const revision = {
      requestId: randomUUID(), version: opened.version,
      changes: {
        title: '请假审批图 100%', nodes: [{ id: 'a', label: '提交申请', color: '#dcf7ed' }],
        edges: [{ id: 'e1', label: '同意' }], addNodes: [{ id: 'hr', label: '人事备案' }],
        addEdges: [{ from: 'c', to: 'hr', label: '归档' }], deleteNodes: ['d'],
      },
    }
    const revised = await change(revision)
    assert.ok(!revised.isError, revised.content[0].text)
    assert.equal(revised.content[1].mimeType, 'image/png')
    const edited = revised.structuredContent
    assert.equal(edited.id, id)
    assert.equal(edited.editUrl, editUrl)
    assert.equal(edited.version, opened.version + 1)
    assert.equal(edited.title, '请假审批图 100%')
    assert.deepEqual(edited.nodes.map(n => [n.id, n.label]),
      [['a', '提交申请'], ['b', '批准？'], ['c', '通过'], ['hr', '人事备案']])
    assert.deepEqual(edited.edges.map(e => [e.id, e.from, e.to, e.label]),
      [['e0', 'a', 'b', ''], ['e1', 'b', 'c', '同意'], ['e2', 'c', 'hr', '归档']])
    assert.equal(edited.nodes[1].x, opened.nodes[1].x)
    const repeated = (await change(revision)).structuredContent
    assert.equal(repeated.version, edited.version)
    assert.match(repeated.notice, /已完成/)
    await failed({ ...revision, changes: { title: '冲突' } }, /不同参数/)
    await failed({ version: opened.version, changes: { title: '过期' } }, /已在别处更新/)
    const latest = { version: edited.version }
    await failed(latest, /其中一项/)
    await failed({ ...latest, changes: {} }, /没有包含/)
    await failed({ ...latest, changes: { nodes: [{ id: 'missing', label: '' }] } }, /图形不存在/)
    await failed({ ...latest, changes: { edges: [{ id: 'e0', from: 'c' }] } }, /不支持的字段/)
    await failed({ ...latest, changes: { addNodes: [{ id: 'a' }] } }, /已被占用/)
    await failed({ ...latest, changes: { title: '越权' } }, /不存在/, otherClient)
    assert.equal((await read(id)).structuredContent.version, edited.version)
    assert.equal((await usageOf()).usage.all.calls, before.calls)
    assert.deepEqual((await lookup('审批图 100%')).map(d => [d.id, d.folder, d.editUrl]), [[id, 'MCP', editUrl]])
    assert.deepEqual(await lookup('%'), await lookup('100%'))
    assert.deepEqual(await lookup('100%', otherClient), [])
    assert.ok((await lookup('')).length >= 2)

    // Restore the version saved before the agent's edit, as the web page does.
    await call('docs/' + id + '/restore', { version: edited.version, target: opened.version })
    const restored = (await read(id)).structuredContent
    assert.deepEqual(restored.nodes, opened.nodes)

    await admin('settings', { delay: 750, limit: 100, retention: 30, prompt: '', interval: 0, daily: 100 })
    modelEdit = { nodes: [{ id: 'n1', label: '主管批准？' }], reply: '已改为主管审批' }
    const spoken = { requestId: randomUUID(), version: restored.version, prompt: '把批准改成主管批准' }
    const [asked, again] = await Promise.all([change(spoken), change(spoken)])
    assert.ok(!asked.isError, asked.content[0].text)
    for (const { structuredContent: data } of [asked, again, await change(spoken)]) {
      assert.equal(data.version, restored.version + 1)
      assert.equal(data.nodes[1].label, '主管批准？')
    }
    assert.equal(asked.structuredContent.reply, '已改为主管审批')
    assert.equal((await usageOf()).usage.all.calls, before.calls + 1)
    modelEdit = { reply: '要改哪一步？' }
    const unclear = { requestId: randomUUID(), version: restored.version + 1, prompt: '改一下' }
    const question = (await change(unclear)).structuredContent
    assert.equal(question.reply, '要改哪一步？')
    assert.equal(question.version, restored.version + 1)
    await failed(unclear, /没有改动图纸/)
    assert.equal((await usageOf()).usage.all.calls, before.calls + 2)
    await failed({ version: restored.version, prompt: '过期修改' }, /已在别处更新/)
    assert.equal((await usageOf()).usage.all.calls, before.calls + 2)

    // The owner saves in the browser while the model is still answering.
    const open = await call('docs/' + id)
    whileDrawing = () => call('docs/' + id, { version: open.version, doc: { ...open.doc, title: '用户刚改的' } }, 200, 'PUT')
    modelEdit = { nodes: [{ id: 'n0', label: '不应保存' }] }
    await failed({ version: open.version, prompt: '修改开始步骤' }, /已在别处更新/)
    whileDrawing = undefined
    const kept = (await read(id)).structuredContent
    assert.equal(kept.title, '用户刚改的')
    assert.equal(kept.nodes[0].label, '申请')
    assert.equal((await usageOf()).usage.all.calls, before.calls + 3)
    before.calls += 3

    const destination = await call('files', { kind: 'folder', name: '指定目录' })
    const ai = { requestId: randomUUID(), title: 'AI 生成', folderId: destination.id, prompt: '请画审批流程' }
    modelEdit = graph
    await admin('settings', { delay: 750, limit: 100, retention: 30, prompt: '', interval: 0, daily: before.calls + 1 })
    const [generated, replay] = await Promise.all([draw(ai), draw(ai)])
    assert.ok(!generated.isError, generated.content[0].text)
    assert.equal(generated.structuredContent.folderId, destination.id)
    assert.equal(replay.structuredContent.id, generated.structuredContent.id)
    assert.equal((await draw(ai)).structuredContent.id, generated.structuredContent.id)
    assert.match((await draw({ ...ai, requestId: randomUUID() })).content[0].text, /已用完/)
    const after = (await usageOf()).usage.all
    assert.equal(after.calls, before.calls + 1)
    assert.equal(after.created, before.created + 3)
    await call('batch', { action: 'trash', ids: [destination.id, folderId] })
    assert.equal((await read(id)).isError, true)
    assert.equal((await draw({ ...request, requestId: randomUUID(), folderId })).isError, true)
    assert.ok(!(await folders()).some(f => f.id === folderId))
    const replacement = await draw({ ...request, requestId: randomUUID() })
    assert.notEqual(replacement.structuredContent.folderId, folderId)
    await call('batch', { action: 'restore', ids: [folderId] })
    const reused = await draw({ ...request, requestId: randomUUID() })
    assert.equal(reused.structuredContent.folderId, replacement.structuredContent.folderId)
    await call('connections/revoke', { id: connection.id })
    assert.equal((await primary.refresh()).status, 400)
    assert.equal(await status(downloadUrl, bearer(secret)), 401)
    assert.equal(await status(downloadUrl, bearer(secondKey)), 200)
    await asAdmin('admin/users/status', { id: user, disabled: true })
    assert.equal(await status(downloadUrl, bearer(secondKey)), 401)
    assert.equal((await secondary.refresh()).status, 400)
    await asAdmin('admin/users/status', { id: user, disabled: false })
    assert.equal(await status(downloadUrl, bearer(secondKey)), 401)
  })
  await t.test('Expose no-login demo editor and login links without weakening auth', async () => {
    const loginHtml = await (await fetch(origin + '/login')).text()
    assert.match(loginHtml, /name="robots" content="noindex"/)
    assert.match(loginHtml, /href="\/demo"/)
    assert.match(loginHtml, /https:\/\/github\.com\/smartian1\/OpenProcesson/)
    const demoEn = await fetch(origin + '/demo')
    assert.equal(demoEn.status, 200)
    assert.equal(demoEn.headers.get('content-language'), 'en')
    const demoEnHtml = await demoEn.text()
    assert.ok(demoEnHtml.includes('rel="canonical" href="' + origin + '/demo"'))
    assert.match(demoEnHtml, /<title>Interactive Mermaid Flowchart Demo/)
    assert.match(demoEnHtml, /<meta name="editor-mode" content="demo">/)
    assert.match(demoEnHtml, /Reset demo/)
    const demoZh = await fetch(origin + '/demo', { headers: { cookie: 'op_language=zh-CN' } })
    assert.equal(demoZh.status, 200)
    assert.equal(demoZh.headers.get('content-language'), 'zh-CN')
    assert.match(await demoZh.text(), /重置示例/)
    const demoData = await fetch(origin + '/api/demo')
    assert.equal(demoData.status, 200)
    const payload = await demoData.json()
    assert.equal(payload.demo, true)
    assert.equal(payload.doc.title, 'Order checkout')
    assert.equal(payload.doc.nodes.length, 9)
    assert.equal((await fetch(origin + '/app.js')).status, 200)
    assert.equal((await fetch(origin + '/api/files')).status, 401)
    assert.equal((await fetch(origin + '/api/components')).status, 401)
    const diagrams = await fetch(origin + '/diagrams', { redirect: 'manual' })
    assert.equal(diagrams.status, 302)
    assert.equal(diagrams.headers.get('location'), '/login?next=%2Fdiagrams')
  })
})
