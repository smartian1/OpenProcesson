import { installLanguage, language, t } from './locale.js'
import Fastify, { type FastifyRequest } from 'fastify'
import { readFileSync, writeFileSync, readdirSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { hash, randomUUID, scryptSync, timingSafeEqual } from 'node:crypto'
import {
  db,
  dir,
  rows,
  one,
  run,
  check,
  get,
  set,
  migrate,
  create,
  update,
  find,
  listing,
  batch,
  transaction,
  log,
  quotaDay,
  recordActivity,
} from './store.js'
import { active, choices, configure, defaultDaily, draft, editCanvas, generate, profiles } from './models.js'
import { valid } from '../public/graph.js'
import { verifyImage } from './captcha.js'
import { account, adminSignedIn, installLogin, isClientEndpoint, isMcp, isWeb, signedIn, signOut, startSession } from './login.js'
import { demoMetadata, homePage } from './home.js'
import { installMcp } from './mcp.js'
import { authenticate, installOAuth } from './oauth.js'
import { accountSummary } from './users.js'
import { templatePage } from './templates.js'
import { customPrompt, currentGuide } from './drawing.js'

const port = Number(process.env.PORT || 4173)
const webOrigin = process.env.OPENPROCESSON_WEB_ORIGIN || process.env.OPENPROCESS_WEB_ORIGIN ||
  process.env.PROCESSOFF_WEB_ORIGIN || ''
function requestOrigin(req: FastifyRequest) {
  return isWeb(req) ? webOrigin : 'http://' + req.headers.host
}
function drawingPreferences() {
  const settings = get('preferences', {})
  return { delay: 2000, daily: defaultDaily, ...settings, prompt: customPrompt(settings.prompt) }
}
const app = Fastify({ bodyLimit: 2100000, logger: false })
installLanguage(app)
app.decorateRequest('mcpPrincipal', null)
migrate()
let attempts = 0,
  reset = 0
app.setErrorHandler((err: any, req, res) => {
  if (isClientEndpoint(req.routeOptions.url) && err.code?.startsWith('FST_ERR_CTP_')) {
    return res.code(err.statusCode === 413 ? 413 : 400).send({ error: 'invalid_request' })
  }
  if (isMcp(req) && err.code?.startsWith('FST_ERR_CTP_')) {
    const message = err.statusCode === 413 ? t('Request too large') : t('Send a valid application/json request.')
    return res.code(err.statusCode).send({ jsonrpc: '2.0', id: null, error: { code: -32700, message } })
  }
  const code = err.expected ? err.statusCode : err.statusCode === 413 ? 413 : 500
  res
    .code(code)
    .send({
      message: err.expected ? err.message : code === 413 ? t('Request too large') : t('Operation failed. Check the input or data directory.'),
    })
})
app.addHook('onRequest', async (req, res) => {
  const host = req.headers.host
  res
    .header('Cache-Control', 'no-store')
    .header('X-Content-Type-Options', 'nosniff')
    .header('X-Frame-Options', 'DENY')
  const origin = requestOrigin(req)
  const validHost = isWeb(req)
    ? 'https://' + host === webOrigin
    : ['localhost:' + port, '127.0.0.1:' + port].includes(host || '')
  check(validHost, t('Invalid host'), 403)
  check(req.headers.origin === undefined || req.headers.origin === origin, t('Invalid origin'), 403)
  if (isMcp(req)) return req.setDecorator('mcpPrincipal', authenticate(req, res, origin))
  if (isClientEndpoint(req.routeOptions.url)) return
  if (req.method === 'POST' && req.routeOptions.url === '/oauth/authorize') {
    check(req.headers.origin === origin, t('Use the authorization page.'), 403)
    return
  }
  if (req.method !== 'GET' && req.method !== 'HEAD')
    check(
      req.headers['content-type'] === 'application/json' && req.headers.origin === origin,
      t('Use the workspace.'),
      403,
    )
})
installLogin(app)
installOAuth(app, webOrigin)
installMcp(app, webOrigin)
const staticFile = (file: string, mime: string) => (req: any, res: any) =>
  res.type(mime).send(readFileSync(file))
const workspace = readFileSync('dist/index.html', 'utf8').replace('</head>', [
  '<link rel="stylesheet" href="/auth/workspace.css">',
  '<script type="module" src="/auth/workspace.js"></script>',
  '</head>',
].join(''))
function localizedPage(html: string) {
  return html.replace('lang="en"', 'lang="' + language() + '"')
    .replace(/\{\{([^}]+)\}\}/g, (_, key) => t(key)
      .replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;'))
}
for (const path of ['/admin', '/admin/overview', '/admin/users', '/admin/models', '/admin/settings', '/admin/backups'])
  app.get(path, async (_req, res) => res.type('text/html;charset=utf-8').send(localizedPage(workspace)))
function personalPage(html: string, owner: string) {
  return localizedPage(html).replace('</head>', '<meta name="workspace" content="' + encodeURIComponent(owner) + '"></head>')
}
app.get('/', async (req, res) => {
  const owner = signedIn(req)
  res.type('text/html;charset=utf-8')
  if (owner) return res.header('X-Robots-Tag', 'noindex').send(personalPage(workspace, owner))
  return res.header('Content-Language', 'en').send(homePage(requestOrigin(req), 'en'))
})
app.get('/zh', async (req, res) =>
  res.type('text/html;charset=utf-8').header('Content-Language', 'zh-CN').send(homePage(requestOrigin(req), 'zh-CN')),
)
app.get('/home.css', staticFile('public/home.css', 'text/css'))
app.get('/editor-preview.png', staticFile('docs/screenshots/editor.png', 'image/png'))
app.get('/social-preview.png', staticFile('docs/social-preview.png', 'image/png'))
app.get('/robots.txt', async (req, res) =>
  res.type('text/plain;charset=utf-8').send(['User-agent: *', 'Allow: /', 'Sitemap: ' + requestOrigin(req) + '/sitemap.xml', ''].join('\n')),
)
app.get('/sitemap.xml', async (req, res) => {
  const origin = requestOrigin(req)
  const urls = ['/', '/zh', '/demo'].map(path => '<url><loc>' + origin + path + '</loc></url>')
  return res.type('application/xml;charset=utf-8').send([
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...urls,
    '</urlset>',
  ].join('\n'))
})
for (const path of ['/diagrams', '/diagrams/:tab', '/templates'])
  app.get(path, async (req, res) => res.type('text/html;charset=utf-8').send(personalPage(workspace, account(req))))
if (existsSync('dist/assets'))
  for (const file of readdirSync('dist/assets'))
    app.get(
      '/assets/' + file,
      staticFile('dist/assets/' + file, file.endsWith('.css') ? 'text/css' : 'text/javascript'),
    )
const editor = readFileSync('public/index.html', 'utf8')
const demoDoc = JSON.parse(readFileSync('docs/checkout.json', 'utf8'))
app.get('/demo', async (req, res) =>
  res.type('text/html;charset=utf-8').send(
    localizedPage(editor).replace(/<title>[^<]*<\/title>/, demoMetadata(requestOrigin(req), language())).replace(
      '</head>',
      '<meta name="workspace" content="demo"><meta name="editor-mode" content="demo"></head>',
    ),
  ),
)
app.get('/api/demo', async () => ({ doc: demoDoc, demo: true }))
app.get('/editor/:id', async (req: any, res) => {
  const owner = account(req)
  check(one('SELECT 1 FROM entries WHERE id=? AND owner=? AND deleted IS NULL AND doc IS NOT NULL',
    req.params.id, owner), t('File not found or moved to trash'), 404)
  return res.type('text/html;charset=utf-8').send(personalPage(editor, owner))
})
for (const file of ['app.js', 'graph.js', 'style.css', 'routing.js', 'shapes.js', 'library.js'])
  app.get(
    '/' + file,
    staticFile('public/' + file, file.endsWith('.css') ? 'text/css' : 'text/javascript'),
  )
app.put('/document', async (req, res) => res.code(409).send({ message: t('Refresh and save a copy.') }))
app.get('/document', async (req) => {
  const row = find('legacy', false, account(req))
  return { doc: JSON.parse(row.doc), version: row.version }
})
app.get('/api/files', async (req: any) => {
  const owner = account(req)
  const files = listing(String(req.query.q || ''), owner)
  recordActivity(owner)
  return files
})
app.get('/api/templates', async (req: any) => {
  const page = templatePage(req.query)
  recordActivity(account(req))
  return page
})
app.get('/api/components', async (req) =>
  rows("SELECT id,doc FROM entries WHERE kind='component' AND deleted IS NULL AND owner=?", account(req)).map((r) => ({
    id: r.id,
    graph: JSON.parse(r.doc),
  })),
)
app.post('/api/components', async (req: any) =>
  transaction(() => {
    const body = req.body
    const owner = account(req)
    check(valid(body.graph) && body.graph.nodes.length, t('Invalid component'))
    const graph = { ...body.graph, title: t('Custom component') }
    return (
      one(
        "SELECT id FROM entries WHERE kind='component' AND deleted IS NULL AND doc=? AND owner=?",
        JSON.stringify(graph), owner,
      ) || create('component', null, graph.title, graph, undefined, 1, owner)
    )
  }),
)
app.post('/api/files', async (req: any) =>
  transaction(() => {
    const body = req.body
    const owner = account(req)
    const { name, kind, parent = null, doc, requestId } = body
    if (requestId) {
      check(typeof requestId === 'string' && /^[0-9a-f-]{36}$/.test(requestId), t('Invalid request ID'))
      const existing = one('SELECT owner FROM entries WHERE id=?', requestId)
      if (existing) {
        check(existing.owner === owner, t('Invalid request ID'), 409)
        return { id: requestId }
      }
    }
    return create(kind, parent, name, doc, requestId, 1, owner)
  }),
)
app.post('/api/batch', async (req: any) => transaction(() => batch(req.body, account(req))))
app.get('/api/docs/:id', async (req: any) => {
  const { params, query } = req
  const row = find(params.id, false, account(req))
  check(row.doc, t('Select a file.'))
  // Thumbnail loads use this endpoint too, but only the editor marks an open.
  if (query.open) {
    run('UPDATE entries SET opened=? WHERE id=?', Date.now(), row.id)
    recordActivity(row.owner)
  }
  return {
    doc: JSON.parse(row.doc),
    version: row.version,
    parent: row.parent,
    zoom: row.zoom,
    delay: drawingPreferences().delay,
  }
})
app.put('/api/docs/:id/zoom', { bodyLimit: 256 }, async (req: any) => {
  const zoom = req.body?.zoom
  check(Number.isFinite(zoom) && zoom >= 0.001 && zoom <= 4, t('Invalid zoom level'))
  const owner = account(req)
  const result = run(`UPDATE entries SET zoom=? WHERE id=? AND owner=?
    AND deleted IS NULL AND doc IS NOT NULL`, zoom, req.params.id, owner)
  check(result.changes, t('File not found or moved to trash'), 404)
  recordActivity(owner)
  return { ok: true }
})
app.put('/api/docs/:id', async (req: any) =>
  transaction(() => update(req.params.id, req.body.version, req.body.doc, req.body.snapshot, account(req))),
)
app.get('/api/docs/:id/history', async (req: any) =>
  rows('SELECT version,created FROM history WHERE id=? ORDER BY version DESC', find(req.params.id, false, account(req)).id),
)
app.post('/api/docs/:id/restore', async (req: any) =>
  transaction(() => {
    const { params, body } = req
    const owner = account(req)
    find(params.id, false, owner)
    const old = one('SELECT doc FROM history WHERE id=? AND version=?', params.id, body.target)
    check(old, t('Version not found'))
    return update(params.id, body.version, JSON.parse(old.doc), true, owner)
  }),
)
app.get('/api/models', async () => ({ profiles: choices(), active: active() }))
app.post(
  '/api/generate',
  async (req: any) => (await generate(active(), req.body.prompt, false, account(req))).doc,
)

app.post('/api/docs/:id/edit', async (req: any, res) => {
  const owner = account(req)
  const { id } = req.params
  const row = find(id, false, owner)
  check(row.kind === 'doc' && row.doc, t('Select a canvas.'))
  check(row.version === req.body?.version, t('Canvas changed. Refresh and try again.'), 409)
  const controller = new AbortController()
  let lastPlan = ''
  const stream = req.headers.accept === 'application/x-ndjson' ? {
    signal: controller.signal,
    // The editor opts in to provider text for this response only. Older clients get counts.
    thinking: req.body.includeThinking === true ? (text: string) => {
      res.raw.write(JSON.stringify({ type: 'thinking', text }) + '\n')
    } : undefined,
    progress(status: string, plan?: string) {
      // Keep normal HTTP errors for permissions, quota and invalid selections.
      if (!res.raw.headersSent) {
        res.hijack()
        for (const [name, value] of Object.entries(res.getHeaders())) res.raw.setHeader(name, value)
        res.raw.writeHead(200, {
          'Content-Type': 'application/x-ndjson; charset=utf-8',
          'X-Accel-Buffering': 'no',
        })
        res.raw.once('close', () => controller.abort())
      }
      const changed = plan !== undefined && plan !== lastPlan
      if (changed) lastPlan = plan
      res.raw.write(JSON.stringify({ type: 'progress', status, plan: changed ? plan : undefined }) + '\n')
    },
  } : undefined
  try {
    const { doc, reply } = await editCanvas(JSON.parse(row.doc), req.body, owner, stream)
    check(find(id, false, owner).version === row.version, t('Canvas changed. Resubmit your edits.'), 409)
    if (!stream) return { doc, reply }
    res.raw.end(JSON.stringify({ type: 'result', doc, reply }) + '\n')
  } catch (error: any) {
    if (!res.raw.headersSent) throw error
    const message = error.expected ? error.message : t('Drawing failed. Send again.')
    res.raw.end(JSON.stringify({ type: 'error', message }) + '\n')
  }
})

app.get('/api/session', async (req) => ({ initialized: !!get('auth'), authorized: adminSignedIn(req) }))
app.post('/api/session', { bodyLimit: 2048 }, async (req: any, res) => {
  const { password, logout, initialize, setupCode } = req.body || {}
  if (logout) {
    signOut(req, res, 'admin')
    return { ok: true }
  }
  verifyImage('admin', req.body)
  // Nginx limits web sign-ins per IP. Keep the local listener's own limit.
  if (!isWeb(req)) {
    if (Date.now() > reset) {
      reset = Date.now() + 60000
      attempts = 0
    }
    check(++attempts <= 8, t('Too many attempts. Try again later.'), 429)
  }
  check(
    typeof password === 'string' && password.length >= 10 && password.length <= 128,
    t('Admin passwords must contain 10 to 128 characters.'),
  )
  const credential = get('auth')
  check(credential || initialize === true, t('Set the admin password first.'), 401)
  check(!credential || !initialize, t('Admin password already set. Refresh to sign in.'), 409)
  if (credential) {
    const digest = scryptSync(password, credential.salt, 64)
    check(timingSafeEqual(Buffer.from(credential.hash, 'hex'), digest), t('Incorrect password'), 401)
  } else {
    // Serialize setup with code rotation and consume the code in the same commit.
    transaction(() => {
      check(!get('auth'), t('Admin password already set. Refresh to sign in.'), 409)
      if (isWeb(req)) {
        const code = get('adminSetup')
        check(code && code.expires > Date.now() && typeof setupCode === 'string' &&
          code.digest === hash('sha256', setupCode), t('Invalid or expired code. Get a new code.'), 403)
      }
      const salt = randomUUID()
      set('auth', { salt, hash: scryptSync(password, salt, 64).toString('hex') })
      run("DELETE FROM settings WHERE key='adminSetup'")
    })
  }
  if (!isWeb(req)) attempts = 0
  startSession(req, res, { role: 'admin' })
  log(credential ? t('Admin login') : t('Initialize admin password'))
  return { ok: true }
})
const backups = () =>
  readdirSync(dir)
    .filter((f) => /^snapshot-[0-9]+-[a-f0-9-]+\.json$/.test(f))
    .sort()
    .reverse()
function backup() {
  const file = 'snapshot-' + Date.now() + '-' + randomUUID() + '.json'
  const snapshot = {
    entries: rows('SELECT * FROM entries'),
    history: rows('SELECT * FROM history'),
    preferences: get('preferences', {}),
  }
  writeFileSync(join(dir, file), JSON.stringify(snapshot), { flag: 'wx' })
  log(t('Back up library'))
  return file
}
function restore(file: string, apply: boolean) {
  check(backups().includes(file), t('Backup not found'))
  const data = JSON.parse(readFileSync(join(dir, file), 'utf8'))
  check(Array.isArray(data.entries) && Array.isArray(data.history), t('Invalid backup format'))
  const existing = new Map(rows('SELECT id,version FROM entries').map((r) => [r.id, r.version]))
  if (apply) backup()
  db.exec('SAVEPOINT restore_data')
  try {
    db.exec('PRAGMA defer_foreign_keys=ON; DELETE FROM entries')
    for (const item of data.entries) {
      check(item.kind === 'folder' ? !item.doc : valid(JSON.parse(item.doc)), t('Diagram validation failed'))
      const version = Math.max(item.version, existing.get(item.id) || 0, Date.now()) + 1
      run(
        `INSERT INTO entries(id,parent,name,kind,doc,version,modified,opened,favorite,deleted,removed,owner,zoom)
          VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        item.id,
        item.parent,
        item.name,
        item.kind,
        item.doc,
        version,
        item.modified,
        item.opened,
        item.favorite,
        item.deleted,
        item.removed,
        item.owner ?? '',
        item.zoom ?? null,
      )
    }
    check(!one(`SELECT 1 FROM entries e LEFT JOIN entries parent ON parent.id=e.parent
      LEFT JOIN known_owners u ON u.id=e.owner
      WHERE (e.owner<>'' AND u.id IS NULL) OR parent.owner<>e.owner LIMIT 1`), t('Invalid file owner in backup'))
    for (const item of data.history) {
      check(valid(JSON.parse(item.doc)), t('Version history validation failed'))
      run('INSERT INTO history VALUES(?,?,?,?)', item.id, item.version, item.doc, item.created)
    }
    check(!rows('PRAGMA foreign_key_check').length, t('Invalid folder reference'))
    const reached = one(
      'WITH RECURSIVE tree(id) AS (SELECT id FROM entries WHERE parent IS NULL UNION ALL SELECT e.id FROM entries e JOIN tree t ON e.parent=t.id) SELECT COUNT(*) n FROM tree',
    )
    check(reached.n === data.entries.length, t('Folder cycle detected'))
    set('preferences', data.preferences)
    if (!apply) db.exec('ROLLBACK TO restore_data')
    db.exec('RELEASE restore_data')
    if (apply) log(t('Restore library'))
    return { count: data.entries.length }
  } catch (error) {
    db.exec('ROLLBACK TO restore_data; RELEASE restore_data')
    throw error
  }
}
app.get('/api/admin/state', async () => ({
  profiles: profiles(),
  active: active(),
  preferences: drawingPreferences(),
  drawingGuide: currentGuide(),
  backups: backups(),
  users: accountSummary(),
  today: one(
    'SELECT count(*) AS users, coalesce(sum(count),0) AS calls FROM generation_usage WHERE day=?',
    quotaDay(),
  ),
}))
app.post('/api/admin/action', async ({ body }: any) => {
  const { action, id } = body
  if (action === 'draft') return draft(body)
  if (action === 'test') return generate(id, t('Generate two nodes and one connector from Start to End'), true)
  if (action === 'backup') return { file: backup() }
  if (action === 'restore' || action === 'verify') return restore(body.file, action === 'restore')
  if (action === 'settings') {
    const { delay, limit, retention, prompt, interval, daily = defaultDaily } = body
    check(
      [delay, limit, retention, interval, daily].every(Number.isInteger) &&
        delay >= 200 &&
        delay <= 10000 &&
        limit > 1 &&
        limit <= 500 &&
        retention > 0 &&
        retention <= 200 &&
        daily >= 0 &&
        daily <= 1000 &&
        [0, 24, 168].includes(interval) &&
        typeof prompt === 'string' &&
        prompt.length <= 4000,
      t('Setting out of range'),
    )
    set('preferences', { delay, limit, retention, prompt, interval, daily })
    log(t('Update drawing settings'))
    return { ok: true }
  }
  return configure(id, action)
})
setInterval(() => {
  const hours = get('preferences', {}).interval
  const last = Number(backups()[0]?.split('-')[1] || 0)
  if (hours && Date.now() - last >= hours * 3600000) {
    try {
      backup()
    } catch {
      log(t('Scheduled backup'), '', t('Failed'))
    }
  }
}, 60000).unref()
await app.listen({ port, host: '127.0.0.1' })
console.log('OpenProcesson http://127.0.0.1:' + port)
