import { t } from './locale.js'
import { randomBytes, randomInt } from 'node:crypto'
import { createRequire } from 'node:module'
import { check } from './store.js'

// The package also exposes its SVG path renderer separately from its random text generator.
const render = createRequire(import.meta.url)('svg-captcha') as
  (text: string, options: Record<string, unknown>) => string
const alphabet = '23456789ABCDEFGHJKMNPRSTUVWXYZ'
const challenges = new Map<string, { text: string; expires: number; scene: string }>()

export function challenge(scene: unknown) {
  check(scene === 'admin', t('Invalid challenge type'))
  const now = Date.now()
  for (const [id, item] of challenges) {
    if (item.expires > now && challenges.size < 10000) break
    challenges.delete(id)
  }
  const id = randomBytes(24).toString('hex')
  const text = Array.from({ length: 4 }, () => alphabet[randomInt(alphabet.length)]).join('')
  const svg = render(text, { width: 124, height: 44, fontSize: 45, noise: 2, color: false })
  challenges.set(id, { text, scene, expires: now + 300000 })
  return { id, image: 'data:image/svg+xml;base64,' + Buffer.from(svg).toString('base64') }
}

export function verifyImage(scene: string, body: any) {
  const id = body?.captchaId
  const item = challenges.get(id)
  challenges.delete(id)
  check(item && item.scene === scene && item.expires > Date.now() &&
    typeof body.captcha === 'string' && body.captcha.trim().toUpperCase() === item.text,
    t('Incorrect or expired image code. Try again.'))
}
