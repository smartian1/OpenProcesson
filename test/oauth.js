import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { auth } from '@modelcontextprotocol/sdk/client/auth.js'

export async function grant(origin, cookies, name, { decision = 'allow', device = {}, manual = {} } = {}) {
  const redirectUrl = 'http://127.0.0.1:7881/callback'
  const serverUrl = new URL('/mcp', origin)
  const state = randomUUID()
  let authorization, verifier, client, tokens
  const provider = {
    redirectUrl, state: () => state,
    clientMetadata: { client_name: name, redirect_uris: [redirectUrl], token_endpoint_auth_method: 'none', ...device },
    clientInformation: () => client,
    saveClientInformation: info => { client = info },
    codeVerifier: () => verifier,
    saveCodeVerifier: value => { verifier = value },
    redirectToAuthorization: url => { authorization = url },
    tokens: () => tokens,
    saveTokens: value => { tokens = value },
  }
  assert.equal(await auth(provider, { serverUrl }), 'REDIRECT')
  assert.equal(authorization.searchParams.get('resource'), serverUrl.href)
  assert.equal(authorization.searchParams.get('code_challenge_method'), 'S256')
  const login = await fetch(authorization, { redirect: 'manual' })
  assert.equal(login.status, 302)
  assert.equal(new URL(login.headers.get('location'), origin).searchParams.get('next'),
    authorization.pathname + authorization.search)
  const cookie = [...cookies.values()].join('; ')
  const invalid = new URL(authorization)
  invalid.searchParams.set('redirect_uri', 'https://elsewhere.example/callback')
  assert.equal((await fetch(invalid, { headers: { cookie } })).status, 400)
  const consent = await fetch(authorization, { headers: { cookie } })
  assert.equal(consent.status, 200)
  const html = await consent.text()
  assert.ok(html.includes(name) && html.includes('AI 额度'))
  const nonce = html.match(/<script[^>]+nonce="([^"]+)"[^>]+src="\/auth\/language\.js"/)?.[1]
  assert.ok(nonce && consent.headers.get('content-security-policy').includes("'nonce-" + nonce + "'"))
  for (const field of ['hostname', 'username']) {
    if (device[field]) assert.ok(html.includes('<bdi>' + device[field] + '</bdi>'))
    else assert.ok(html.includes('name="' + field + '"'))
  }
  const ticket = html.match(/name="ticket" value="([^"]+)"/)[1]
  const submit = headers => fetch(origin + '/oauth/authorize', {
    method: 'POST', headers, body: new URLSearchParams({ ticket, decision, ...manual }), redirect: 'manual',
  })
  assert.equal((await submit({ cookie })).status, 403)
  const response = await submit({ cookie, origin })
  assert.equal(response.status, 303)
  assert.equal((await submit({ cookie, origin })).status, 400)
  const result = new URL(response.headers.get('location'))
  assert.equal(result.origin + result.pathname, redirectUrl)
  assert.equal(result.searchParams.get('state'), state)
  assert.equal(result.searchParams.get('iss'), origin)
  const code = result.searchParams.get('code')
  if (decision === 'deny') {
    assert.equal(result.searchParams.get('error'), 'access_denied')
    assert.equal(code, null)
    return
  }
  const client_id = client.client_id
  const exchange = fields => fetch(origin + '/oauth/token', {
    method: 'POST', body: new URLSearchParams({ client_id, ...fields }),
  })
  const fields = { grant_type: 'authorization_code', code, redirect_uri: redirectUrl, code_verifier: verifier, resource: serverUrl.href }
  assert.equal((await exchange({ ...fields, code_verifier: 'x'.repeat(64) })).status, 400)
  assert.equal((await exchange({ ...fields, resource: 'https://example.org/mcp' })).status, 400)
  assert.equal((await exchange({ ...fields, client_id: randomUUID() })).status, 400)
  assert.equal(await auth(provider, { serverUrl, authorizationCode: code }), 'AUTHORIZED')
  assert.equal((await exchange(fields)).status, 400)
  const first = tokens
  assert.equal(await auth(provider, { serverUrl }), 'AUTHORIZED')
  assert.notEqual(tokens.access_token, first.access_token)
  assert.notEqual(tokens.refresh_token, first.refresh_token)
  return {
    token: tokens.access_token,
    previous: first.access_token,
    refresh: (replay = false) => exchange({
      grant_type: 'refresh_token', refresh_token: replay ? first.refresh_token : tokens.refresh_token,
    }),
  }
}
