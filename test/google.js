import assert from 'node:assert/strict'
import { generateKeyPairSync } from 'node:crypto'
import { SignJWT } from 'jose'

const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
export const googleEnv = {
  GOOGLE_CLIENT_ID: 'openprocesson-test.apps.googleusercontent.com',
  TEST_GOOGLE_JWK: JSON.stringify({ ...publicKey.export({ format: 'jwk' }), kid: 'test' }),
}

export async function googleCredential(origin, cookies, name, claims = {}) {
  const page = await fetch(origin + '/login')
  const html = await page.text()
  assert.doesNotMatch(html, /手机号|密码|短信/)
  const nonce = html.match(/data-nonce="([^"]+)"/)[1]
  cookies.set('op_nonce', page.headers.get('set-cookie').split(';')[0])
  const now = Math.floor(Date.now() / 1000)
  const credential = await new SignJWT({
    name, sub: name, nonce, email: name + '@example.org', email_verified: true,
    aud: googleEnv.GOOGLE_CLIENT_ID, iss: 'https://accounts.google.com', exp: now + 600, iat: now, ...claims,
  }).setProtectedHeader({ alg: 'RS256', kid: 'test' }).sign(privateKey)
  return { credential }
}
