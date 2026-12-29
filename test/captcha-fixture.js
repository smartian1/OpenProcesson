import { createRequire } from 'node:module'
import { basename } from 'node:path'

// In the isolated integration server, return the test challenge as text instead of SVG paths.
if (!basename(process.env.OPENPROCESSON_DATA).startsWith('openprocesson-test-')) throw Error('Expected a temporary test database')
const require = createRequire(import.meta.url)
require('svg-captcha')
require.cache[require.resolve('svg-captcha')].exports = (text) => text

// Only the test child process sees this issuer key. Exercise real JWT validation.
const fetchResource = globalThis.fetch
globalThis.fetch = (url, options) => {
  if (String(url) === 'https://www.googleapis.com/oauth2/v3/certs') {
    return Promise.resolve(Response.json({ keys: [JSON.parse(process.env.TEST_GOOGLE_JWK)] }))
  }
  return fetchResource(url, options)
}
