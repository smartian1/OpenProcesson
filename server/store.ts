import { t } from './locale.js'
import { DatabaseSync } from 'node:sqlite'
import { randomUUID } from 'node:crypto'
import { mkdirSync, existsSync, copyFileSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { valid } from '../public/graph.js'

export const dir = process.env.OPENPROCESSON_DATA || process.env.OPENPROCESS_DATA || process.env.PROCESSOFF_DATA || 'data'
mkdirSync(dir, { recursive: true })
// Reuse existing databases in place so SQLite also sees their WAL and journal files.
const databaseNames = ['openprocesson.db', 'openprocess.db', 'processoff.db']
const existing = databaseNames.filter(name => existsSync(join(dir, name)))
if (existing.length > 1) {
  throw Error(`Found multiple databases (${existing.join(', ')}). Set OPENPROCESSON_DATA to a directory with one database.`)
}
export const db = new DatabaseSync(join(dir, existing[0] ?? databaseNames[0]))
db.exec(`
 PRAGMA foreign_keys=ON;
 PRAGMA journal_mode=WAL;
 PRAGMA busy_timeout=3000;
`)
// Archive the old identities and their dependent tables together. Files keep
// their original owner IDs, which cannot be claimed through Google sign-in.
transaction(() => {
  if (!one("SELECT 1 FROM pragma_table_info('users') WHERE name='phone'")) return
  for (const table of ['users', 'api_keys', 'sign_in_failures', 'mcp_folders', 'mcp_requests',
    'generation_usage', 'user_activity']) {
    if (one("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?", table)) {
      db.exec(`ALTER TABLE ${table} RENAME TO legacy_${table}`)
    }
  }
})
db.exec(`
 CREATE TABLE IF NOT EXISTS users(
 id TEXT PRIMARY KEY, google_sub TEXT NOT NULL UNIQUE, username TEXT NOT NULL,
 email TEXT NOT NULL, registered INTEGER NOT NULL, disabled INTEGER NOT NULL DEFAULT 0);
 CREATE TABLE IF NOT EXISTS oauth_clients(
 id TEXT PRIMARY KEY, name TEXT NOT NULL, redirects TEXT NOT NULL, issuer TEXT NOT NULL, created INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS oauth_grants(
 digest TEXT PRIMARY KEY, owner TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 client TEXT NOT NULL REFERENCES oauth_clients(id), redirect TEXT NOT NULL, challenge TEXT NOT NULL,
 state TEXT, expires INTEGER NOT NULL, approved INTEGER NOT NULL DEFAULT 0);
 CREATE TABLE IF NOT EXISTS oauth_connections(
 id TEXT PRIMARY KEY, owner TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 client TEXT NOT NULL REFERENCES oauth_clients(id), redirect TEXT NOT NULL, created INTEGER NOT NULL,
 access TEXT NOT NULL UNIQUE, access_until INTEGER NOT NULL, expires INTEGER NOT NULL);
 CREATE INDEX IF NOT EXISTS connections_by_owner ON oauth_connections(owner,created);
 CREATE TABLE IF NOT EXISTS oauth_refresh(
 digest TEXT PRIMARY KEY, connection TEXT NOT NULL REFERENCES oauth_connections(id) ON DELETE CASCADE,
 used INTEGER NOT NULL DEFAULT 0);
 CREATE INDEX IF NOT EXISTS refresh_by_connection ON oauth_refresh(connection);
 CREATE TABLE IF NOT EXISTS mcp_folders(
 owner TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, folder TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS mcp_requests(
 owner TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, request TEXT NOT NULL,
 fingerprint TEXT NOT NULL, file TEXT NOT NULL, PRIMARY KEY(owner,request));
 CREATE TABLE IF NOT EXISTS entries(
 id TEXT PRIMARY KEY, parent TEXT REFERENCES entries(id) ON DELETE CASCADE,
 name TEXT NOT NULL, kind TEXT NOT NULL, doc TEXT, version INTEGER DEFAULT 1,
 modified INTEGER, opened INTEGER, favorite INTEGER DEFAULT 0, deleted TEXT, removed INTEGER);
 CREATE INDEX IF NOT EXISTS directory ON entries(parent,deleted);
 CREATE TABLE IF NOT EXISTS history(id TEXT REFERENCES entries(id) ON DELETE CASCADE,version INTEGER,doc TEXT,created INTEGER,PRIMARY KEY(id,version));
 CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT);
 CREATE TABLE IF NOT EXISTS profiles(id TEXT PRIMARY KEY, config TEXT, secret TEXT, tested INTEGER DEFAULT 0, enabled INTEGER DEFAULT 0);
 CREATE TABLE IF NOT EXISTS generation_usage(user TEXT, day TEXT, count INTEGER NOT NULL, PRIMARY KEY(user,day));
 CREATE TABLE IF NOT EXISTS events(id INTEGER PRIMARY KEY, created INTEGER, action TEXT, model TEXT, status TEXT, latency INTEGER, tokens INTEGER);
`)
// Keep legacy files unassigned.
if (!db.prepare("SELECT 1 FROM pragma_table_info('entries') WHERE name='owner'").get()) {
  db.exec("ALTER TABLE entries ADD COLUMN owner TEXT NOT NULL DEFAULT ''")
}
if (!one("SELECT 1 FROM pragma_table_info('entries') WHERE name='zoom'")) {
  db.exec('ALTER TABLE entries ADD COLUMN zoom REAL CHECK (zoom BETWEEN 0.001 AND 4)')
}
// Keep existing registrations, pending grants and connections unlabelled.
transaction(() => {
  for (const table of ['oauth_clients', 'oauth_grants', 'oauth_connections']) {
    for (const column of ['hostname', 'username']) {
      if (!one('SELECT 1 FROM pragma_table_info(?) WHERE name=?', table, column)) {
        db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} TEXT`)
      }
    }
  }
})
// File-library backups can still contain archived owners.
const archived = one("SELECT 1 FROM sqlite_master WHERE type='table' AND name='legacy_users'")
db.exec('CREATE TEMP VIEW known_owners AS SELECT id FROM users' +
  (archived ? ' UNION ALL SELECT id FROM legacy_users' : ''))
db.exec('CREATE INDEX IF NOT EXISTS owner_directory ON entries(owner,deleted,parent)')
db.exec("CREATE INDEX IF NOT EXISTS active_canvases ON entries(owner) WHERE kind='doc' AND deleted IS NULL")
// Keep only daily totals. Quota rows expire, while these counters survive purges
// and file-library restores. The empty day holds documents of unknown creation date.
transaction(() => {
  if (one("SELECT 1 FROM sqlite_master WHERE type='table' AND name='user_activity'")) return
  db.exec(`
    CREATE TABLE user_activity(
      user TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, day TEXT NOT NULL,
      last_active INTEGER, created INTEGER NOT NULL DEFAULT 0, calls INTEGER NOT NULL DEFAULT 0,
      reported INTEGER NOT NULL DEFAULT 0, tokens INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY(user,day)
    );
    INSERT INTO user_activity(user,day,last_active,created)
      SELECT owner,'',nullif(max(max(coalesce(modified,0),coalesce(opened,0),coalesce(removed,0))),0),count(*)
      FROM entries JOIN users ON users.id=owner WHERE kind='doc' GROUP BY owner;
    INSERT INTO user_activity(user,day,calls)
      SELECT user,day,count FROM generation_usage JOIN users ON users.id=user;
  `)
  set('usageStarted', Date.now())
})

// Quotas and analytics use the same Beijing calendar day, even for calls that
// complete after midnight.
export function quotaDay(time = Date.now()) {
  return new Date(time + 8 * 3600000).toISOString().slice(0, 10)
}

export function recordActivity(user: string, action: 'use' | 'create' | 'request' = 'use') {
  const now = Date.now()
  const day = quotaDay(now)
  run(`INSERT INTO user_activity(user,day,last_active,created,calls) VALUES(?,?,?,?,?)
    ON CONFLICT(user,day) DO UPDATE SET last_active=excluded.last_active,
      created=created+excluded.created, calls=calls+excluded.calls`,
    user, day, now, Number(action === 'create'), Number(action === 'request'))
  return day
}

export function one(sql: string, ...args: any[]): any {
  return db.prepare(sql).get(...args)
}
export function rows(sql: string, ...args: any[]): any[] {
  return db.prepare(sql).all(...args)
}
export function run(sql: string, ...args: any[]) {
  return db.prepare(sql).run(...args)
}
export function get(key: string, fallback: any = null) {
  const record = one('SELECT value FROM settings WHERE key=?', key)
  return record ? JSON.parse(record.value) : fallback
}
export function set(key: string, value: any) {
  run('INSERT OR REPLACE INTO settings VALUES(?,?)', key, JSON.stringify(value))
}
export function check(value: any, message: string, statusCode = 400): asserts value {
  if (!value) throw Object.assign(new Error(message), { statusCode, expected: true })
}
export function transaction<T>(fn: () => T): T {
  db.exec('BEGIN IMMEDIATE')
  try {
    const result = fn()
    db.exec('COMMIT')
    return result
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}
export function log(
  action: string,
  model = '',
  status = t('Success'),
  latency = 0,
  tokens: number | null = null,
) {
  run(
    'INSERT INTO events(created,action,model,status,latency,tokens) VALUES(?,?,?,?,?,?)',
    Date.now(),
    action,
    model,
    status,
    latency,
    tokens,
  )
}
export function find(id: string, includeDeleted = false, owner = '') {
  const row = one('SELECT * FROM entries WHERE id=? AND owner=?', id, owner)
  check(row && (includeDeleted || !row.deleted), t('File not found or moved to trash'), 404)
  return row
}
function nameOf(name: any) {
  check(typeof name === 'string' && name.trim() && name.trim().length <= 100, t('Names must contain 1 to 100 characters.'))
  return name.trim()
}
export function directory(parent: string | null, owner: string) {
  check(parent === null || typeof parent === 'string', t('Choose a valid destination folder.'))
  if (parent !== null) check(find(parent, false, owner).kind === 'folder', t('Choose a valid destination folder.'))
}
function encode(doc: any) {
  check(valid(doc), t('Invalid diagram format'))
  const encoded = JSON.stringify(doc)
  check(Buffer.byteLength(encoded) <= 1950000, t('File exceeds 1.95 MB'))
  return encoded
}
export function create(
  kind: string,
  parent: string | null,
  name: string,
  doc?: any,
  id = randomUUID() as string,
  version = 1,
  owner = '',
) {
  directory(parent, owner)
  check(['doc', 'folder', 'template', 'component'].includes(kind), t('Invalid file type'))
  const title = nameOf(name)
  const data = kind === 'folder' ? null : encode({ ...doc, title })
  run(
    'INSERT INTO entries(id,parent,name,kind,doc,version,modified,owner) VALUES(?,?,?,?,?,?,?,?)',
    id,
    parent,
    title,
    kind,
    data,
    version,
    Date.now(),
    owner,
  )
  if (owner) recordActivity(owner, kind === 'doc' ? 'create' : 'use')
  return { id, version }
}
export function update(id: string, version: number, doc: any, force = false, owner = '') {
  const old = find(id, false, owner)
  check(old.doc, t('Choose a diagram.'))
  check(old.version === version, t('Another window updated this file. Save a copy or refresh.'), 409)
  const title = nameOf(doc.title)
  const encoded = encode({ ...doc, title })
  const now = Date.now()
  const last = one('SELECT max(created) AS created FROM history WHERE id=?', id)
  if (force || now - last.created >= 300000) {
    run('INSERT INTO history VALUES(?,?,?,?)', id, version, old.doc, now)
    run(
      'DELETE FROM history WHERE id=? AND version NOT IN (SELECT version FROM history WHERE id=? ORDER BY version DESC LIMIT ?)',
      id,
      id,
      get('preferences', {}).retention || 30,
    )
  }
  run('UPDATE entries SET doc=?,name=?,modified=?,version=version+1 WHERE id=?', encoded, title, now, id)
  if (owner) recordActivity(owner)
  return { version: version + 1 }
}
export function migrate() {
  if (get('migrated')) return
  const file = join(dir, 'document.json')
  if (existsSync(file)) {
    const { doc, version } = JSON.parse(readFileSync(file, 'utf8'))
    check(valid(doc) && Number.isSafeInteger(version), t('Legacy document validation failed'))
    copyFileSync(file, join(dir, 'legacy-' + Date.now() + '.json'))
    transaction(() => {
      create('doc', null, doc.title || t('Untitled flowchart'), doc, 'legacy', version)
      set('migrated', true)
      log(t('Migrate legacy canvas'))
    })
  } else set('migrated', true)
}
export function batch({ ids, action, parent, name, favorite }: any, owner = '') {
  check(Array.isArray(ids) && ids.length > 0 && ids.every((id) => typeof id === 'string'), t('Select a file.'))
  const unique = [...new Set<string>(ids)]
  const results = []
  for (const id of unique) {
    const item = find(id, true, owner)
    if (item.deleted) {
      check(item.deleted === id && ['restore', 'purge'].includes(action), t('Restore the entire folder first.'))
      if (action === 'purge') {
        run('DELETE FROM entries WHERE id=?', id)
        continue
      }
      const oldParent =
        item.parent && one('SELECT id FROM entries WHERE id=? AND owner=? AND deleted IS NULL', item.parent, owner)
      if (!oldParent) run('UPDATE entries SET parent=NULL WHERE id=?', id)
      run('UPDATE entries SET deleted=NULL,removed=NULL WHERE deleted=? AND owner=?', id, owner)
      continue
    }
    switch (action) {
      case 'favorite':
        run('UPDATE entries SET favorite=? WHERE id=?', Number(!!favorite), id)
        break
      case 'rename':
        if (item.doc) update(id, item.version, { ...JSON.parse(item.doc), title: name }, true, owner)
        else run('UPDATE entries SET name=?,modified=? WHERE id=?', nameOf(name), Date.now(), id)
        break
      case 'copy':
      case 'template': {
        check(item.doc, t('Select a file.'))
        const suffix = action === 'copy' ? t(' copy') : ''
        const destination = action === 'template' ? null : parent === undefined ? item.parent : parent
        results.push(
          create(
            action === 'template' ? 'template' : 'doc',
            destination,
            item.name.slice(0, 100 - suffix.length) + suffix,
            JSON.parse(item.doc),
            undefined, 1, owner,
          ),
        )
        break
      }
      case 'move': {
        const destination = parent === undefined ? null : parent
        directory(destination, owner)
        let current = destination
        while (current) {
          check(current !== id, t('Cannot move a folder into itself or a subfolder.'))
          current = find(current, false, owner).parent
        }
        run('UPDATE entries SET parent=? WHERE id=?', destination, id)
        break
      }
      case 'trash':
        run(
          `WITH RECURSIVE tree(id) AS (SELECT ? UNION ALL SELECT e.id FROM entries e JOIN tree t ON e.parent=t.id WHERE e.deleted IS NULL AND e.owner=?)
 UPDATE entries SET deleted=?,removed=? WHERE id IN tree`,
          id,
          owner,
          id,
          Date.now(),
        )
        break
      default:
        check(false, t('Unknown action'))
    }
  }
  log(action + ' · ' + unique.length + t(' items'))
  if (owner) recordActivity(owner)
  return results
}
export function listing(query: string, owner = '') {
  const q = query.trim().toLowerCase()
  const files = rows(
    'SELECT id,name,parent,kind,version,modified,opened,favorite,deleted,removed,length(cast(doc as blob)) size FROM entries WHERE owner=? AND (deleted IS NULL OR deleted=id) ORDER BY modified DESC',
    owner,
  )
  if (q)
    for (const f of files) {
      if (f.name.toLowerCase().includes(q)) {
        f.match = f.name
        continue
      }
      if (f.deleted || f.kind === 'folder') continue
      const graph = JSON.parse(find(f.id, false, owner).doc)
      const hit = [...graph.nodes, ...graph.edges].find((n) =>
        [n.label, n.note, n.comment].some((s) => s?.toLowerCase().includes(q)),
      )
      if (hit) {
        f.match = hit.label || t('Note')
        f.node = hit.id
      }
    }
  return files
}
