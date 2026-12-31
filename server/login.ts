import { t } from './locale.js'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { hash, randomBytes, randomUUID } from 'node:crypto'
import { createRemoteJWKSet, jwtVerify } from 'jose'
import { readFileSync } from 'node:fs'
import { check, get, one, recordActivity, run, transaction } from './store.js'
import { challenge } from './captcha.js'
import { loginPage } from './sign-in.js'
import { listUsers } from './users.js'

const googleKeys = createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs'))
const clientId = process.env.GOOGLE_CLIENT_ID?.trim()
const lifetime = 8 * 60 * 60
const loginChallenges = new Map<string, number>()
type Identity = { role: 'admin' } | { role: 'personal'; userId: string }
type Role = Identity['role']
const sessions = new Map<string, Identity & { expires: number }>()
export const isWeb = (req: FastifyRequest) => req.headers['x-forwarded-proto'] === 'https'
export const isMcp = (req: FastifyRequest) =>
  req.routeOptions.url === '/mcp' || req.routeOptions.url === '/mcp/diagrams/:id.png'
export function isClientEndpoint(route: string) {
  return ['/oauth/register', '/oauth/token', '/oauth/revoke'].includes(route)
}

const cookieName = (req: FastifyRequest, role: Role | 'nonce') =>
  (isWeb(req) ? '__Host-op_' : 'op_') + role

function cookie(req: FastifyRequest, role: Role | 'nonce', token: string, age = lifetime) {
  const sameSite = role === 'admin' ? 'Strict' : 'Lax'
  return cookieName(req, role) + '=' + token + '; Path=/; HttpOnly; SameSite=' + sameSite +
    '; Max-Age=' + (token ? age : 0) + (isWeb(req) ? '; Secure' : '')
}

function sessionId(req: FastifyRequest, role: Role | 'nonce') {
  const prefix = cookieName(req, role) + '='
  const token = req.headers.cookie?.split(/;\s*/).find(item => item.startsWith(prefix))
  return token?.slice(prefix.length) || ''
}

function sessionFor(req: FastifyRequest, role: Role) {
  const session = sessions.get(sessionId(req, role))
  if (session?.role === role && session.expires > Date.now()) return session
}

export function adminSignedIn(req: FastifyRequest) {
  return !!sessionFor(req, 'admin')
}

export function signedIn(req: FastifyRequest) {
  const session = sessionFor(req, 'personal')
  if (session?.role === 'personal' && !adminSignedIn(req)) return session.userId
}

export function signOut(req: FastifyRequest, res: FastifyReply, role: Role) {
  sessions.delete(sessionId(req, role))
  res.header('Set-Cookie', cookie(req, role, ''))
}

export function startSession(req: FastifyRequest, res: FastifyReply, identity: Identity) {
  const other = identity.role === 'admin' ? 'personal' : 'admin'
  if (sessionId(req, other)) signOut(req, res, other)
  sessions.delete(sessionId(req, identity.role))
  const token = randomBytes(32).toString('hex')
  sessions.set(token, { ...identity, expires: Date.now() + lifetime * 1000 })
  res.header('Set-Cookie', cookie(req, identity.role, token))
}

export function account(req: FastifyRequest): string {
  const id = signedIn(req)
  check(id, t('Sign in to your workspace first.'), 401)
  return id
}

async function googleUser(req: FastifyRequest<{ Body: { credential?: string } }>) {
  check(clientId, t('Ask your administrator to configure Google sign-in.'), 503)
  const nonce = sessionId(req, 'nonce')
  const token = req.body?.credential
  const invalid = t('Google sign-in verification failed. Refresh and try again.')
  check(nonce && typeof token === 'string', invalid, 401)
  const verified = await jwtVerify(token, googleKeys, {
    algorithms: ['RS256'], audience: clientId, issuer: ['accounts.google.com', 'https://accounts.google.com'],
    requiredClaims: ['exp', 'iat', 'sub', 'nonce'], maxTokenAge: '10 minutes', clockTolerance: 5,
  }).catch(() => null)
  check(verified, invalid, 401)
  const { payload } = verified
  const { sub, email, name } = payload
  check(payload.nonce === hash('sha256', nonce) && (loginChallenges.get(nonce) ?? 0) > Date.now() &&
    (payload.azp === undefined || payload.azp === clientId) && typeof sub === 'string' && sub.length > 0 &&
    typeof email === 'string' && email.includes('@') && payload.email_verified === true, invalid, 401)
  loginChallenges.delete(nonce)
  const username = typeof name === 'string' && name.trim() ? name.trim().slice(0, 100) : email.split('@')[0]
  return transaction(() => {
    const user = one(`INSERT INTO users(id, google_sub, username, email, registered) VALUES(?,?,?,?,?)
      ON CONFLICT(google_sub) DO UPDATE SET username=excluded.username, email=excluded.email
      RETURNING id, disabled`, randomUUID(), sub, username, email, Date.now())
    check(!user.disabled, t('Account disabled. Contact your administrator.'), 403)
    recordActivity(user.id)
    return user.id as string
  })
}

