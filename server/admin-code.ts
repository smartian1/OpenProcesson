import { hash, randomBytes } from 'node:crypto'
import { get, set, transaction } from './store.js'

const code = transaction(() => {
  if (get('auth')) return null
  const value = randomBytes(12).toString('hex')
  set('adminSetup', {
    digest: hash('sha256', value),
    expires: Date.now() + 15 * 60 * 1000,
  })
  return value
})

if (code) {
  console.log('One-time code (valid for 15 minutes)')
  console.log(code)
} else {
  console.error('Admin password already set. Sign in to the admin console.')
  process.exitCode = 1
}
