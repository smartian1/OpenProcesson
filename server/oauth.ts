import { t } from './locale.js'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { hash, randomBytes, randomUUID } from 'node:crypto'
import { z } from 'zod'
import { account, isWeb } from './login.js'
import { consentPage } from './sign-in.js'
import { check, one, rows, run, transaction } from './store.js'

const hour = 3600_000
const scope = 'mcp'
const metadataPath = '/.well-known/oauth-protected-resource/mcp'
const secret = () => randomBytes(32).toString('base64url')
const digest = (value: string) => hash('sha256', value)

export type Principal = { id: string; owner: string }

export function authenticate(req: FastifyRequest, res: FastifyReply, issuer: string): Principal {
  const token = /^Bearer ([\w-]{43})$/i.exec(req.headers.authorization || '')?.[1]
  const connection = token && one(`SELECT c.id, c.owner FROM oauth_connections c
    JOIN users u ON u.id=c.owner JOIN oauth_clients a ON a.id=c.client
    WHERE c.access=? AND c.access_until>? AND a.issuer=? AND u.disabled=0`, digest(token), Date.now(), issuer)
  if (!connection) {
    const error = req.headers.authorization ? ', error="invalid_token"' : ''
    res.header('WWW-Authenticate', `Bearer resource_metadata="${issuer}${metadataPath}", scope="${scope}"${error}`)
  }
  check(connection, t('Start OpenProcesson authorization from your client.'), 401)
  return connection
}

// Recheck the grant before writing or returning a long-running tool result.
export function requireActive(principal: Principal) {
  check(one(`SELECT 1 FROM oauth_connections c JOIN users u ON u.id=c.owner
    WHERE c.id=? AND c.owner=? AND c.expires>? AND u.disabled=0`,
    principal.id, principal.owner, Date.now()), t('Connection authorization has expired.'), 401)
}