export function installLogin(app: FastifyInstance) {
  setInterval(() => {
    for (const [nonce, expires] of loginChallenges) {
      if (expires <= Date.now()) loginChallenges.delete(nonce)
    }
    for (const [key, session] of sessions) {
      if (session.expires <= Date.now()) sessions.delete(key)
    }
  }, 60000).unref()

  app.addHook('onRequest', async (req, res) => {
    const route = req.routeOptions.url
    if (!route || req.getDecorator('mcpPrincipal') || isClientEndpoint(route) || route.startsWith('/.well-known/')) return
    const adminPage = route === '/admin' || route.startsWith('/admin/')
    if (adminPage || route === '/api/session' || route.startsWith('/api/admin/')) {
      if (route === '/api/session' || route === '/admin/login' || adminSignedIn(req)) return
      if (adminPage) return res.redirect('/admin/login')
      check(false, t('Sign in to the admin console.'), 401)
    }
    if (route === '/' && adminSignedIn(req)) return res.redirect('/admin')
    // Return to the clean URL so the editor's language switch can take over.
    if (req.method === 'GET' && (route === '/demo' || route === '/diagrams')) {
      const { lang } = req.query as { lang?: string }
      if ((lang === 'zh-CN' || lang === 'en') && req.url === route + '?lang=' + lang) {
        res.header('Set-Cookie', 'op_language=' + lang + '; Path=/; Max-Age=31536000; SameSite=Lax')
        return res.redirect(route)
      }
    }
    if (['/', '/zh', '/robots.txt', '/sitemap.xml', '/home.css', '/editor-preview.png', '/social-preview.png'].includes(route)) return
    const publicEditorAssets = ['/app.js', '/graph.js', '/style.css', '/routing.js', '/shapes.js', '/library.js']
    if (['/login', '/demo', '/api/demo', '/api/captcha', '/api/google', '/api/logout'].includes(route) ||
        route === '/locale.js' || route === '/zh.js' || publicEditorAssets.includes(route) ||
        route.startsWith('/auth/') || route.startsWith('/assets/')) return
    if (signedIn(req)) return
    if (route === '/templates' || route.startsWith('/diagrams') ||
        route.startsWith('/editor/') || (route === '/oauth/authorize' && req.method === 'GET')) {
      if (adminSignedIn(req) && route !== '/oauth/authorize') return res.redirect('/admin')
      return res.redirect('/login?next=' + encodeURIComponent(req.url))
    }
    check(false, t('Sign in to your workspace first.'), 401)
  })

  for (const file of ['locale.js', 'zh.js']) {
    app.get('/' + file, async (_req, res) => res.type('text/javascript').send(readFileSync('public/' + file)))
  }
  for (const file of ['language.js', 'sign-in.css', 'sign-in.js', 'workspace.js', 'workspace.css', 'google.js']) {
    const type = file.endsWith('.css') ? 'text/css' : 'text/javascript'
    app.get('/auth/' + file, async (_req, res) =>
      res.type(type).send(readFileSync('public/' + file)))
  }

  app.get('/admin/login', async (req, res) => {
    if (adminSignedIn(req)) return res.redirect('/admin')
    res.header('Content-Security-Policy',
      "default-src 'none'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'; " +
      "style-src 'self'; script-src 'self'; img-src 'self' data:; connect-src 'self'")
    res.header('Referrer-Policy', 'no-referrer')
    const setup = !get('auth')
    return res.type('text/html; charset=utf-8').send(loginPage({ admin: true, setup, requireCode: setup && isWeb(req) }))
  })

  app.get('/login', async (req, res) => {
    if (signedIn(req)) return res.redirect('/')
    res.header('Content-Security-Policy',
      "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; " +
      "script-src 'self' https://accounts.google.com/gsi/client; frame-src https://accounts.google.com/gsi/; " +
      "style-src 'self' https://accounts.google.com/gsi/style; connect-src 'self' https://accounts.google.com/gsi/; " +
      "img-src 'self' data:")
    res.header('Cross-Origin-Opener-Policy', 'same-origin-allow-popups')
    res.header('Referrer-Policy', 'strict-origin-when-cross-origin')
    const previous = sessionId(req, 'nonce')
    const nonce = (loginChallenges.get(previous) ?? 0) > Date.now() ? previous : randomBytes(32).toString('hex')
    if (loginChallenges.size >= 10000) loginChallenges.delete(loginChallenges.keys().next().value)
    loginChallenges.set(nonce, Date.now() + 600_000)
    res.header('Set-Cookie', cookie(req, 'nonce', nonce, 600))
    return res.type('text/html; charset=utf-8').send(loginPage({ clientId, nonce: hash('sha256', nonce) }))
  })

  app.post<{ Body: { credential?: string } }>('/api/google', { bodyLimit: 8192 }, async (req, res) => {
    const userId = await googleUser(req)
    res.header('Set-Cookie', cookie(req, 'nonce', ''))
    startSession(req, res, { role: 'personal', userId })
    return { ok: true }
  })

  app.get('/api/captcha', async (req: any) => challenge(req.query.scene))
  // Keep email searches out of URL histories and proxy access logs.
  app.post('/api/admin/users/search', { bodyLimit: 2048 }, async (req: any) => listUsers(req.body || {}))
  app.post('/api/admin/users/status', { bodyLimit: 2048 }, async (req: any) => {
    const { id, disabled } = req.body || {}
    check(typeof id === 'string' && typeof disabled === 'boolean', t('Invalid account status'))
    transaction(() => {
      const result = run('UPDATE users SET disabled=? WHERE id=?', Number(disabled), id)
      check(result.changes, t('User not found'), 404)
      if (disabled) {
        run('DELETE FROM oauth_connections WHERE owner=?', id)
        run('DELETE FROM oauth_grants WHERE owner=?', id)
      }
    })
    if (disabled) {
      for (const [token, session] of sessions) {
        if (session.role === 'personal' && session.userId === id) sessions.delete(token)
      }
    }
    return { ok: true }
  })

  app.post('/api/logout', async (req, res) => {
    signOut(req, res, 'personal')
    return { ok: true }
  })
}
