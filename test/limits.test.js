import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { spawn } from 'node:child_process'
import { randomBytes, randomUUID } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { googleCredential, googleEnv } from './google.js'
import { sequence } from '../public/graph.js'

test('Verify Google identities, isolate legacy accounts and enforce daily generation limits', { skip: process.platform === 'win32' }, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'openprocesson-test-'))
  const credentials = join(dir, 'credentials')
  mkdirSync(credentials)
  writeFileSync(join(credentials, 'model-key'), randomBytes(32))
  let calls = 0
  const mock = createServer((_req, res) => {
    calls++
    res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(sequence('申请→审批')) } }] }))
  })
  mock.listen(0, '127.0.0.1')
  await once(mock, 'listening')
  const free = createServer()
  free.listen(0, '127.0.0.1')
  await once(free, 'listening')
  const port = free.address().port
  free.close()
  const archived = new DatabaseSync(join(dir, 'processoff.db'))
  archived.exec(`CREATE TABLE users(id TEXT PRIMARY KEY, username TEXT, phone TEXT NOT NULL, salt TEXT, digest TEXT);
    INSERT INTO users VALUES ('previous','first','13800000000','s','d');
    CREATE TABLE api_keys(owner TEXT REFERENCES users(id), digest TEXT);
    INSERT INTO api_keys VALUES ('previous','old');`)
  archived.close()
  const child = spawn(process.execPath, ['--import', 'tsx', '--import', './test/captcha-fixture.js',
    'server/index.ts'], {
    env: { ...process.env, ...googleEnv, PORT: String(port), OPENPROCESSON_DATA: dir, CREDENTIALS_DIRECTORY: credentials,
      MODEL_URL: 'http://127.0.0.1:' + mock.address().port + '/v1', MODEL_NAME: 'mock', MODEL_KEY: '' },
  })
  t.after(async () => {
    mock.close()
    if (child.exitCode === null) {
      child.kill()
      await once(child, 'exit')
    }
    rmSync(dir, { recursive: true, force: true })
  })
  await Promise.race([once(child.stdout, 'data'), once(child, 'exit').then(() => { throw Error('Server failed to start') })])
  const origin = 'http://127.0.0.1:' + port
  const personalCookies = new Map()
  const adminCookies = new Map()
  async function call(path, body) {
    const cookies = path === 'session' || path.startsWith('admin/') ? adminCookies : personalCookies
    const res = await fetch(origin + '/api/' + path, {
      method: body ? 'POST' : 'GET',
      body: JSON.stringify(body),
      headers: { origin, cookie: [...cookies.values()].join('; '), 'content-type': 'application/json' },
    })
    for (const value of res.headers.getSetCookie()) cookies.set(value.split('=')[0], value.split(';')[0])
    return { status: res.status, ...await res.json() }
  }
  async function challenge(scene) {
    const { id, image } = await call('captcha?scene=' + scene)
    return { captchaId: id, captcha: Buffer.from(image.split(',')[1], 'base64').toString() }
  }
  const adminPassword = randomUUID()
  assert.equal((await call('session', { initialize: true, password: adminPassword, ...await challenge('admin') })).status, 200)
  for (const path of ['sms/register', 'register', 'login', 'admin/sms', 'keys']) {
    assert.equal((await call(path, {})).status, 404)
  }
  const db = new DatabaseSync(join(dir, 'processoff.db'))
  t.after(() => db.close())
  const signIn = async claims => call('google', await googleCredential(origin, personalCookies, 'first', claims))
  for (const claims of [{ aud: 'wrong' }, { azp: 'wrong' }, { iss: 'wrong' }, { email_verified: false }, { exp: 1 }, { nonce: 'other' }]) {
    assert.equal((await signIn(claims)).status, 401)
  }
  assert.equal((await call('google', { credential: 'invalid' })).status, 401)
  assert.equal((await call('admin/state')).users.total, 0)
  const login = await googleCredential(origin, personalCookies, 'first')
  const nonce = personalCookies.get('op_nonce')
  assert.equal((await call('google', login)).status, 200)
  personalCookies.set('op_nonce', nonce)
  assert.equal((await call('google', login)).status, 401)
  assert.equal((await signIn({ email: 'changed@example.org' })).status, 200)
  const [current] = (await call('admin/users/search', { query: 'changed@example.org' })).items
  assert.notEqual(current.id, 'previous')
  assert.equal((await call('admin/state')).users.total, 1)
  assert.equal((await signIn({ sub: 'other', email: 'changed@example.org' })).status, 200)
  assert.equal((await call('admin/state')).users.total, 2)
  assert.equal((await signIn()).status, 200)
  assert.equal(db.prepare('SELECT id FROM legacy_users').get().id, 'previous')
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), [])

  const settings = { action: 'settings', delay: 400, limit: 100, retention: 30, prompt: '', interval: 0 }
  assert.equal((await call('admin/action', { ...settings, daily: 1001 })).status, 400)
  assert.equal((await call('admin/action', { ...settings, daily: 2 })).status, 200)
  assert.equal((await call('generate', { prompt: '' })).status, 400)
  const results = await Promise.all([1, 2, 3].map(() => call('generate', { prompt: '流程' })))
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 200, 429])
  assert.equal(calls, 2)
  assert.match(results.find((r) => r.status === 429).message, /2 requests per day/)
  // Administrator connection tests are not limited, and the quota returns the next day.
  assert.equal((await call('admin/action', { action: 'test', id: 'env' })).status, 200)
  assert.deepEqual((await call('admin/state')).today, { users: 1, calls: 2 })
  const { usage } = (await call('admin/users/search', { query: 'first@example.org' })).items[0]
  assert.deepEqual(usage.all, { days: 1, created: 0, calls: 2, reported: 0, tokens: null })
  db.prepare("UPDATE generation_usage SET day='2000-01-01'").run()
  assert.equal((await call('generate', { prompt: '流程' })).status, 200)
  assert.equal((await call('admin/action', settings)).status, 200)
  assert.equal((await call('admin/state')).preferences.daily, 20)
})