function validCallback(value: string) {
  if (!URL.canParse(value) || /[\s\\#]/.test(value)) return false
  const url = new URL(value)
  if (url.username || url.password || ['code', 'error', 'state', 'iss'].some(k => url.searchParams.has(k))) return false
  return url.protocol === 'https:' ||
    (url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))
}

// A native app can choose a new ephemeral loopback port at each login (RFC 8252).
function matchesCallback(registered: string, requested: string) {
  if (registered === requested) return true
  const loopback = /^(http:\/\/(?:127\.0\.0\.1|\[::1\]))(?::\d+)?(?=[/?]|$)/
  return loopback.test(registered) && loopback.test(requested) && validCallback(requested) &&
    registered.replace(loopback, '$1') === requested.replace(loopback, '$1')
}

// Client-supplied labels are for display only. Never infer them from the browser or callback.
const deviceLabel = (limit: number) => z.string().trim().max(limit).regex(/^[^\p{C}\p{Zl}\p{Zp}]*$/u)
  .optional().transform(value => value || null)
const device = z.object({ hostname: deviceLabel(253), username: deviceLabel(128) })
const registration = z.object({
  client_name: z.string().trim().min(1).max(100).regex(/^[^\p{C}]+$/u).default('MCP client'),
  redirect_uris: z.array(z.string().max(2048).refine(validCallback)).min(1).max(10),
  token_endpoint_auth_method: z.literal('none').optional(),
  grant_types: z.array(z.enum(['authorization_code', 'refresh_token'])).optional(),
  response_types: z.array(z.literal('code')).optional(),
  scope: z.literal(scope).optional(),
})
const authorization = z.object({
  response_type: z.literal('code'),
  client_id: z.string(),
  redirect_uri: z.string(),
  code_challenge_method: z.literal('S256'),
  code_challenge: z.string().regex(/^[\w-]{43}$/),
  scope: z.literal(scope).optional(),
  state: z.string().max(2048).optional(),
  resource: z.string(),
})

function fail(res: FastifyReply, error: string) {
  return res.code(400).send({ error })
}

function form(req: FastifyRequest) {
  if (!(req.body instanceof URLSearchParams)) return
  const params = req.body
  const fields = Object.fromEntries(params)
  if (Object.keys(fields).length === params.size) return fields
}

function issueTokens(id: string, expires: number) {
  const access = secret()
  const refresh = secret()
  const until = Math.min(Date.now() + hour, expires)
  run('UPDATE oauth_connections SET access=?, access_until=? WHERE id=?', digest(access), until, id)
  run('INSERT INTO oauth_refresh(digest,connection) VALUES(?,?)', digest(refresh), id)
  return {
    access_token: access, token_type: 'Bearer', expires_in: Math.floor((until - Date.now()) / 1000),
    refresh_token: refresh, scope,
  }
}

function exchangeCode(fields: Record<string, string>, issuer: string) {
  const { code, code_verifier: verifier, client_id: client, redirect_uri: redirect } = fields
  if (!code || !client || !redirect || !verifier || !/^[\w.~-]{43,128}$/.test(verifier)) return
  const grant = one(`SELECT g.* FROM oauth_grants g JOIN users u ON u.id=g.owner
    JOIN oauth_clients a ON a.id=g.client WHERE g.digest=? AND g.approved=1 AND g.expires>?
    AND g.client=? AND g.redirect=? AND a.issuer=? AND u.disabled=0`,
    digest(code), Date.now(), client, redirect, issuer)
  if (!grant || grant.challenge !== hash('sha256', verifier, 'base64url')) return
  run('DELETE FROM oauth_grants WHERE digest=?', grant.digest)
  const id = randomUUID()
  const now = Date.now()
  const expires = now + 30 * 24 * hour
  run(`INSERT INTO oauth_connections(id,owner,client,redirect,created,expires,access,access_until,hostname,username)
    VALUES(?,?,?,?,?,?,'',0,?,?)`, id, grant.owner, client, redirect, now, expires, grant.hostname, grant.username)
  return issueTokens(id, expires)
}

function refreshTokens(fields: Record<string, string>, issuer: string) {
  if (!fields.refresh_token || !fields.client_id) return
  const fingerprint = digest(fields.refresh_token)
  const connection = one(`SELECT c.id,c.expires,r.used FROM oauth_refresh r
    JOIN oauth_connections c ON c.id=r.connection JOIN oauth_clients a ON a.id=c.client
    JOIN users u ON u.id=c.owner WHERE r.digest=? AND c.client=? AND a.issuer=?
    AND c.expires>? AND u.disabled=0`, fingerprint, fields.client_id, issuer, Date.now())
  if (!connection) return
  if (connection.used) {
    // Rotation replay compromises the entire grant, including the newest pair.
    run('DELETE FROM oauth_connections WHERE id=?', connection.id)
    return
  }
  run('UPDATE oauth_refresh SET used=1 WHERE digest=?', fingerprint)
  return issueTokens(connection.id, connection.expires)
}

export function installOAuth(app: FastifyInstance, webOrigin: string) {
  const issuerFor = (req: FastifyRequest) => isWeb(req) ? webOrigin : 'http://' + req.headers.host
  app.addContentTypeParser('application/x-www-form-urlencoded', { parseAs: 'string' },
    (_req, body, done) => done(null, new URLSearchParams(String(body))))

  function cleanup() {
    const now = Date.now()
    run('DELETE FROM oauth_grants WHERE expires<=?', now)
    run('DELETE FROM oauth_connections WHERE expires<=?', now)
    run(`DELETE FROM oauth_clients WHERE created<? AND id NOT IN (SELECT client FROM oauth_connections)
      AND id NOT IN (SELECT client FROM oauth_grants)`, now - 30 * 24 * hour)
  }
  cleanup()
  const timer = setInterval(cleanup, hour).unref()
  app.addHook('onClose', async () => clearInterval(timer))

  app.get(metadataPath, async req => ({
    resource: issuerFor(req) + '/mcp', authorization_servers: [issuerFor(req)],
    scopes_supported: [scope], bearer_methods_supported: ['header'],
  }))
  app.get('/.well-known/oauth-authorization-server', async req => {
    const issuer = issuerFor(req)
    return {
      issuer, authorization_endpoint: issuer + '/oauth/authorize', token_endpoint: issuer + '/oauth/token',
      registration_endpoint: issuer + '/oauth/register', revocation_endpoint: issuer + '/oauth/revoke',
      code_challenge_methods_supported: ['S256'], grant_types_supported: ['authorization_code', 'refresh_token'],
      response_types_supported: ['code'], scopes_supported: [scope], token_endpoint_auth_methods_supported: ['none'],
      revocation_endpoint_auth_methods_supported: ['none'], authorization_response_iss_parameter_supported: true,
    }
  })

  app.post<{ Body: { hostname?: string; username?: string } }>('/oauth/register', { bodyLimit: 16384 }, async (req, res) => {
    const parsed = registration.safeParse(req.body)
    if (!parsed.success) return fail(res, 'invalid_client_metadata')
    const labels = device.safeParse({
      hostname: req.body.hostname ?? req.headers['x-openprocesson-hostname'] ??
        req.headers['x-openprocess-hostname'] ?? req.headers['x-processoff-hostname'],
      username: req.body.username ?? req.headers['x-openprocesson-username'] ??
        req.headers['x-openprocess-username'] ?? req.headers['x-processoff-username'],
    })
    if (!labels.success) return fail(res, 'invalid_client_metadata')
    const { client_name, redirect_uris } = parsed.data
    const id = randomUUID()
    const now = Date.now()
    run('INSERT INTO oauth_clients(id,name,redirects,issuer,created,hostname,username) VALUES(?,?,?,?,?,?,?)',
      id, client_name, JSON.stringify(redirect_uris), issuerFor(req), now, labels.data.hostname, labels.data.username)
    return res.code(201).send({
      client_id: id, client_id_issued_at: Math.floor(now / 1000), client_name, redirect_uris,
      token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'], scope,
    })
  })

  app.get('/oauth/authorize', async (req, res) => {
    const parsed = authorization.safeParse(req.query)
    if (!parsed.success) return fail(res, 'invalid_request')
    const { client_id, redirect_uri, resource, state, code_challenge } = parsed.data
    const issuer = issuerFor(req)
    if (resource !== issuer + '/mcp') return fail(res, 'invalid_target')
    const client = one('SELECT * FROM oauth_clients WHERE id=? AND issuer=?', client_id, issuer)
    if (!client || !JSON.parse(client.redirects).some((url: string) => matchesCallback(url, redirect_uri))) {
      return fail(res, 'invalid_request')
    }
    const user = one('SELECT id, email FROM users WHERE id=? AND disabled=0', account(req))
    check(user, t('Sign in again.'), 401)
    const ticket = secret()
    run(`INSERT INTO oauth_grants(digest,owner,client,redirect,challenge,state,expires,hostname,username)
      VALUES(?,?,?,?,?,?,?,?,?)`, digest(ticket), user.id, client_id, redirect_uri, code_challenge,
      state ?? null, Date.now() + 600_000, client.hostname, client.username)
    const scriptNonce = secret()
    res.header('Content-Security-Policy',
      "default-src 'none'; img-src data:; style-src 'self'; frame-ancestors 'none'; base-uri 'none'; " +
      "script-src 'nonce-" + scriptNonce + "' 'strict-dynamic'")
    res.header('Referrer-Policy', 'strict-origin')
    return res.type('text/html; charset=utf-8').send(consentPage({
      ticket, scriptNonce, email: user.email, name: client.name, destination: new URL(redirect_uri).origin,
      hostname: client.hostname, username: client.username,
    }))
  })

  app.post('/oauth/authorize', { bodyLimit: 4096 }, async (req, res) => {
    const fields = form(req)
    if (!fields?.ticket || !['allow', 'deny'].includes(fields.decision)) return fail(res, 'invalid_request')
    const issuer = issuerFor(req)
    const grant = one(`SELECT g.* FROM oauth_grants g JOIN oauth_clients a ON a.id=g.client
      WHERE g.digest=? AND g.owner=? AND g.approved=0 AND g.expires>? AND a.issuer=?`,
      digest(fields.ticket), account(req), Date.now(), issuer)
    check(grant, t('Authorization request expired. Reconnect from your agent.'))
    const redirect = new URL(grant.redirect)
    if (fields.decision === 'allow') {
      const labels = device.safeParse({
        hostname: grant.hostname ?? fields.hostname,
        username: grant.username ?? fields.username,
      })
      if (!labels.success) return fail(res, 'invalid_request')
      const code = secret()
      run('UPDATE oauth_grants SET approved=1,digest=?,expires=?,hostname=?,username=? WHERE digest=?',
        digest(code), Date.now() + 60_000, labels.data.hostname, labels.data.username, grant.digest)
      redirect.searchParams.set('code', code)
    } else {
      run('DELETE FROM oauth_grants WHERE digest=?', grant.digest)
      redirect.searchParams.set('error', 'access_denied')
    }
    if (grant.state !== null) redirect.searchParams.set('state', grant.state)
    redirect.searchParams.set('iss', issuer)
    return res.header('Referrer-Policy', 'no-referrer').redirect(redirect.href, 303)
  })

  app.post('/oauth/token', { bodyLimit: 8192 }, async (req, res) => {
    const fields = form(req)
    if (!fields) return fail(res, 'invalid_request')
    const issuer = issuerFor(req)
    if ((fields.grant_type === 'authorization_code' || fields.resource !== undefined) &&
        fields.resource !== issuer + '/mcp') return fail(res, 'invalid_target')
    if (fields.scope !== undefined && fields.scope !== scope) return fail(res, 'invalid_scope')
    if (!['authorization_code', 'refresh_token'].includes(fields.grant_type)) return fail(res, 'unsupported_grant_type')
    const tokens = transaction(() => fields.grant_type === 'authorization_code'
      ? exchangeCode(fields, issuer) : refreshTokens(fields, issuer))
    return tokens ?? fail(res, 'invalid_grant')
  })

  app.post('/oauth/revoke', { bodyLimit: 2048 }, async (req, res) => {
    const fields = form(req)
    if (!fields?.token || !fields.client_id) return fail(res, 'invalid_request')
    const fingerprint = digest(fields.token)
    run(`DELETE FROM oauth_connections WHERE client=? AND client IN (SELECT id FROM oauth_clients WHERE issuer=?)
      AND (access=? OR id IN (SELECT connection FROM oauth_refresh WHERE digest=?))`,
      fields.client_id, issuerFor(req), fingerprint, fingerprint)
    return res.code(200).send()
  })

  app.get('/api/connections', async req => rows(`SELECT c.id,a.name,c.redirect,c.created,c.expires,c.hostname,c.username
    FROM oauth_connections c JOIN oauth_clients a ON a.id=c.client
    WHERE c.owner=? AND c.expires>? ORDER BY c.created DESC`, account(req), Date.now())
    .map(({ redirect, ...item }) => ({ ...item, destination: new URL(redirect).origin })))

  app.post<{ Body: { id: string } }>('/api/connections/revoke', { bodyLimit: 1024 }, async req => {
    check(typeof req.body?.id === 'string', t('Select a connection to revoke.'))
    run('DELETE FROM oauth_connections WHERE owner=? AND id=?', account(req), req.body.id)
    return { ok: true }
  })
}
